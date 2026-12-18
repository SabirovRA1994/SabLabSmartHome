from __future__ import annotations

from urllib.parse import urlencode


def _format_coord(coords: tuple[float, float]) -> str:
    lat, lon = coords
    return f"{lat:.6f},{lon:.6f}"


def build_yandex_maps_route_url(
    destination: tuple[float, float] | None,
    *,
    origin: tuple[float, float] | None = None,
    waypoint: tuple[float, float] | None = None,
    rtt: str = "auto",
) -> str | None:
    """Build universal https://yandex.ru/maps/ route URL compatible with Telegram inline buttons.

    Per Yandex Maps URL scheme:
      - rtext=~lat,lon              -> route from current GPS position to destination
      - rtext=~wp_lat,wp_lon~lat,lon -> route from current GPS via detour waypoint to destination
      - rtext=o_lat,o_lon~lat,lon   -> route between explicit origin and destination
      - rtt=auto                    -> car routing
    """
    if destination is None:
        return None
    points: list[str] = [_format_coord(origin) if origin is not None else ""]
    if waypoint is not None:
        points.append(_format_coord(waypoint))
    points.append(_format_coord(destination))
    rtext = "~".join(points)
    query = urlencode({"rtext": rtext, "rtt": rtt}, safe=",~")
    return f"https://yandex.ru/maps/?{query}"
