from __future__ import annotations

import asyncio
from contextlib import closing, contextmanager
import json
import logging
import sqlite3
from dataclasses import dataclass
from datetime import date, datetime, timedelta, tzinfo
from pathlib import Path
from typing import Any, Protocol

import httpx

from app.features.crossing.config import CrossingConfig
from app.features.crossing.predictor import TrainPass, resolve_tz, to_tz

LOG = logging.getLogger(__name__)

# Approximate railway station coordinates used for one-time nearest_stations lookup
_UDELNAYA_COORDS = (60.0167, 30.3156)
_FINLYANDSKY_COORDS = (59.9557, 30.3565)
_VYBORG_COORDS = (60.7155, 28.7510)

_TO_CITY_MARKERS = (
    "финляндск",
    "санкт-петербург",
    "спб",
    "ланская",
)


@dataclass(frozen=True)
class ScheduleResult:
    trains: list[TrainPass]
    fetched_at: datetime | None
    is_stale: bool = False
    error: str | None = None


class ScheduleProvider(Protocol):
    async def fetch_day(self, day: date) -> list[TrainPass]: ...
    async def close(self) -> None: ...


def _parse_iso_dt(raw: Any, tz: tzinfo) -> datetime | None:
    text = str(raw or "").strip()
    if not text:
        return None
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    return to_tz(dt, tz)


def _infer_direction(thread_title: str, direction_hint: str = "") -> str:
    hint = direction_hint.strip().lower()
    if hint in {"to_city", "to_oblast"}:
        return hint
    # Yandex schedule `direction` field for suburban trains is often "на Санкт-Петербург" / "на Выборг"
    if hint:
        if any(m in hint for m in _TO_CITY_MARKERS):
            return "to_city"
        return "to_oblast"

    title = (thread_title or "").strip().lower()
    # Format is typically "Откуда — Куда"
    for sep in (" — ", " - ", "—", "–"):
        if sep in title:
            parts = [p.strip() for p in title.split(sep)]
            dest = parts[-1]
            origin = parts[0]
            if any(m in dest for m in _TO_CITY_MARKERS):
                return "to_city"
            if any(m in origin for m in _TO_CITY_MARKERS):
                return "to_oblast"
            break
    return "unknown"


def _serialize_trains(trains: list[TrainPass]) -> str:
    return json.dumps(
        [
            {
                "pass_time": t.pass_time.isoformat(),
                "number": t.number,
                "title": t.title,
                "direction": t.direction,
                "transport_type": t.transport_type,
                "express_type": t.express_type,
                "estimated": t.estimated,
                "thread_uid": t.thread_uid,
            }
            for t in trains
        ],
        ensure_ascii=False,
    )


def _deserialize_trains(raw_json: str, tz: tzinfo) -> list[TrainPass]:
    items = json.loads(raw_json)
    out: list[TrainPass] = []
    for item in items:
        dt = _parse_iso_dt(item.get("pass_time"), tz)
        if dt is None:
            continue
        out.append(
            TrainPass(
                pass_time=dt,
                number=str(item.get("number") or ""),
                title=str(item.get("title") or ""),
                direction=str(item.get("direction") or "unknown"),
                transport_type=str(item.get("transport_type") or "suburban"),
                express_type=str(item.get("express_type") or ""),
                estimated=bool(item.get("estimated", False)),
                thread_uid=str(item.get("thread_uid") or ""),
            )
        )
    return out


