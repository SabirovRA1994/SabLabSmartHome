from __future__ import annotations

import html
import logging
import re
from datetime import datetime, timedelta
from typing import Callable

from aiogram import F, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import Command
from aiogram.types import CallbackQuery, Message

from app.config import Settings
from app.features.crossing.config import CrossingConfig
from app.features.crossing.keyboards import (
    build_main_menu_keyboard,
    build_other_time_keyboard,
    build_result_keyboard,
    build_windows_keyboard,
)
from app.features.crossing.predictor import (
    ClosureWindow,
    CrossingForecast,
    CrossingStatus,
    TrainPass,
    evaluate_crossing,
    resolve_tz,
    upcoming_windows,
)
from app.features.crossing.schedule_provider import CachedScheduleService, ScheduleResult

LOG = logging.getLogger(__name__)

_CROSSING_TRIGGER_RE = re.compile(
    r"^(?:🚦\s*)?(?:переезд(?:\s+удельн\w*)?|удельн\w*\s+переезд)\s*[!?]*$",
    re.IGNORECASE,
)

_STATUS_HEADERS = {
    CrossingStatus.GREEN: "🟢 <b>Можно ехать через Удельную</b>",
    CrossingStatus.YELLOW: "🟡 <b>На грани — риск не успеть</b>",
    CrossingStatus.RED: "🔴 <b>Вероятно закрыт / закроется в пути</b>",
}

_FOOTER_NOTE = (
    '<i>По расписанию электричек/поездов; задержки РЖД не учтены.\n'
    'Данные предоставлены сервисом <a href="https://rasp.yandex.ru/">Яндекс.Расписания</a>.</i>'
)


def is_crossing_trigger(text: str) -> bool:
    return bool(_CROSSING_TRIGGER_RE.match((text or "").strip()))


def _format_train_bullet(train: TrainPass) -> str:
    t_str = train.pass_time.strftime("%H:%M")
    approx = "~" if train.estimated else ""
    num = f" №{html.escape(train.number)}" if train.number else ""
    kind = " (экспресс)" if train.express_type else ""
    return f"  • {approx}{t_str} — {html.escape(train.direction_label)}{num}{kind}"


def _format_window_block(window: ClosureWindow, *, label: str) -> list[str]:
    span = f"{window.start.strftime('%H:%M')}–{window.end.strftime('%H:%M')}"
    lines = [f"{label}: <b>{span}</b> (откроется ~{window.end.strftime('%H:%M')})"]
    for train in window.trains[:6]:
        lines.append(_format_train_bullet(train))
    extra = len(window.trains) - 6
    if extra > 0:
        lines.append(f"  <i>… и ещё поездов: {extra}</i>")
    return lines


def format_menu_html(cfg: CrossingConfig) -> str:
    return (
        "🚦 <b>Переезд Удельная</b>\n"
        f"Выберите направление (подъезд: с работы {cfg.work_to_crossing_min}–{cfg.work_to_crossing_max} мин, "
        f"из дома {cfg.home_to_crossing_min}–{cfg.home_to_crossing_max} мин):"
    )


def format_forecast_html(
    cfg: CrossingConfig,
    direction: str,
    offset_min: int,
    forecast: CrossingForecast,
    schedule: ScheduleResult,
) -> str:
    dir_title = "от работы" if direction == "work" else "от дома"
    t_min = cfg.work_to_crossing_min if direction == "work" else cfg.home_to_crossing_min
    t_max = cfg.work_to_crossing_max if direction == "work" else cfg.home_to_crossing_max

    lines = [
        _STATUS_HEADERS[forecast.status],
        html.escape(forecast.summary),
        "",
    ]

    eta_range = f"{forecast.eta_min.strftime('%H:%M')}–{forecast.eta_max.strftime('%H:%M')}"
    when_prefix = f"Выезд через +{offset_min} мин · " if offset_min > 0 else ""
    lines.append(f"🚗 {when_prefix}подъезд <b>{eta_range}</b> ({t_min}–{t_max} мин {dir_title})")

    if forecast.blocking_window is not None:
        lines.append("")
        lines.extend(_format_window_block(forecast.blocking_window, label="🚧 Окно закрытия"))
    elif forecast.next_window is not None:
        lines.append("")
        lines.extend(_format_window_block(forecast.next_window, label="🕒 Ближайшее закрытие"))

    if schedule.is_stale and schedule.fetched_at is not None:
        lines.append("")
        lines.append(
            f"⚠️ <i>Кэш от {schedule.fetched_at.strftime('%d.%m %H:%M')} (нет связи с API).</i>"
        )

    lines.append("")
    lines.append(_FOOTER_NOTE)
    return "\n".join(lines)


