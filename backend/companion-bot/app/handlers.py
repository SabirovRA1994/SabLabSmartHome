from __future__ import annotations

import html
import io
import logging
import re
from typing import Any

from aiogram import Bot, F, Router
from aiogram.filters import Command
from aiogram.types import (
    CallbackQuery,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    Message,
    ReactionTypeEmoji,
)

from app.ai_router import (
    AiRouter,
    is_chitchat_ack,
    parse_task_entries,
    parse_vacuum_schedule_request,
)
from app.api_client import CommandApiClient
from app.config import Settings
from app.executor import execute_actions, format_vacuum_schedule_line
from app.notes_processor import export_note_to_file, format_note_markdown
from app.parser import parse_shopping_message
from app.pinned_boards import PinnedBoardsManager

LOG = logging.getLogger(__name__)

_TRASH_DONE_RE = re.compile(
    r"\b(вынес|вынесли|выкинул|выкинули|готово|сделано|убрал|убрали|ок|done)\b",
    re.IGNORECASE,
)
_TRASH_WORD_RE = re.compile(r"\bмусор\w*", re.IGNORECASE)


def _author_name(message_or_cb: Message | CallbackQuery) -> str:
    user = message_or_cb.from_user
    if not user:
        return "Telegram"
    return (user.first_name or user.username or str(user.id)).strip()


async def _react(message: Message, emoji: str = "👍") -> bool:
    for candidate in (emoji, "👍"):
        try:
            await message.react([ReactionTypeEmoji(emoji=candidate)])
            return True
        except Exception as exc:
            LOG.debug("Reaction %s failed: %s", candidate, exc)
    return False


def _is_authorized(settings: Settings, chat_id: int | None, user_id: int | None) -> bool:
    if settings.allowed_user_ids and (user_id not in settings.allowed_user_ids):
        return False
    if settings.telegram_chat_id is not None:
        if chat_id != settings.telegram_chat_id:
            if not (
                settings.allowed_user_ids
                and user_id in settings.allowed_user_ids
                and chat_id == user_id
            ):
                return False
    return True


def _topic_hint(
    settings: Settings,
    thread_id: int | None,
    *,
    is_topic_message: bool | None = None,
    is_private: bool = False,
) -> str | None:
    if is_private:
        return "general"
    if thread_id is not None:
        if settings.topic_shopping_id == thread_id:
            return "shopping"
        if settings.topic_trash_id == thread_id:
            return "tasks"
        if settings.topic_notes_id == thread_id:
            return "ideas"
        if settings.topic_work_id == thread_id:
            return "work"
        if settings.topic_general_id == thread_id:
            return "general"
    if thread_id is None or thread_id == 1 or is_topic_message is False:
        return "general"
    return None


def _render_shopping_text(data: dict[str, Any]) -> str:
    header = data["list"]
    items = data.get("items", [])
    title = header.get("title", "Покупки")
    remaining = header.get("remainingCount", 0)
    total = header.get("totalCount", len(items))

    lines = [f"🛒 <b>{title}</b> ({total - remaining}/{total})"]
    if not items:
        lines.append("Список пока пуст. Просто напишите или надиктуйте, что нужно купить.")
        return "\n".join(lines)

    unbought = [i for i in items if not i.get("bought")]
    bought = [i for i in items if i.get("bought")]

    for item in unbought:
        qty = f" — <i>{item['quantity']}</i>" if item.get("quantity") else ""
        lines.append(f"▫️ {item['title']}{qty}")
    if bought:
        lines.append("")
        for item in bought:
            qty = f" ({item['quantity']})" if item.get("quantity") else ""
            lines.append(f"✅ <s>{item['title']}{qty}</s>")
    return "\n".join(lines)


def _shopping_keyboard(data: dict[str, Any]) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []
    unbought = [i for i in data.get("items", []) if not i.get("bought")]
    for item in unbought[:10]:
        label = item["title"]
        if item.get("quantity"):
            label = f"{label} ({item['quantity']})"
        rows.append(
            [
                InlineKeyboardButton(
                    text=f"☐ {label[:40]}", callback_data=f"shop:toggle:{item['id']}"
                )
            ]
        )
    rows.append(
        [
            InlineKeyboardButton(text="🔄 Обновить", callback_data="shop:refresh"),
            InlineKeyboardButton(text="📦 Закрыть список", callback_data="shop:close_prompt"),
        ]
    )
    return InlineKeyboardMarkup(inline_keyboard=rows)


def _trash_keyboard(needed: bool) -> InlineKeyboardMarkup:
    if needed:
        return InlineKeyboardMarkup(
            inline_keyboard=[
                [InlineKeyboardButton(text="✅ Вынес мусор", callback_data="trash:set:0")],
                [InlineKeyboardButton(text="🔄 Обновить статус", callback_data="trash:status")],
            ]
        )
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [InlineKeyboardButton(text="🗑 Надо вынести мусор", callback_data="trash:set:1")],
            [InlineKeyboardButton(text="🔄 Обновить статус", callback_data="trash:status")],
        ]
    )


