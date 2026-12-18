from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _int_env(name: str, default: int, *, minimum: int = 0) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        return default


def _bool_env(name: str, default: bool) -> bool:
    raw = os.getenv(name, "").strip().lower()
    if not raw:
        return default
    if raw in {"1", "true", "yes", "on"}:
        return True
    if raw in {"0", "false", "no", "off"}:
        return False
    return default


def parse_coords(raw: str | None) -> tuple[float, float] | None:
    """Parse 'lat, lon' string into validated (lat, lon) tuple."""
    text = (raw or "").strip()
    if not text:
        return None
    parts = [p.strip() for p in text.split(",")]
    if len(parts) != 2:
        return None
    try:
        lat = float(parts[0])
        lon = float(parts[1])
    except ValueError:
        return None
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None
    return (lat, lon)


@dataclass(frozen=True)
class CrossingConfig:
    timezone: str
    yandex_rasp_api_key: str
    yandex_rasp_base_url: str
    work_to_crossing_min: int
    work_to_crossing_max: int
    home_to_crossing_min: int
    home_to_crossing_max: int
    home_coords: tuple[float, float] | None
    work_coords: tuple[float, float] | None
    detour_waypoint_coords: tuple[float, float] | None
    before_min: int
    after_min: int
    edge_margin_min: int
    merge_gap_min: int
    station_udelnaya: str
    station_finlyandsky: str
    station_vyborg: str
    include_nonstop_express: bool
    finlyandsky_outbound_offset_min: int
    finlyandsky_inbound_offset_min: int
    cache_db_path: str
    http_timeout_sec: float

    @property
    def api_configured(self) -> bool:
        return bool(self.yandex_rasp_api_key)

    @classmethod
    def from_env(cls, *, notes_export_dir: str = "") -> "CrossingConfig":
        work_min = _int_env("WORK_TO_CROSSING_MIN", 3, minimum=0)
        work_max = max(work_min, _int_env("WORK_TO_CROSSING_MAX", 10, minimum=0))
        home_min = _int_env("HOME_TO_CROSSING_MIN", 10, minimum=0)
        home_max = max(home_min, _int_env("HOME_TO_CROSSING_MAX", 17, minimum=0))

        default_cache_dir = Path(notes_export_dir) if notes_export_dir else Path("/tmp")
        cache_db = os.getenv("CROSSING_CACHE_DB", "").strip() or str(
            default_cache_dir / "crossing_cache.db"
        )

        return cls(
            timezone=os.getenv("CROSSING_TZ", "Europe/Moscow").strip() or "Europe/Moscow",
            yandex_rasp_api_key=os.getenv("YANDEX_RASP_API_KEY", "").strip(),
            yandex_rasp_base_url=os.getenv(
                "YANDEX_RASP_BASE_URL", "https://api.rasp.yandex-net.ru/v3.0"
            )
            .strip()
            .rstrip("/"),
            work_to_crossing_min=work_min,
            work_to_crossing_max=work_max,
            home_to_crossing_min=home_min,
            home_to_crossing_max=home_max,
            home_coords=parse_coords(os.getenv("HOME_COORDS")),
            work_coords=parse_coords(os.getenv("WORK_COORDS")),
            detour_waypoint_coords=parse_coords(os.getenv("DETOUR_WAYPOINT_COORDS")),
            before_min=_int_env("CROSSING_BEFORE_MIN", 5, minimum=1),
            after_min=_int_env("CROSSING_AFTER_MIN", 8, minimum=1),
            edge_margin_min=_int_env("CROSSING_EDGE_MARGIN_MIN", 3, minimum=0),
            merge_gap_min=_int_env("CROSSING_MERGE_GAP_MIN", 2, minimum=0),
            station_udelnaya=os.getenv("CROSSING_STATION_UDELNAYA", "s9603463").strip(),
            station_finlyandsky=os.getenv("CROSSING_STATION_FINLYANDSKY", "s9602497").strip(),
            station_vyborg=os.getenv("CROSSING_STATION_VYBORG", "s9603175").strip(),
            include_nonstop_express=_bool_env("CROSSING_INCLUDE_NONSTOP_EXPRESS", True),
            finlyandsky_outbound_offset_min=_int_env("CROSSING_FIN_OUTBOUND_OFFSET_MIN", 8, minimum=1),
            finlyandsky_inbound_offset_min=_int_env("CROSSING_FIN_INBOUND_OFFSET_MIN", 9, minimum=1),
            cache_db_path=cache_db,
            http_timeout_sec=float(_int_env("CROSSING_HTTP_TIMEOUT_SEC", 15, minimum=3)),
        )
