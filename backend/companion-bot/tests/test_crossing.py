from __future__ import annotations

import asyncio
import tempfile
import unittest
from datetime import date, datetime
from pathlib import Path

from app.features.crossing.config import CrossingConfig, parse_coords
from app.features.crossing.handlers import format_forecast_html, is_crossing_trigger
from app.features.crossing.keyboards import build_result_keyboard
from app.features.crossing.nav_links import build_yandex_maps_route_url
from app.features.crossing.predictor import (
    CrossingStatus,
    TrainPass,
    evaluate_crossing,
    merge_closure_windows,
    resolve_tz,
    upcoming_windows,
)
from app.features.crossing.schedule_provider import (
    CachedScheduleService,
    ScheduleResult,
    SqliteScheduleCache,
    _infer_direction,
)

MSK = resolve_tz("Europe/Moscow")


def _train(
    y: int, m: int, d: int, hh: int, mm: int, *, direction: str = "to_oblast", number: str = "6101"
) -> TrainPass:
    return TrainPass(
        pass_time=datetime(y, m, d, hh, mm, tzinfo=MSK),
        number=number,
        title="Санкт-Петербург — Выборг" if direction == "to_oblast" else "Выборг — Санкт-Петербург",
        direction=direction,
    )


class CrossingPredictorTests(unittest.TestCase):
    def test_merges_overlapping_and_small_gap_windows(self) -> None:
        trains = [
            _train(2026, 12, 18, 18, 0, number="6101"),   # [17:55, 18:08]
            _train(2026, 12, 18, 18, 15, number="6102"),  # [18:10, 18:23] -> gap=2 min <= 2 -> MERGE
            _train(2026, 12, 18, 18, 31, number="6103"),  # [18:26, 18:39] -> gap=3 min > 2 -> SEPARATE
        ]
        windows = merge_closure_windows(
            trains, before_min=5, after_min=8, merge_gap_min=2, tz=MSK
        )
        self.assertEqual(len(windows), 2)
        self.assertEqual(windows[0].start, datetime(2026, 12, 18, 17, 55, tzinfo=MSK))
        self.assertEqual(windows[0].end, datetime(2026, 12, 18, 18, 23, tzinfo=MSK))
        self.assertEqual(len(windows[0].trains), 2)
        self.assertEqual(windows[1].start, datetime(2026, 12, 18, 18, 26, tzinfo=MSK))
        self.assertEqual(windows[1].end, datetime(2026, 12, 18, 18, 39, tzinfo=MSK))

    def test_midnight_rollover_merge_and_evaluation(self) -> None:
        trains = [
            _train(2026, 12, 18, 23, 58, direction="to_oblast", number="6199"),  # [23:53, 00:06]
            _train(2026, 12, 19, 0, 12, direction="to_city", number="6100"),     # [00:07, 00:20], gap=1m -> MERGE
        ]
        windows = merge_closure_windows(
            trains, before_min=5, after_min=8, merge_gap_min=2, tz=MSK
        )
        self.assertEqual(len(windows), 1)
        self.assertEqual(windows[0].start, datetime(2026, 12, 18, 23, 53, tzinfo=MSK))
        self.assertEqual(windows[0].end, datetime(2026, 12, 19, 0, 20, tzinfo=MSK))

        # Leaving work at 23:50 (arrival 23:53..00:00) lands straight inside the midnight closure
        fc = evaluate_crossing(
            datetime(2026, 12, 18, 23, 50, tzinfo=MSK),
            trains,
            travel_min=3,
            travel_max=10,
            before_min=5,
            after_min=8,
            edge_margin_min=3,
            merge_gap_min=2,
        )
        self.assertEqual(fc.status, CrossingStatus.RED)
        self.assertIsNotNone(fc.blocking_window)
        self.assertEqual(fc.blocking_window.end, datetime(2026, 12, 19, 0, 20, tzinfo=MSK))

        # Upcoming 2-hour windows across midnight
        up = upcoming_windows(
            datetime(2026, 12, 18, 23, 30, tzinfo=MSK),
            trains,
            horizon_hours=2,
            before_min=5,
            after_min=8,
            merge_gap_min=2,
        )
        self.assertEqual(len(up), 1)

    def test_status_green_yellow_and_red_for_travel_range(self) -> None:
        # Single train at 18:35 -> closure window [18:30, 18:43]
        trains = [_train(2026, 12, 18, 18, 35, number="7905")]

        # 1) GREEN: now=18:02, travel 3..10 -> eta 18:05..18:12, safe_end=18:15 << 18:30
        green = evaluate_crossing(
            datetime(2026, 12, 18, 18, 2, tzinfo=MSK),
            trains,
            travel_min=3,
            travel_max=10,
        )
        self.assertEqual(green.status, CrossingStatus.GREEN)
        self.assertEqual(green.minutes_to_next_closure, 28)
        self.assertIsNone(green.blocking_window)
        self.assertIsNotNone(green.next_window)

        # 2) YELLOW (closing on edge): now=18:20, travel 3..10 -> eta 18:23..18:30, mid=18:26:30,
        # safe_end=18:33 > 18:30 -> fast arrival clears, slow/margin hits closure
        yellow_edge = evaluate_crossing(
            datetime(2026, 12, 18, 18, 20, tzinfo=MSK),
            trains,
            travel_min=3,
            travel_max=10,
        )
        self.assertEqual(yellow_edge.status, CrossingStatus.YELLOW)
        self.assertEqual(yellow_edge.reason, "closing_on_edge")

        # 3) RED: now=18:25, travel 3..10 -> eta 18:28..18:35, mid=18:31:30 inside [18:30, 18:43]
        red = evaluate_crossing(
            datetime(2026, 12, 18, 18, 25, tzinfo=MSK),
            trains,
            travel_min=3,
            travel_max=10,
        )
        self.assertEqual(red.status, CrossingStatus.RED)
        self.assertIsNotNone(red.blocking_window)

        # 4) YELLOW (just opening): now=18:38, travel 3..10 -> eta 18:41..18:48, mid=18:44:30 > 18:43,
        # closure ends at 18:43 which is only 2 min (<= edge_margin 3 min) after eta_min 18:41
        yellow_open = evaluate_crossing(
            datetime(2026, 12, 18, 18, 38, tzinfo=MSK),
            trains,
            travel_min=3,
            travel_max=10,
        )
        self.assertEqual(yellow_open.status, CrossingStatus.YELLOW)
        self.assertEqual(yellow_open.reason, "just_opening")

    def test_forecast_html_does_not_mention_freight_trains(self) -> None:
        cfg = CrossingConfig(
            timezone="Europe/Moscow",
            yandex_rasp_api_key="k",
            yandex_rasp_base_url="https://api.rasp.yandex-net.ru/v3.0",
            work_to_crossing_min=3,
            work_to_crossing_max=10,
            home_to_crossing_min=10,
            home_to_crossing_max=17,
            home_coords=(60.007852, 30.358574),
            work_coords=(60.014571, 30.295758),
            detour_waypoint_coords=None,
            before_min=5,
            after_min=8,
            edge_margin_min=3,
            merge_gap_min=2,
            station_udelnaya="",
            station_finlyandsky="s9602497",
            station_vyborg="",
            include_nonstop_express=True,
            finlyandsky_outbound_offset_min=8,
            finlyandsky_inbound_offset_min=9,
            cache_db_path="/tmp/test.db",
            http_timeout_sec=10.0,
        )
        trains = [_train(2026, 12, 18, 18, 35, number="7905")]
        fc = evaluate_crossing(
            datetime(2026, 12, 18, 18, 25, tzinfo=MSK), trains, travel_min=3, travel_max=10
        )
        rendered = format_forecast_html(
            cfg, "work", 0, fc, ScheduleResult(trains=trains, fetched_at=datetime(2026, 12, 18, 4, 5, tzinfo=MSK))
        )
        self.assertIn("Данные предоставлены сервисом", rendered)
        self.assertNotIn("задержки РЖД", rendered)
        self.assertNotIn("грузов", rendered.lower())