def format_windows_html(
    now: datetime,
    windows: list[ClosureWindow],
    schedule: ScheduleResult,
) -> str:
    end = now + timedelta(hours=2)
    lines = [
        f"📋 <b>Окна закрытия Удельной</b> ({now.strftime('%H:%M')}–{end.strftime('%H:%M')})",
        "",
    ]
    if not windows:
        lines.append("🟢 В ближайшие 2 часа поездов по расписанию нет — переезд свободен.")
    else:
        for w in windows:
            span = f"{w.start.strftime('%H:%M')}–{w.end.strftime('%H:%M')}"
            trains_brief = ", ".join(
                f"{'~' if t.estimated else ''}{t.pass_time.strftime('%H:%M')} ({t.direction_label})"
                for t in w.trains[:4]
            )
            if len(w.trains) > 4:
                trains_brief += f" +{len(w.trains) - 4}"
            lines.append(f"🔴 <b>{span}</b> — {html.escape(trains_brief)}")

    if schedule.is_stale and schedule.fetched_at is not None:
        lines.append("")
        lines.append(
            f"⚠️ <i>Кэш от {schedule.fetched_at.strftime('%d.%m %H:%M')} (нет связи с API).</i>"
        )

    lines.append("")
    lines.append(_FOOTER_NOTE)
    return "\n".join(lines)


async def _safe_edit(cb: CallbackQuery, text: str, reply_markup) -> None:
    if not cb.message:
        return
    try:
        await cb.message.edit_text(
            text,
            reply_markup=reply_markup,
            parse_mode="HTML",
            disable_web_page_preview=True,
        )
    except TelegramBadRequest as exc:
        if "message is not modified" not in str(exc).lower():
            raise