def build_followup_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(text="✅ Да, вынес", callback_data="trash:set:0"),
                InlineKeyboardButton(text="⏳ Нет, ещё стоит", callback_data="trash:keep"),
            ]
        ]
    )


def _render_trash_text(status: dict[str, Any]) -> str:
    if status.get("needed"):
        note = f"\nЗаметка: <i>{status['note']}</i>" if status.get("note") else ""
        who = f" ({status['updatedBy']})" if status.get("updatedBy") else ""
        return (
            f"🗑 <b>Надо выкинуть мусор!</b>{who}{note}\n"
            f"Напомню при следующем открытии входной двери."
        )
    return "✅ <b>Мусор вынесен.</b> Напоминание выключено."


def _render_vacuum_schedules_text(items: list[dict[str, Any]]) -> str:
    lines = ["🤖 <b>Расписание пылесоса</b>"]
    if not items:
        lines.append("Пока пусто. Можно написать: <i>«запусти пылесос через 30 минут»</i> или <i>«запускай пылесос по будням в 11:00»</i>.")
    else:
        for item in items:
            line = html.escape(format_vacuum_schedule_line(item))
            detail = str(item.get("lastRunDetail") or "").strip()
            if detail:
                line += f"\n   <i>{html.escape(detail)}</i>"
            lines.append(line)
    lines.append("\n<i>Автозапуск только если пылесос на базе и заряд ≥ 20%.</i>")
    return "\n".join(lines)


def _vacuum_schedules_keyboard(items: list[dict[str, Any]]) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []
    for item in items[:8]:
        sid = item["id"]
        label = format_vacuum_schedule_line(item)[:36]
        rows.append(
            [
                InlineKeyboardButton(text=label, callback_data=f"vac:toggle:{sid}"),
                InlineKeyboardButton(text="🗑", callback_data=f"vac:del:{sid}"),
            ]
        )
    rows.append(
        [
            InlineKeyboardButton(text="⏱ +30 мин", callback_data="vac:delay:30"),
            InlineKeyboardButton(text="⏱ +1 час", callback_data="vac:delay:60"),
            InlineKeyboardButton(text="🔄 Обновить", callback_data="vac:refresh"),
        ]
    )
    return InlineKeyboardMarkup(inline_keyboard=rows)


def sync_boards_for_actions(
    boards: PinnedBoardsManager | None, actions: list[dict[str, Any]]
) -> None:
    if boards is None:
        return
    kinds = {a.get("type") for a in actions}
    if "add_shopping" in kinds:
        boards.schedule_sync("shopping")
    if "add_task" in kinds or "set_trash" in kinds:
        boards.schedule_sync("tasks")


