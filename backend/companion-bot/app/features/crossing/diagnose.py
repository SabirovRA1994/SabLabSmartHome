"""Step 0 diagnostic CLI: compare 7-day Vyborg corridor vs Udelnaya stops on live Yandex Rasp API.

Usage:
    python -m app.features.crossing.diagnose
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta

from app.features.crossing.config import CrossingConfig
from app.features.crossing.predictor import resolve_tz
from app.features.crossing.schedule_provider import (
    SqliteScheduleCache,
    YandexRaspProvider,
    _FINLYANDSKY_COORDS,
    _UDELNAYA_COORDS,
    _VYBORG_COORDS,
)

_PARGOLOVO_COORDS = (60.0772, 30.2647)
_ZELENOGORSK_COORDS = (60.1997, 29.7014)


async def run_7day_diagnostic() -> None:
    cfg = CrossingConfig.from_env()
    if not cfg.yandex_rasp_api_key:
        print("ERROR: Set YANDEX_RASP_API_KEY in environment / .env before running diagnostic.")
        return

    tz = resolve_tz(cfg.timezone)
    cache = SqliteScheduleCache(cfg.cache_db_path)
    provider = YandexRaspProvider(cfg, cache)
    try:
        udelnaya = await provider.resolve_station_code("station_udelnaya", cfg.station_udelnaya, _UDELNAYA_COORDS, "удельная")
        fin = await provider.resolve_station_code("station_finlyandsky", cfg.station_finlyandsky, _FINLYANDSKY_COORDS, "финляндск")
        pargolovo = await provider.resolve_station_code("station_pargolovo", "", _PARGOLOVO_COORDS, "парголово")
        zelenogorsk = await provider.resolve_station_code("station_zelenogorsk", "", _ZELENOGORSK_COORDS, "зеленогорск", distance_km=5)
        vyborg = await provider.resolve_station_code("station_vyborg", cfg.station_vyborg, _VYBORG_COORDS, "выборг", distance_km=5)

        print(f"Resolved stations: Udelnaya={udelnaya}, Finlyandsky={fin}, Pargolovo={pargolovo}, Zelenogorsk={zelenogorsk}, Vyborg={vyborg}")

        today = datetime.now(tz).date()
        nonstop_found: dict[tuple[str, str, str], list[str]] = {}
        total_udelnaya = 0

        for offset in range(7):
            day = today + timedelta(days=offset)
            day_str = day.isoformat()
            ud_trains = await provider._fetch_station_schedule(udelnaya, day)
            total_udelnaya += len(ud_trains)
            ud_uids = {t.thread_uid for t in ud_trains if t.thread_uid}
            ud_nums = {t.number for t in ud_trains if t.number}

            for remote_name, remote_code in (("Парголово", pargolovo), ("Зеленогорск", zelenogorsk), ("Выборг", vyborg)):
                for src, dst, arrow in ((fin, remote_code, f"Финл->{remote_name}"), (remote_code, fin, f"{remote_name}->Финл")):
                    body = await provider._get(
                        "/search/",
                        {"from": src, "to": dst, "date": day_str, "limit": 200},
                    )
                    for seg in body.get("segments") or []:
                        th = seg.get("thread") or {}
                        ttype = str(th.get("transport_type") or "")
                        if ttype not in {"suburban", "train"}:
                            continue
                        uid = str(th.get("uid") or "")
                        num = str(th.get("number") or "")
                        if (uid and uid in ud_uids) or (num and num in ud_nums):
                            continue
                        key = (
                            num or uid,
                            f"{th.get('title') or ''} [{ttype}/{th.get('express_type') or '-'}]",
                            f"{arrow} dep={str(seg.get('departure') or '')[11:16]} arr={str(seg.get('arrival') or '')[11:16]}",
                        )
                        nonstop_found.setdefault(key, []).append(day_str)

        print(f"\nChecked 7 days ({today} .. {today + timedelta(days=6)}). Total Udelnaya stops: {total_udelnaya}.")
        if not nonstop_found:
            print("Result: ZERO trains pass Udelnaya without stopping.")
        else:
            print(f"Result: Found {len(nonstop_found)} non-stop pass-through train(s):")
            for (num, route, timing), days in sorted(nonstop_found.items()):
                print(f"  - №{num} | {route} | {timing} | days: {', '.join(sorted(set(days)))}")
    finally:
        await provider.close()


if __name__ == "__main__":
    asyncio.run(run_7day_diagnostic())