class CrossingNavLinksAndKeyboardsTests(unittest.TestCase):
    def test_yandex_maps_urls_direct_and_detour(self) -> None:
        home = parse_coords("60.007852, 30.358574")
        work = parse_coords("60.014571, 30.295758")
        detour = parse_coords("60.025000, 30.340000")
        self.assertEqual(home, (60.007852, 30.358574))
        self.assertIsNone(parse_coords("invalid"))
        self.assertIsNone(parse_coords("99.0, 30.0"))

        url_direct = build_yandex_maps_route_url(home)
        self.assertEqual(url_direct, "https://yandex.ru/maps/?rtext=~60.007852,30.358574&rtt=auto")

        url_detour = build_yandex_maps_route_url(home, waypoint=detour)
        self.assertEqual(
            url_detour,
            "https://yandex.ru/maps/?rtext=~60.025000,30.340000~60.007852,30.358574&rtt=auto",
        )

        url_from_to = build_yandex_maps_route_url(home, origin=work)
        self.assertEqual(
            url_from_to,
            "https://yandex.ru/maps/?rtext=60.014571,30.295758~60.007852,30.358574&rtt=auto",
        )
        self.assertIsNone(build_yandex_maps_route_url(None))

    def test_detour_button_shown_only_when_configured(self) -> None:
        base_kwargs = dict(
            timezone="Europe/Moscow",
            yandex_rasp_api_key="k",
            yandex_rasp_base_url="https://api.rasp.yandex-net.ru/v3.0",
            work_to_crossing_min=3,
            work_to_crossing_max=10,
            home_to_crossing_min=10,
            home_to_crossing_max=17,
            home_coords=(60.007852, 30.358574),
            work_coords=(60.014571, 30.295758),
            before_min=5,
            after_min=8,
            edge_margin_min=3,
            merge_gap_min=2,
            station_udelnaya="",
            station_finlyandsky="s9602497",
            station_vyborg="",
            include_nonstop_express=True,
            finlyandsky_outbound_offset_min=8,
            finlyandsky_inbound_offset_min=9,
            cache_db_path="/tmp/test.db",
            http_timeout_sec=10.0,
        )
        cfg_no_detour = CrossingConfig(detour_waypoint_coords=None, **base_kwargs)
        kb1 = build_result_keyboard(cfg_no_detour, "work", 0)
        texts1 = [b.text for row in kb1.inline_keyboard for b in row]
        self.assertIn("🗺 Маршрут домой", texts1)
        self.assertNotIn("↪️ Сразу в объезд", texts1)

        cfg_detour = CrossingConfig(detour_waypoint_coords=(60.025, 30.34), **base_kwargs)
        kb2 = build_result_keyboard(cfg_detour, "home", 0)
        texts2 = [b.text for row in kb2.inline_keyboard for b in row]
        self.assertIn("🗺 Маршрут на работу", texts2)
        self.assertIn("↪️ Сразу в объезд", texts2)

    def test_trigger_and_direction_helpers(self) -> None:
        self.assertTrue(is_crossing_trigger("🚦 Переезд Удельная"))
        self.assertTrue(is_crossing_trigger("переезд"))
        self.assertFalse(is_crossing_trigger("купить молоко"))
        self.assertEqual(_infer_direction("Выборг — Санкт-Петербург (Финляндский вокзал)"), "to_city")
        self.assertEqual(_infer_direction("Санкт-Петербург (Финляндский вокзал) — Выборг"), "to_oblast")

    def test_loads_non_secret_defaults_from_config_toml(self) -> None:
        cfg = CrossingConfig.from_env()
        self.assertEqual(cfg.timezone, "Europe/Moscow")
        self.assertEqual(cfg.work_to_crossing_min, 3)
        self.assertEqual(cfg.work_to_crossing_max, 10)
        self.assertEqual(cfg.home_to_crossing_min, 10)
        self.assertEqual(cfg.home_to_crossing_max, 17)
        self.assertEqual(cfg.before_min, 5)
        self.assertEqual(cfg.after_min, 8)
        self.assertEqual(cfg.edge_margin_min, 3)
        self.assertEqual(cfg.merge_gap_min, 2)
        self.assertEqual(cfg.station_udelnaya, "s9603463")
        self.assertEqual(cfg.station_finlyandsky, "s9602497")
        self.assertEqual(cfg.station_vyborg, "s9603175")