def build_router(
    settings: Settings,
    api: CommandApiClient,
    ai: AiRouter,
    boards: PinnedBoardsManager | None = None,
) -> Router:
    router = Router()

    @router.message(Command("chatinfo"))
    async def cmd_chatinfo(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        bootstrapping = settings.telegram_chat_id is None and not settings.allowed_user_ids
        if not bootstrapping and not _is_authorized(settings, message.chat.id, user_id):
            return
        thread_id = message.message_thread_id
        await message.reply(
            f"<b>SabLab Chat Info</b>\n"
            f"<code>TELEGRAM_CHAT_ID={message.chat.id}</code>\n"
            f"<code>message_thread_id={thread_id if thread_id is not None else 'none'}</code>\n"
            f"<code>user_id={user_id}</code>",
            parse_mode="HTML",
        )

    @router.message(Command("start", "help"))
    async def cmd_help(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        if not _is_authorized(settings, message.chat.id, user_id):
            return
        await message.reply(
            "<b>SabLab Companion Bot</b>\n\n"
            "• <b>Голосовые работают везде</b> — можно диктовать покупки, дела, мусор, идеи, таймер пылесоса и управление светом, «Новым годом» и приточкой.\n"
            "• В <b>Shopping</b>: товары автоматически раскладываются на «Продукты и дом», «Одежда» и «Внимание».\n"
            "• В <b>Tasks</b>: дела и мусор (/trash).\n"
            "• В <b>Ideas</b>: идеи в базу + Markdown.\n"
            "• В <b>Work</b>: 🚦 переезд Удельная (/crossing).\n\n"
            "Команды: /vacuum, /crossing, /list, /close, /trash, /note, /pin, /chatinfo",
            parse_mode="HTML",
        )

    @router.message(Command("pin"))
    async def cmd_pin(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        if not _is_authorized(settings, message.chat.id, user_id):
            return
        if boards is None:
            await message.reply("Закрепы не активны.")
            return
        args = (message.text or "").split()[1:]
        recreate = any(a.lower() in ("reset", "new", "recreate") for a in args)
        hint = _topic_hint(
            settings,
            message.message_thread_id,
            is_topic_message=message.is_topic_message,
            is_private=message.chat.type == "private",
        )
        if hint == "shopping":
            await boards.sync_shopping(force=True, recreate=recreate)
        elif hint == "tasks":
            await boards.sync_tasks(force=True, recreate=recreate)
        else:
            await boards.sync_shopping(force=True, recreate=recreate)
            await boards.sync_tasks(force=True, recreate=recreate)
        await _react(message, "📌")

    @router.message(Command("list", "shop"))
    async def cmd_list(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        if not _is_authorized(settings, message.chat.id, user_id):
            return
        data = await api.get_active_shopping("groceries")
        await message.reply(
            _render_shopping_text(data),
            reply_markup=_shopping_keyboard(data),
            parse_mode="HTML",
        )

    @router.message(Command("close"))
    async def cmd_close(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        if not _is_authorized(settings, message.chat.id, user_id):
            return
        data = await api.get_active_shopping("groceries")
        remaining = data["list"].get("remainingCount", 0)
        kb = InlineKeyboardMarkup(
            inline_keyboard=[
                [
                    InlineKeyboardButton(
                        text=f"↪️ Закрыть и перенести остаток ({remaining})",
                        callback_data="shop:close:carry",
                    )
                ],
                [
                    InlineKeyboardButton(
                        text="🆕 Закрыть и начать с чистого листа",
                        callback_data="shop:close:fresh",
                    )
                ],
                [InlineKeyboardButton(text="Отмена", callback_data="shop:cancel")],
            ]
        )
        await message.reply(
            f"Закрыть текущий список <b>{data['list']['title']}</b> и создать новый?",
            reply_markup=kb,
            parse_mode="HTML",
        )

    @router.message(Command("trash"))
    async def cmd_trash(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        if not _is_authorized(settings, message.chat.id, user_id):
            return
        status = await api.get_trash_status()
        await message.reply(
            _render_trash_text(status),
            reply_markup=_trash_keyboard(bool(status.get("needed"))),
            parse_mode="HTML",
        )

    @router.message(Command("vacuum"))
    async def cmd_vacuum(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        if not _is_authorized(settings, message.chat.id, user_id):
            return
        parts = (message.text or "").split(maxsplit=1)
        arg = parts[1].strip() if len(parts) > 1 else ""
        if arg:
            parsed = parse_vacuum_schedule_request(f"пылесос {arg}")
            if parsed is not None and parsed.get("op") != "list":
                await _execute_actions(
                    settings, api, message, [parsed], is_voice=False, force_reply=True, boards=boards
                )
                return
        items = await api.list_vacuum_schedules()
        await message.reply(
            _render_vacuum_schedules_text(items),
            reply_markup=_vacuum_schedules_keyboard(items),
            parse_mode="HTML",
        )

    @router.callback_query(F.data.startswith("vac:"))
    async def cb_vacuum(cb: CallbackQuery) -> None:
        user_id = cb.from_user.id if cb.from_user else None
        chat_id = cb.message.chat.id if cb.message else None
        if not _is_authorized(settings, chat_id, user_id):
            await cb.answer("Нет доступа", show_alert=True)
            return
        parts = (cb.data or "").split(":")
        action = parts[1] if len(parts) > 1 else ""
        if action == "toggle" and len(parts) == 3:
            await api.toggle_vacuum_schedule(int(parts[2]))
            await cb.answer("Переключено")
        elif action == "del" and len(parts) == 3:
            await api.delete_vacuum_schedule(int(parts[2]))
            await cb.answer("Удалено")
        elif action == "delay" and len(parts) == 3:
            mins = int(parts[2])
            label = f"Через {mins} мин" if mins < 60 else f"Через {mins // 60} ч"
            await api.create_vacuum_schedule(
                kind="once",
                delay_minutes=mins,
                label=label,
                created_by=_author_name(cb),
                telegram_user_id=user_id,
                source="telegram",
            )
            await cb.answer(f"Таймер: {label}")
        else:
            await cb.answer("Обновлено")
        items = await api.list_vacuum_schedules()
        if cb.message:
            await cb.message.edit_text(
                _render_vacuum_schedules_text(items),
                reply_markup=_vacuum_schedules_keyboard(items),
                parse_mode="HTML",
            )

    @router.message(Command("note"))
    async def cmd_note(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        if not _is_authorized(settings, message.chat.id, user_id):
            return
        text = (message.text or "").split(maxsplit=1)
        body = text[1].strip() if len(text) > 1 else ""
        if not body:
            await message.reply(
                "Напишите текст заметки после /note или просто кидайте в топик «Ideas»."
            )
            return
        await _save_note_message(settings, api, message, raw_text=body, source_type="text")

    @router.callback_query(F.data.startswith("shop:"))
    async def cb_shop(cb: CallbackQuery) -> None:
        user_id = cb.from_user.id if cb.from_user else None
        chat_id = cb.message.chat.id if cb.message else None
        if not _is_authorized(settings, chat_id, user_id):
            await cb.answer("Нет доступа", show_alert=True)
            return

        parts = (cb.data or "").split(":")
        action = parts[1] if len(parts) > 1 else ""
        if action == "refresh":
            data = await api.get_active_shopping("groceries")
            if cb.message:
                await cb.message.edit_text(
                    _render_shopping_text(data),
                    reply_markup=_shopping_keyboard(data),
                    parse_mode="HTML",
                )
            await cb.answer("Обновлено")
        elif action == "toggle" and len(parts) == 3:
            item_id = int(parts[2])
            await api.toggle_shopping_item(item_id)
            data = await api.get_active_shopping("groceries")
            if cb.message:
                await cb.message.edit_text(
                    _render_shopping_text(data),
                    reply_markup=_shopping_keyboard(data),
                    parse_mode="HTML",
                )
            if boards:
                boards.schedule_sync("shopping")
            await cb.answer("Готово")
        elif action == "undo" and len(parts) == 3:
            ids = [int(x) for x in parts[2].split(",") if x.isdigit()]
            for item_id in ids:
                try:
                    await api.delete_shopping_item(item_id)
                except Exception:
                    pass
            if cb.message:
                await cb.message.edit_text("↩️ Добавление отменено.")
            if boards:
                boards.schedule_sync("shopping")
            await cb.answer("Удалено")
        elif action == "close_prompt":
            data = await api.get_active_shopping("groceries")
            remaining = data["list"].get("remainingCount", 0)
            kb = InlineKeyboardMarkup(
                inline_keyboard=[
                    [
                        InlineKeyboardButton(
                            text=f"↪️ Закрыть и перенести остаток ({remaining})",
                            callback_data="shop:close:carry",
                        )
                    ],
                    [
                        InlineKeyboardButton(
                            text="🆕 Закрыть и начать с чистого листа",
                            callback_data="shop:close:fresh",
                        )
                    ],
                    [InlineKeyboardButton(text="← Назад к списку", callback_data="shop:refresh")],
                ]
            )
            if cb.message:
                await cb.message.edit_text(
                    f"Закрыть <b>{data['list']['title']}</b>?",
                    reply_markup=kb,
                    parse_mode="HTML",
                )
            await cb.answer()
        elif action == "close" and len(parts) == 3:
            carry = parts[2] == "carry"
            res = await api.close_shopping_list(
                carry_over_unbought=carry, actor=_author_name(cb)
            )
            data = await api.get_active_shopping("groceries")
            carried = res.get("carriedCount", 0)
            prefix = (
                f"📦 Закрыт список «{res['closedList']['title']}».\n"
                f"Перенесено позиций: {carried}.\n\n"
                if carry
                else f"📦 Закрыт список «{res['closedList']['title']}». Открыт новый чистый список.\n\n"
            )
            if cb.message:
                await cb.message.edit_text(
                    prefix + _render_shopping_text(data),
                    reply_markup=_shopping_keyboard(data),
                    parse_mode="HTML",
                )
            if boards:
                boards.schedule_sync("shopping")
            await cb.answer("Список закрыт")
        elif action == "cancel":
            if cb.message:
                await cb.message.edit_text("Отменено.")
            await cb.answer()

    @router.callback_query(F.data.startswith("trash:"))
    async def cb_trash(cb: CallbackQuery) -> None:
        user_id = cb.from_user.id if cb.from_user else None
        chat_id = cb.message.chat.id if cb.message else None
        if not _is_authorized(settings, chat_id, user_id):
            await cb.answer("Нет доступа", show_alert=True)
            return

        parts = (cb.data or "").split(":")
        action = parts[1] if len(parts) > 1 else ""
        if action == "set" and len(parts) == 3:
            needed = parts[2] == "1"
            status = await api.set_trash_needed(
                needed=needed, actor=_author_name(cb), telegram_user_id=user_id
            )
            if cb.message:
                await cb.message.edit_text(
                    _render_trash_text(status),
                    reply_markup=_trash_keyboard(bool(status.get("needed"))),
                    parse_mode="HTML",
                )
            if boards:
                boards.schedule_sync("tasks")
            await cb.answer("Отмечено: надо вынести" if needed else "Отлично, сброшено!")
        elif action == "status":
            status = await api.get_trash_status()
            if cb.message:
                await cb.message.edit_text(
                    _render_trash_text(status),
                    reply_markup=_trash_keyboard(bool(status.get("needed"))),
                    parse_mode="HTML",
                )
            await cb.answer("Обновлено")
        elif action == "keep":
            if cb.message:
                await cb.message.edit_text(
                    "⏳ Понял, оставил напоминание активным до следующего выхода."
                )
            await cb.answer("Оставил активным")

    @router.callback_query(F.data.startswith("note:"))
    async def cb_note(cb: CallbackQuery) -> None:
        user_id = cb.from_user.id if cb.from_user else None
        chat_id = cb.message.chat.id if cb.message else None
        if not _is_authorized(settings, chat_id, user_id):
            await cb.answer("Нет доступа", show_alert=True)
            return
        parts = (cb.data or "").split(":")
        action = parts[1] if len(parts) > 1 else ""
        note_id = int(parts[2]) if len(parts) == 3 and parts[2].isdigit() else 0
        if action == "md" and note_id:
            md = await api.get_note_markdown(note_id)
            snippet = md[:3500]
            if cb.message:
                await cb.message.reply(f"<pre>{snippet}</pre>", parse_mode="HTML")
            await cb.answer()
        elif action == "del" and note_id:
            await api.delete_note(note_id)
            if cb.message:
                await cb.message.edit_text("🗑 Заметка удалена.")
            await cb.answer("Удалено")

    @router.callback_query(F.data.startswith("pin:"))
    async def cb_pin(cb: CallbackQuery) -> None:
        user_id = cb.from_user.id if cb.from_user else None
        chat_id = cb.message.chat.id if cb.message else None
        if not _is_authorized(settings, chat_id, user_id):
            await cb.answer("Нет доступа", show_alert=True)
            return
        if boards is None:
            await cb.answer("Закрепы не активны", show_alert=True)
            return

        parts = (cb.data or "").split(":")
        scope = parts[1] if len(parts) > 1 else ""
        action = parts[2] if len(parts) > 2 else ""

        if scope == "shop":
            if action == "refresh":
                await boards.sync_shopping(force=True)
                await cb.answer("Обновлено")
            elif action == "toggle" and len(parts) == 4 and parts[3].isdigit():
                await api.toggle_shopping_item(int(parts[3]))
                await boards.sync_shopping(force=True)
                await cb.answer("Готово")
            elif action == "close_prompt":
                await boards.sync_shopping(force=True, confirm_close=True)
                await cb.answer()
            elif action == "close" and len(parts) == 4:
                carry = parts[3] == "carry"
                await api.close_shopping_list(
                    carry_over_unbought=carry, actor=_author_name(cb)
                )
                await boards.sync_shopping(force=True)
                await cb.answer("Список продуктов закрыт")
            else:
                await cb.answer()
        elif scope == "task":
            if action == "toggle" and len(parts) == 4 and parts[3].isdigit():
                await api.toggle_task(int(parts[3]))
                await boards.sync_tasks(force=True)
                await cb.answer("Готово")
            else:
                await cb.answer()
        elif scope == "tasks" and action == "refresh":
            await boards.sync_tasks(force=True)
            await cb.answer("Обновлено")
        elif scope == "trash" and action == "set" and len(parts) == 4:
            needed = parts[3] == "1"
            await api.set_trash_needed(
                needed=needed, actor=_author_name(cb), telegram_user_id=user_id
            )
            await boards.sync_tasks(force=True)
            await cb.answer("Отмечено: надо вынести" if needed else "Мусор вынесен!")
        else:
            await cb.answer()

    @router.message()
    async def on_message(message: Message) -> None:
        user_id = message.from_user.id if message.from_user else None
        if not _is_authorized(settings, message.chat.id, user_id):
            LOG.info(
                "Ignored message from unauthorized chat_id=%s (expected %s) user_id=%s",
                message.chat.id,
                settings.telegram_chat_id,
                user_id,
            )
            return

        is_private = message.chat.type == "private" or (
            user_id is not None and message.chat.id == user_id
        )
        hint = _topic_hint(
            settings,
            message.message_thread_id,
            is_topic_message=message.is_topic_message,
            is_private=is_private,
        )
        if hint is None:
            if message.text or message.caption or message.voice or message.audio:
                LOG.info(
                    "Ignored message in non-whitelisted topic chat=%s thread=%s user=%s type=%s",
                    message.chat.id,
                    message.message_thread_id,
                    user_id,
                    message.content_type,
                )
            return

        text = (message.text or message.caption or "").strip()
        LOG.info(
            "Incoming msg chat=%s thread=%s hint=%s user=%s type=%s text_len=%d",
            message.chat.id,
            message.message_thread_id,
            hint,
            user_id,
            message.content_type,
            len(text),
        )

        # 1) Voice & audio messages work EVERYWHERE (Shopping, Tasks, Ideas, General, DM)
        if message.voice or message.audio:
            await _handle_voice_message(settings, api, ai, message, hint, boards=boards)
            return

        if not text or text.startswith("/"):
            return

        # 2) Shopping topic: strictly shopping (LLM categorizes, fallback to deterministic parser)
        if hint == "shopping":
            if is_chitchat_ack(text):
                LOG.info("Ignored chitchat ack in shopping topic: text_len=%d", len(text))
                return
            if ai.llm_enabled:
                actions = await ai.route_text(text, topic_hint="shopping")
                if actions:
                    await _execute_actions(
                        settings, api, message, actions, is_voice=False, boards=boards
                    )
                    return
            await _fallback_shopping(api, message, text, boards=boards)
            return

        # 3) Tasks topic: strictly tasks (except explicit 'мусор' -> trash indicator).
        # Regular text messages are saved verbatim with deterministic Russian date extraction
        # so the 3B LLM never rewrites facts/events (e.g. train ticket -> "book train") or drops dates.
        if hint == "tasks":
            if _TRASH_WORD_RE.search(text):
                if ai.llm_enabled:
                    actions = await ai.route_text(text, topic_hint="tasks")
                    if actions:
                        await _execute_actions(
                            settings, api, message, actions, is_voice=False, boards=boards
                        )
                        return
                await _fallback_trash(api, message, text, boards=boards)
                return
            await _fallback_task(api, message, text, boards=boards)
            return

        # 4) Ideas topic: strictly ideas/notes
        if hint == "ideas":
            if ai.llm_enabled:
                actions = await ai.route_text(text, topic_hint="ideas")
                if actions:
                    await _execute_actions(
                        settings, api, message, actions, is_voice=False, boards=boards
                    )
                    return
            source_type = "forward" if message.forward_origin else "text"
            await _save_note_message(settings, api, message, raw_text=text, source_type=source_type)
            return

        # 4b) Work topic: only explicit crossing commands/triggers (handled by crossing router)
        if hint == "work":
            return

        # 5) General topic or DM: deterministic vacuum timer or LLM routing
        vac_action = parse_vacuum_schedule_request(text)
        if vac_action is not None:
            await _execute_actions(
                settings,
                api,
                message,
                [vac_action],
                is_voice=False,
                force_reply=True,
                boards=boards,
            )
            return
        if ai.llm_enabled:
            actions = await ai.route_text(text, topic_hint="general")
            if actions:
                await _execute_actions(
                    settings, api, message, actions, is_voice=False, force_reply=True, boards=boards
                )

    return router


async def _handle_voice_message(
    settings: Settings,
    api: CommandApiClient,
    ai: AiRouter,
    message: Message,
    hint: str,
    *,
    boards: PinnedBoardsManager | None = None,
) -> None:
    media = message.voice or message.audio
    if not media or not message.bot:
        return
    if not ai.stt_enabled:
        if hint == "ideas":
            duration = media.duration or 0
            placeholder = (
                f"[Голосовая заметка {duration} сек — STT не подключён]\n"
                f"file_id: {media.file_id}"
            )
            await _save_note_message(
                settings, api, message, raw_text=placeholder, source_type="voice"
            )
        else:
            await message.reply("🎙 Распознавание голоса (Whisper) сейчас не подключено.")
        return

    buf = io.BytesIO()
    await message.bot.download(media, destination=buf)
    filename = getattr(media, "file_name", None) or "voice.ogg"
    transcript = await ai.transcribe_voice(buf.getvalue(), filename=filename)
    if not transcript:
        await message.reply("🎙 Не удалось разобрать голосовое — попробуйте ещё раз.")
        return

    if ai.llm_enabled:
        actions = await ai.route_text(transcript, topic_hint=hint)
        if actions:
            await _execute_actions(
                settings, api, message, actions, transcript=transcript, is_voice=True, boards=boards
            )
            return

    # Deterministic fallback if LLM is off or returned no actions
    if hint == "shopping":
        await _fallback_shopping(
            api, message, transcript, voice_transcript=transcript, boards=boards
        )
    elif hint == "tasks":
        if _TRASH_WORD_RE.search(transcript):
            await _fallback_trash(api, message, transcript, boards=boards)
        else:
            await _fallback_task(
                api, message, transcript, voice_transcript=transcript, boards=boards
            )
    elif hint == "ideas":
        await _save_note_message(
            settings, api, message, raw_text=transcript, source_type="voice", transcript=transcript
        )
    else:
        vac_action = parse_vacuum_schedule_request(transcript)
        if vac_action is not None:
            await _execute_actions(
                settings,
                api,
                message,
                [vac_action],
                transcript=transcript,
                is_voice=True,
                force_reply=True,
                boards=boards,
            )
        else:
            await message.reply(f"🎙 «{transcript}»\nНе понял, какое действие выполнить.")


async def _execute_actions(
    settings: Settings,
    api: CommandApiClient,
    message: Message,
    actions: list[dict[str, Any]],
    *,
    transcript: str = "",
    is_voice: bool = False,
    force_reply: bool = False,
    boards: PinnedBoardsManager | None = None,
) -> None:
    author = _author_name(message)
    user_id = message.from_user.id if message.from_user else None
    result = await execute_actions(
        settings,
        api,
        actions,
        author=author,
        telegram_user_id=user_id,
        telegram_message_id=message.message_id,
        transcript=transcript,
        is_voice=is_voice,
        source="telegram",
    )
    sync_boards_for_actions(boards, actions)

    await _react(message, result.reaction_emoji)
    # Reply explicitly for voice messages, hardware commands, or General topic routing
    if (is_voice or result.has_hardware or force_reply) and result.summary_lines:
        prefix = f"🎙 <i>«{transcript}»</i>\n" if is_voice and transcript else ""
        await message.reply(prefix + "\n".join(result.summary_lines), parse_mode="HTML")


async def _fallback_shopping(
    api: CommandApiClient,
    message: Message,
    text: str,
    *,
    voice_transcript: str = "",
    boards: PinnedBoardsManager | None = None,
) -> None:
    parsed = parse_shopping_message(text)
    if not parsed:
        return
    user_id = message.from_user.id if message.from_user else None
    res = await api.add_shopping_items(
        [{"title": p.title, "quantity": p.quantity, "category": "groceries"} for p in parsed],
        added_by=_author_name(message),
        telegram_user_id=user_id,
    )
    if boards:
        boards.schedule_sync("shopping")
    created = res.get("created", [])
    if voice_transcript:
        names = ", ".join(
            f"{item['title']} ({item['quantity']})" if item.get("quantity") else item["title"]
            for item in created
        )
        await _react(message, "👍")
        await message.reply(f"🎙 <i>«{voice_transcript}»</i>\n🛒 {names}", parse_mode="HTML")
        return
    if await _react(message, "👍"):
        return
    names = ", ".join(item["title"] for item in created)
    await message.reply(f"➕ Добавлено: <b>{names}</b>", parse_mode="HTML")


async def _fallback_task(
    api: CommandApiClient,
    message: Message,
    text: str,
    *,
    voice_transcript: str = "",
    boards: PinnedBoardsManager | None = None,
) -> None:
    entries = parse_task_entries(text)
    if not entries:
        return
    user_id = message.from_user.id if message.from_user else None
    author = _author_name(message)
    dated_lines: list[str] = []
    undated_lines: list[str] = []
    for entry in entries:
        title = str(entry.get("title") or "").strip()
        due_date = entry.get("due_date")
        if not title:
            continue
        created = await api.create_task(
            title[:300],
            created_by=author,
            telegram_user_id=user_id,
            due_date=due_date,
        )
        saved_title = str(created.get("title") or title)
        saved_due = str(created.get("dueDate") or due_date or "").strip()
        if saved_due:
            parts = saved_due.split("-")
            short_due = f"{parts[2]}.{parts[1]}" if len(parts) == 3 else saved_due
            dated_lines.append(f"{saved_title} ({short_due})")
        else:
            undated_lines.append(saved_title)

    if boards:
        boards.schedule_sync("tasks")

    summary_parts: list[str] = []
    if dated_lines:
        summary_parts.append(f"📅 Календарь: {', '.join(dated_lines)}")
    if undated_lines:
        summary_parts.append(f"📋 Дела: {', '.join(undated_lines)}")

    if voice_transcript:
        await _react(message, "👍")
        await message.reply(
            f"🎙 <i>«{voice_transcript}»</i>\n" + "\n".join(summary_parts),
            parse_mode="HTML",
        )
        return
    if await _react(message, "👍"):
        return
    await message.reply("\n".join(summary_parts), parse_mode="HTML")


async def _fallback_trash(
    api: CommandApiClient,
    message: Message,
    text: str,
    *,
    boards: PinnedBoardsManager | None = None,
) -> None:
    user_id = message.from_user.id if message.from_user else None
    if _TRASH_DONE_RE.search(text):
        status = await api.set_trash_needed(
            needed=False, actor=_author_name(message), telegram_user_id=user_id
        )
        if boards:
            boards.schedule_sync("tasks")
        if await _react(message, "👏"):
            return
    else:
        status = await api.set_trash_needed(
            needed=True, note=text[:180], actor=_author_name(message), telegram_user_id=user_id
        )
        if boards:
            boards.schedule_sync("tasks")
        if await _react(message, "👀"):
            return
    await message.reply(
        _render_trash_text(status),
        reply_markup=_trash_keyboard(bool(status.get("needed"))),
        parse_mode="HTML",
    )


async def _save_note_message(
    settings: Settings,
    api: CommandApiClient,
    message: Message,
    *,
    raw_text: str,
    source_type: str,
    transcript: str = "",
) -> None:
    author = _author_name(message)
    tg_user_id = message.from_user.id if message.from_user else None
    formatted = format_note_markdown(
        raw_text, author=author, source_type=source_type, transcript=transcript
    )
    created = await api.create_note(
        title=formatted.title,
        raw_text=raw_text,
        markdown_body=formatted.markdown_body,
        tags=formatted.tags,
        source_type=source_type,
        author=author,
        telegram_user_id=tg_user_id,
        telegram_message_id=message.message_id,
        transcript=transcript,
    )
    note_id = created["id"]
    if settings.notes_export_dir:
        try:
            export_note_to_file(settings.notes_export_dir, note_id, formatted)
        except Exception as exc:
            LOG.warning("Failed to export markdown note %s: %s", note_id, exc)

    if source_type == "voice" and transcript:
        await _react(message, "✍")
        await message.reply(f"🎙 <i>«{transcript}»</i>\n💡 Сохранил заметку (#{note_id})", parse_mode="HTML")
        return

    if await _react(message, "✍"):
        return

    tags_line = (
        f"\nТеги: <code>{' '.join('#' + t for t in formatted.tags)}</code>"
        if formatted.tags
        else ""
    )
    await message.reply(
        f"💡 Сохранил в базу (#{note_id}): <b>{formatted.title}</b>{tags_line}",
        parse_mode="HTML",
    )


async def send_trash_followup(bot: Bot, settings: Settings, api: CommandApiClient) -> None:
    if settings.telegram_chat_id is None:
        return
    status = await api.get_trash_status()
    if not status.get("needed"):
        return
    kwargs: dict[str, Any] = {
        "chat_id": settings.telegram_chat_id,
        "text": "🚪 Выходил из дома — <b>мусор захватил?</b>",
        "reply_markup": build_followup_keyboard(),
        "parse_mode": "HTML",
    }
    if settings.topic_trash_id is not None:
        kwargs["message_thread_id"] = settings.topic_trash_id
    await bot.send_message(**kwargs)


def format_notification_html(payload: dict[str, Any]) -> str:
    kind = str(payload.get("type") or "").strip().lower()
    is_test = bool(payload.get("test"))
    prefix = "🧪 <b>[ТЕСТ]</b> " if is_test else ""

    if kind == "security_motion":
        room = html.escape(str(payload.get("room") or "неизвестная комната"))
        val = payload.get("value")
        level_part = f" (уровень {html.escape(str(val))})" if val is not None else ""
        icon = prefix or "🚨 "
        return (
            f"{icon}<b>Дом в режиме охраны, но есть движение</b>\n"
            f"Комната: <b>{room}</b>{level_part}"
        )
    if kind == "leak":
        src = html.escape(str(payload.get("source") or "датчик протечки"))
        return f"💧 <b>ПРОТЕЧКА ВОДЫ!</b>\nИсточник: <b>{src}</b>"
    if kind == "leak_cleared":
        return "✅ <b>Режим протечки сброшен</b> — вода в норме."
    if kind == "gas_alarm":
        co = html.escape(str(payload.get("co", "—")))
        ch = html.escape(str(payload.get("ch", "—")))
        return f"🔥 <b>ТРЕВОГА ГАЗ!</b>\nПревышен порог датчика (CO: <b>{co}</b>, CH: <b>{ch}</b>)"
    if kind == "gas_fault":
        return "⚠️ <b>Неисправность датчика газа</b> (<code>wb-modbus-1-0</code>)"
    if kind == "door_left_open":
        mins = html.escape(str(payload.get("minutes") or 4))
        return f"🚪 <b>Входная дверь не закрыта уже {mins} мин</b> — проверьте, плотно ли захлопнули."
    if kind == "door_closed":
        return "✅ <b>Входная дверь закрыта.</b>"
    if kind == "breezer_offline":
        room = html.escape(str(payload.get("room") or "приточка"))
        mins = html.escape(str(payload.get("minutes") or 5))
        return f"📡 <b>Приточка «{room}» не на связи</b> уже {mins} мин (HA → MQTT)."
    if kind == "breezer_online":
        room = html.escape(str(payload.get("room") or "приточка"))
        return f"✅ <b>Приточка «{room}» снова на связи.</b>"
    if kind == "battery_low":
        title = html.escape(str(payload.get("title") or payload.get("device") or "датчик"))
        pct = html.escape(str(payload.get("battery") or "<15"))
        return f"🪫 <b>Низкий заряд батарейки ({pct}%)</b>: {title}"
    if kind == "maintenance":
        msg = html.escape(str(payload.get("message") or "Пора выполнить домашний регламент"))
        return f"🧹 <b>Регламент</b>\n{msg}"
    if kind == "humidifier_water_low":
        water = payload.get("water")
        pct_part = f" ({html.escape(str(water))}%)" if water not in (None, "") else ""
        return f"💧 <b>В увлажнителе заканчивается вода{pct_part}</b> — пора пополнить."
    if kind == "humidifier_dry_reminder":
        hum = payload.get("humidity")
        hum_part = f" ({html.escape(str(hum))}%)" if hum not in (None, "") else ""
        return f"💧 <b>Увлажнитель не работает, а в спальне очень сухо{hum_part}, пополни пожалуйста.</b>"

    message = str(payload.get("message") or "").strip()
    if not message:
        return "🔔 Уведомление умного дома"
    return f"🔔 {html.escape(message)}"


async def send_notification(bot: Bot, settings: Settings, payload: dict[str, Any]) -> None:
    if settings.telegram_chat_id is None:
        return
    kind = str(payload.get("type") or "").strip().lower()
    kwargs: dict[str, Any] = {
        "chat_id": settings.telegram_chat_id,
        "text": format_notification_html(payload),
        "parse_mode": "HTML",
    }
    if bool(payload.get("silent")) or kind == "breezer_online":
        kwargs["disable_notification"] = True
    if settings.topic_notifications_id is not None:
        kwargs["message_thread_id"] = settings.topic_notifications_id
    await bot.send_message(**kwargs)