class SqliteScheduleCache:
    """Lightweight SQLite store for daily schedules and resolved station codes."""

    def __init__(self, db_path: str) -> None:
        self._path = Path(db_path)
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def _connect(self):
        with closing(sqlite3.connect(str(self._path), timeout=5.0)) as conn:
            with conn:
                yield conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS crossing_schedules (
                    day_iso TEXT PRIMARY KEY,
                    fetched_at TEXT NOT NULL,
                    trains_json TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS crossing_meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )
                """
            )

    def get_meta(self, key: str) -> str | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT value FROM crossing_meta WHERE key = ?", (key,)
            ).fetchone()
            return str(row[0]) if row else None

    def set_meta(self, key: str, value: str) -> None:
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO crossing_meta(key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, value),
            )

    def get_day(self, day: date, tz: tzinfo) -> tuple[list[TrainPass], datetime] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT fetched_at, trains_json FROM crossing_schedules WHERE day_iso = ?",
                (day.isoformat(),),
            ).fetchone()
        if not row:
            return None
        fetched = _parse_iso_dt(row[0], tz)
        if fetched is None:
            return None
        return _deserialize_trains(row[1], tz), fetched

    def put_day(self, day: date, trains: list[TrainPass], fetched_at: datetime) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO crossing_schedules(day_iso, fetched_at, trains_json)
                VALUES (?, ?, ?)
                ON CONFLICT(day_iso) DO UPDATE
                SET fetched_at = excluded.fetched_at,
                    trains_json = excluded.trains_json
                """,
                (day.isoformat(), fetched_at.isoformat(), _serialize_trains(trains)),
            )
            # Prune entries older than 7 days to keep DB compact
            cutoff = (day - timedelta(days=7)).isoformat()
            conn.execute("DELETE FROM crossing_schedules WHERE day_iso < ?", (cutoff,))

    def get_latest_any(self, tz: tzinfo) -> tuple[date, list[TrainPass], datetime] | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT day_iso, fetched_at, trains_json
                FROM crossing_schedules
                ORDER BY day_iso DESC
                LIMIT 1
                """
            ).fetchone()
        if not row:
            return None
        fetched = _parse_iso_dt(row[1], tz)
        if fetched is None:
            return None
        return date.fromisoformat(row[0]), _deserialize_trains(row[2], tz), fetched


class YandexRaspProvider:
    """Fetches Udelnaya train passes from Yandex Rasp API v3.0.

    Strategy (~3 requests/day out of 500-1000 daily free quota):
      1) /v3.0/schedule/ for station Udelnaya (covers all suburban + stopping express trains).
      2) Optional /v3.0/search/ for Finlyandsky <-> Vyborg with transport_types=train to pick up
         non-stop express/tourist trains (e.g. Lastochka 821/823 SPb -> Sortavala), estimating
         their Udelnaya pass time from Finlyandsky departure/arrival offsets.
    """

    def __init__(self, cfg: CrossingConfig, cache: SqliteScheduleCache) -> None:
        self._cfg = cfg
        self._cache = cache
        self._tz = resolve_tz(cfg.timezone)
        self._client = httpx.AsyncClient(
            base_url=cfg.yandex_rasp_base_url,
            timeout=cfg.http_timeout_sec,
        )

    async def close(self) -> None:
        await self._client.aclose()

    async def _get(self, path: str, params: dict[str, Any]) -> dict[str, Any]:
        if not self._cfg.yandex_rasp_api_key:
            raise RuntimeError("YANDEX_RASP_API_KEY is not configured")
        full_params = {"apikey": self._cfg.yandex_rasp_api_key, "format": "json", "lang": "ru_RU", **params}
        res = await self._client.get(path, params=full_params)
        res.raise_for_status()
        return res.json()

    async def resolve_station_code(
        self,
        cache_key: str,
        configured_code: str,
        coords: tuple[float, float],
        name_needle: str,
        *,
        distance_km: int = 3,
    ) -> str:
        if configured_code:
            return configured_code
        cached = self._cache.get_meta(cache_key)
        if cached:
            return cached

        body = await self._get(
            "/nearest_stations/",
            {
                "lat": coords[0],
                "lng": coords[1],
                "distance": distance_km,
                "transport_types": "suburban,train",
                "limit": 30,
            },
        )
        needle = name_needle.lower()
        candidates = body.get("stations") or []
        for st in candidates:
            title = str(st.get("title") or "").lower()
            st_type = str(st.get("station_type") or "").lower()
            if needle in title and st_type in {"station", "platform", "train_station", "stop"}:
                code = str(st.get("code") or "").strip()
                if code:
                    self._cache.set_meta(cache_key, code)
                    LOG.info("Resolved Yandex station %s (%s) -> %s", name_needle, title, code)
                    return code
        # Fallback: first railway station closest to coords
        for st in candidates:
            code = str(st.get("code") or "").strip()
            if code and str(st.get("transport_type") or "") in {"train", "suburban"}:
                self._cache.set_meta(cache_key, code)
                LOG.info("Resolved nearest railway station for %s -> %s (%s)", name_needle, code, st.get("title"))
                return code
        raise RuntimeError(f"Could not resolve Yandex station code for {name_needle}")

    async def _fetch_station_schedule(self, station_code: str, day: date) -> list[TrainPass]:
        trains: list[TrainPass] = []
        offset = 0
        limit = 200
        while True:
            body = await self._get(
                "/schedule/",
                {
                    "station": station_code,
                    "date": day.isoformat(),
                    "event": "departure",
                    "limit": limit,
                    "offset": offset,
                },
            )
            entries = body.get("schedule") or []
            for row in entries:
                thread = row.get("thread") or {}
                ttype = str(thread.get("transport_type") or "suburban").lower()
                if ttype not in {"suburban", "train"}:
                    continue
                pass_dt = _parse_iso_dt(row.get("departure") or row.get("arrival"), self._tz)
                if pass_dt is None:
                    continue
                title = str(thread.get("short_title") or thread.get("title") or "").strip()
                number = str(thread.get("number") or "").strip()
                direction = _infer_direction(title, str(row.get("direction") or ""))
                trains.append(
                    TrainPass(
                        pass_time=pass_dt,
                        number=number,
                        title=title,
                        direction=direction,
                        transport_type=ttype,
                        express_type=str(thread.get("express_type") or ""),
                        estimated=False,
                        thread_uid=str(thread.get("uid") or ""),
                    )
                )
            pagination = body.get("pagination") or {}
            total = int(pagination.get("total") or len(entries))
            offset += len(entries)
            if not entries or offset >= total:
                break
        return trains

    async def _fetch_corridor_nonstop_trains(
        self,
        fin_code: str,
        vyborg_code: str,
        day: date,
        existing: list[TrainPass],
    ) -> list[TrainPass]:
        existing_uids = {t.thread_uid for t in existing if t.thread_uid}
        existing_nums_times = [(t.number, t.pass_time) for t in existing if t.number]

        added: list[TrainPass] = []
        pairs = (
            (fin_code, vyborg_code, "to_oblast", self._cfg.finlyandsky_outbound_offset_min),
            (vyborg_code, fin_code, "to_city", -self._cfg.finlyandsky_inbound_offset_min),
        )
        for src, dst, direction, offset_min in pairs:
            try:
                body = await self._get(
                    "/search/",
                    {
                        "from": src,
                        "to": dst,
                        "date": day.isoformat(),
                        "transport_types": "train",
                        "limit": 100,
                    },
                )
            except Exception as exc:
                LOG.warning("Corridor express check (%s->%s) failed: %s", src, dst, exc)
                continue

            for seg in body.get("segments") or []:
                thread = seg.get("thread") or {}
                uid = str(thread.get("uid") or "")
                number = str(thread.get("number") or "").strip()
                if uid and uid in existing_uids:
                    continue
                anchor_raw = seg.get("departure") if direction == "to_oblast" else seg.get("arrival")
                anchor_dt = _parse_iso_dt(anchor_raw, self._tz)
                if anchor_dt is None:
                    continue
                est_dt = anchor_dt + timedelta(minutes=offset_min)
                # Deduplicate if same train number already passes within 20 min
                if number and any(
                    n == number and abs((est_dt - t).total_seconds()) <= 1200
                    for n, t in existing_nums_times
                ):
                    continue
                title = str(thread.get("short_title") or thread.get("title") or "").strip()
                added.append(
                    TrainPass(
                        pass_time=est_dt,
                        number=number,
                        title=title,
                        direction=direction,
                        transport_type=str(thread.get("transport_type") or "train"),
                        express_type=str(thread.get("express_type") or ""),
                        estimated=True,
                        thread_uid=uid,
                    )
                )
        return added

    async def fetch_day(self, day: date) -> list[TrainPass]:
        udelnaya_code = await self.resolve_station_code(
            "station_udelnaya", self._cfg.station_udelnaya, _UDELNAYA_COORDS, "удельная"
        )
        trains = await self._fetch_station_schedule(udelnaya_code, day)

        if self._cfg.include_nonstop_express:
            try:
                fin_code = await self.resolve_station_code(
                    "station_finlyandsky",
                    self._cfg.station_finlyandsky,
                    _FINLYANDSKY_COORDS,
                    "финляндск",
                )
                vyborg_code = await self.resolve_station_code(
                    "station_vyborg",
                    self._cfg.station_vyborg,
                    _VYBORG_COORDS,
                    "выборг",
                    distance_km=5,
                )
                nonstop = await self._fetch_corridor_nonstop_trains(
                    fin_code, vyborg_code, day, trains
                )
                trains.extend(nonstop)
            except Exception as exc:
                LOG.warning("Non-stop express corridor check skipped: %s", exc)

        trains.sort(key=lambda t: t.pass_time)
        return trains


class CachedScheduleService:
    """Serves schedules strictly from SQLite cache on UI taps; refreshes once per day."""

    def __init__(
        self,
        cfg: CrossingConfig,
        provider: ScheduleProvider,
        cache: SqliteScheduleCache,
    ) -> None:
        self._cfg = cfg
        self._provider = provider
        self._cache = cache
        self._tz = resolve_tz(cfg.timezone)
        self._lock = asyncio.Lock()

    async def close(self) -> None:
        await self._provider.close()

    def _is_fresh(self, fetched_at: datetime, now: datetime) -> bool:
        return (now - fetched_at) < timedelta(hours=24)

    async def refresh_days(self, now: datetime | None = None, *, force: bool = False) -> None:
        """Refresh today and tomorrow in SQLite cache (called by daily background task)."""
        if not self._cfg.api_configured:
            return
        cur = to_tz(now or datetime.now(self._tz), self._tz)
        days = [cur.date(), cur.date() + timedelta(days=1)]
        async with self._lock:
            for day in days:
                existing = self._cache.get_day(day, self._tz)
                if not force and existing is not None and self._is_fresh(existing[1], cur):
                    continue
                try:
                    trains = await self._provider.fetch_day(day)
                    self._cache.put_day(day, trains, cur)
                    LOG.info("Cached %d Udelnaya train passes for %s", len(trains), day.isoformat())
                except Exception as exc:
                    LOG.warning("Failed to refresh crossing schedule for %s: %s", day.isoformat(), exc)

    async def get_trains_around(self, check_time: datetime) -> ScheduleResult:
        """Return cached trains covering check_time (+ midnight edges). Never calls API if cached."""
        cur = to_tz(check_time, self._tz)
        today = cur.date()
        needed_days = [today]
        # Near midnight or for 2-hour horizon, include adjacent day(s)
        if cur.hour >= 21:
            needed_days.append(today + timedelta(days=1))
        if cur.hour < 1:
            needed_days.insert(0, today - timedelta(days=1))

        trains: list[TrainPass] = []
        oldest_fetch: datetime | None = None
        missing_today = False

        for d in needed_days:
            cached = self._cache.get_day(d, self._tz)
            if cached is None:
                if d == today:
                    missing_today = True
                continue
            day_trains, fetched_at = cached
            trains.extend(day_trains)
            if oldest_fetch is None or fetched_at < oldest_fetch:
                oldest_fetch = fetched_at

        # Cold cache: try one initial fetch if API key is configured
        if missing_today:
            if not self._cfg.api_configured:
                return ScheduleResult(
                    trains=[],
                    fetched_at=None,
                    is_stale=False,
                    error="Не задан ключ YANDEX_RASP_API_KEY в .env.",
                )
            try:
                await self.refresh_days(cur, force=False)
                cached_today = self._cache.get_day(today, self._tz)
                if cached_today is not None:
                    trains = []
                    oldest_fetch = None
                    for d in needed_days:
                        c = self._cache.get_day(d, self._tz)
                        if c is not None:
                            trains.extend(c[0])
                            if oldest_fetch is None or c[1] < oldest_fetch:
                                oldest_fetch = c[1]
                    return ScheduleResult(trains=trains, fetched_at=oldest_fetch, is_stale=False)
            except Exception as exc:
                LOG.warning("Cold-cache fetch failed: %s", exc)

            # Fallback to last valid cached day (shifted onto today's date as best-effort reference)
            latest = self._cache.get_latest_any(self._tz)
            if latest is not None:
                cached_day, cached_trains, fetched_at = latest
                day_shift = today - cached_day
                shifted = [
                    TrainPass(
                        pass_time=t.pass_time + day_shift,
                        number=t.number,
                        title=t.title,
                        direction=t.direction,
                        transport_type=t.transport_type,
                        express_type=t.express_type,
                        estimated=t.estimated,
                        thread_uid=t.thread_uid,
                    )
                    for t in cached_trains
                ]
                return ScheduleResult(
                    trains=shifted,
                    fetched_at=fetched_at,
                    is_stale=True,
                    error="Нет связи с Яндекс.Расписаниями — использован последний кэш.",
                )
            return ScheduleResult(
                trains=[],
                fetched_at=None,
                is_stale=False,
                error="Не удалось загрузить расписание Яндекс.Расписаний и локальный кэш пуст.",
            )

        is_stale = oldest_fetch is not None and not self._is_fresh(oldest_fetch, cur)
        return ScheduleResult(trains=trains, fetched_at=oldest_fetch, is_stale=is_stale)

    async def run_daily_refresh_loop(self) -> None:
        """Warm cache shortly after startup and refresh daily around 04:05 MSK."""
        await asyncio.sleep(5)
        while True:
            try:
                now = datetime.now(self._tz)
                await self.refresh_days(now, force=False)
            except asyncio.CancelledError:
                return
            except Exception as exc:
                LOG.warning("Daily crossing refresh error: %s", exc)

            now = datetime.now(self._tz)
            next_run = (now + timedelta(days=1)).replace(hour=4, minute=5, second=0, microsecond=0)
            sleep_sec = max(300.0, (next_run - now).total_seconds())
            await asyncio.sleep(sleep_sec)