class CrossingCacheFallbackTests(unittest.TestCase):
    def test_uses_sqlite_cache_without_api_calls_and_falls_back_on_error(self) -> None:
        class _FakeProvider:
            def __init__(self) -> None:
                self.calls = 0
                self.should_fail = False

            async def fetch_day(self, day: date) -> list[TrainPass]:
                self.calls += 1
                if self.should_fail:
                    raise RuntimeError("network down")
                return [_train(day.year, day.month, day.day, 18, 30)]

            async def close(self) -> None:
                return None

        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmp:
                db_path = str(Path(tmp) / "crossing.db")
                cfg = CrossingConfig(
                    timezone="Europe/Moscow",
                    yandex_rasp_api_key="test-key",
                    yandex_rasp_base_url="https://api.rasp.yandex-net.ru/v3.0",
                    work_to_crossing_min=3,
                    work_to_crossing_max=10,
                    home_to_crossing_min=10,
                    home_to_crossing_max=17,
                    home_coords=None,
                    work_coords=None,
                    detour_waypoint_coords=None,
                    before_min=5,
                    after_min=8,
                    edge_margin_min=3,
                    merge_gap_min=2,
                    station_udelnaya="",
                    station_finlyandsky="s9602497",
                    station_vyborg="",
                    include_nonstop_express=False,
                    finlyandsky_outbound_offset_min=8,
                    finlyandsky_inbound_offset_min=9,
                    cache_db_path=db_path,
                    http_timeout_sec=5.0,
                )
                cache = SqliteScheduleCache(db_path)
                provider = _FakeProvider()
                svc = CachedScheduleService(cfg, provider, cache)

                day1_now = datetime(2026, 12, 18, 10, 0, tzinfo=MSK)
                await svc.refresh_days(day1_now)
                self.assertEqual(provider.calls, 2)  # today + tomorrow

                # Repeated UI checks hit SQLite ONLY (0 extra API calls)
                res = await svc.get_trains_around(datetime(2026, 12, 18, 18, 20, tzinfo=MSK))
                self.assertEqual(provider.calls, 2)
                self.assertFalse(res.is_stale)
                self.assertEqual(len(res.trains), 1)

                # Two days later with API offline -> falls back to last valid cache with is_stale=True
                provider.should_fail = True
                fallback = await svc.get_trains_around(datetime(2026, 12, 21, 18, 20, tzinfo=MSK))
                self.assertTrue(fallback.is_stale)
                self.assertEqual(len(fallback.trains), 1)
                self.assertEqual(fallback.trains[0].pass_time.date(), date(2026, 12, 21))

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main()