def build_crossing_router(
    settings: Settings,
    cfg: CrossingConfig,
    schedule_service: CachedScheduleService,
    is_authorized: Callable[[Settings, int | None, int | None], bool],
) -> Router:
    router = Router(name="crossing")
    tz = resolve_tz(cfg.timezone)

    async def _render_direction(direction: str, offset_min: int) -> tuple[str, object]:
        now = datetime.now(tz)
        check_time = now + timedelta(minutes=offset_min)
        schedule = await schedule_service.get_trains_around(check_time)
        if schedule.error and not schedule.trains:
            text = (
                "🚦 <b>Переезд Удельная</b>\n\n"
                f"⚠️ {html.escape(schedule.error)}\n"
                "Попробуйте обновить позже."
            )
            return text, build_result_keyboard(cfg, direction, offset_min)

        t_min = cfg.work_to_crossing_min if direction == "work" else cfg.home_to_crossing_min
        t_max = cfg.work_to_crossing_max if direction == "work" else cfg.home_to_crossing_max
        forecast = evaluate_crossing(
            check_time,
            schedule.trains,
            travel_min=t_min,
            travel_max=t_max,
            before_min=cfg.before_min,
            after_min=cfg.after_min,
            edge_margin_min=cfg.edge_margin_min,
            merge_gap_min=cfg.merge_gap_min,
            tz_name=cfg.timezone,
        )
        return (
            format_forecast_html(cfg, direction, offset_min, forecast, schedule),
            build_result_keyboard(cfg, direction, offset_min),
        )

    async def _render_windows(direction: str) -> tuple[str, object]:
        now = datetime.now(tz)
        schedule = await schedule_service.get_trains_around(now)
        if schedule.error and not schedule.trains:
            text = (
                "📋 <b>Окна закрытия Удельной</b>\n\n"
                f"⚠️ {html.escape(schedule.error)}"
            )
            return text, build_windows_keyboard(direction)
        windows = upcoming_windows(
            now,
            schedule.trains,
            horizon_hours=2,
            before_min=cfg.before_min,
            after_min=cfg.after_min,
            merge_gap_min=cfg.merge_gap_min,
            tz_name=cfg.timezone,
        )
        return format_windows_html(now, windows, schedule), build_windows_keyboard(direction)

    @router.message(Command("crossing"))
    async def cmd_crossing(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        if not is_authorized(settings, message.chat.id, user_id):
            return
        await message.reply(
            format_menu_html(cfg),
            reply_markup=build_main_menu_keyboard(),
            parse_mode="HTML",
            disable_web_page_preview=True,
        )

    @router.message(F.text.func(lambda t: is_crossing_trigger(t or "")))
    async def msg_crossing_trigger(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        if not is_authorized(settings, message.chat.id, user_id):
            return
        # Allow in Work topic, General topic, or DM
        thread_id = message.message_thread_id
        is_private = message.chat.type == "private" or (
            user_id is not None and message.chat.id == user_id
        )
        in_work = settings.topic_work_id is not None and thread_id == settings.topic_work_id
        in_general = (
            thread_id is None
            or thread_id == 1
            or message.is_topic_message is False
            or (settings.topic_general_id is not None and thread_id == settings.topic_general_id)
        )
        if not (is_private or in_work or in_general):
            return
        await message.reply(
            format_menu_html(cfg),
            reply_markup=build_main_menu_keyboard(),
            parse_mode="HTML",
            disable_web_page_preview=True,
        )

    @router.callback_query(F.data.startswith("cross:"))
    async def cb_crossing(cb: CallbackQuery) -> None:
        user_id = cb.from_user.id if cb.from_user else None
        chat_id = cb.message.chat.id if cb.message else None
        if not is_authorized(settings, chat_id, user_id):
            await cb.answer("Нет доступа", show_alert=True)
            return

        parts = (cb.data or "").split(":")
        action = parts[1] if len(parts) > 1 else ""

        if action == "menu":
            await _safe_edit(cb, format_menu_html(cfg), build_main_menu_keyboard())
            await cb.answer()
            return

        if action == "dir" and len(parts) == 3 and parts[2] in {"work", "home"}:
            text, kb = await _render_direction(parts[2], 0)
            await _safe_edit(cb, text, kb)
            await cb.answer()
            return

        if action == "check" and len(parts) == 4 and parts[2] in {"work", "home"} and parts[3].isdigit():
            offset_min = min(180, int(parts[3]))
            text, kb = await _render_direction(parts[2], offset_min)
            await _safe_edit(cb, text, kb)
            await cb.answer("Обновлено")
            return

        if action == "other":
            direction = parts[2] if len(parts) > 2 and parts[2] in {"work", "home"} else "work"
            dir_name = "с работы домой" if direction == "work" else "из дома на работу"
            await _safe_edit(
                cb,
                f"⏱️ <b>Переезд Удельная · {dir_name}</b>\nВыберите время выезда:",
                build_other_time_keyboard(direction),
            )
            await cb.answer()
            return

        if action == "windows":
            direction = parts[2] if len(parts) > 2 and parts[2] in {"work", "home"} else "work"
            text, kb = await _render_windows(direction)
            await _safe_edit(cb, text, kb)
            await cb.answer()
            return

        await cb.answer()

    return router
