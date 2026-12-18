from __future__ import annotations

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from app.features.crossing.config import CrossingConfig
from app.features.crossing.nav_links import build_yandex_maps_route_url


def build_main_menu_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [InlineKeyboardButton(text="💼 С работы домой", callback_data="cross:dir:work")],
            [InlineKeyboardButton(text="🏠 Из дома на работу", callback_data="cross:dir:home")],
            [
                InlineKeyboardButton(
                    text="⏱️ Расписание / другое время", callback_data="cross:other:work"
                )
            ],
        ]
    )


def build_result_keyboard(
    cfg: CrossingConfig,
    direction: str,
    offset_min: int = 0,
) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []

    if direction == "work":
        dest = cfg.home_coords
        route_label = "🗺 Маршрут домой"
    else:
        dest = cfg.work_coords
        route_label = "🗺 Маршрут на работу"

    direct_url = build_yandex_maps_route_url(dest)
    detour_url = (
        build_yandex_maps_route_url(dest, waypoint=cfg.detour_waypoint_coords)
        if cfg.detour_waypoint_coords is not None
        else None
    )

    if direct_url:
        rows.append([InlineKeyboardButton(text=route_label, url=direct_url)])
    if detour_url:
        rows.append([InlineKeyboardButton(text="↪️ Сразу в объезд", url=detour_url)])

    rows.append(
        [
            InlineKeyboardButton(
                text="🔄 Обновить", callback_data=f"cross:check:{direction}:{offset_min}"
            ),
            InlineKeyboardButton(
                text="📋 Окна на 2 часа", callback_data=f"cross:windows:{direction}"
            ),
        ]
    )
    rows.append(
        [
            InlineKeyboardButton(
                text="⏱️ Другое время", callback_data=f"cross:other:{direction}"
            ),
            InlineKeyboardButton(text="← Меню", callback_data="cross:menu"),
        ]
    )
    return InlineKeyboardMarkup(inline_keyboard=rows)


def build_other_time_keyboard(direction: str = "work") -> InlineKeyboardMarkup:
    other_dir = "home" if direction == "work" else "work"
    switch_label = "🏠 Переключить: из дома" if direction == "work" else "💼 Переключить: с работы"
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(text="Сейчас", callback_data=f"cross:check:{direction}:0"),
                InlineKeyboardButton(text="+10 мин", callback_data=f"cross:check:{direction}:10"),
                InlineKeyboardButton(text="+20 мин", callback_data=f"cross:check:{direction}:20"),
                InlineKeyboardButton(text="+30 мин", callback_data=f"cross:check:{direction}:30"),
            ],
            [
                InlineKeyboardButton(
                    text="📋 Окна на ближайшие 2 часа",
                    callback_data=f"cross:windows:{direction}",
                )
            ],
            [
                InlineKeyboardButton(text=switch_label, callback_data=f"cross:other:{other_dir}"),
                InlineKeyboardButton(text="← Меню", callback_data="cross:menu"),
            ],
        ]
    )


def build_windows_keyboard(direction: str = "work") -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="🔄 Обновить", callback_data=f"cross:windows:{direction}"
                ),
                InlineKeyboardButton(
                    text="← К прогнозу", callback_data=f"cross:check:{direction}:0"
                ),
            ],
            [InlineKeyboardButton(text="🚦 Меню переезда", callback_data="cross:menu")],
        ]
    )
