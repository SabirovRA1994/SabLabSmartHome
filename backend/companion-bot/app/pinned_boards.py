from __future__ import annotations

import asyncio
import hashlib
import html
import json
import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from aiogram import Bot
from aiogram.exceptions import TelegramBadRequest
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from app.api_client import CommandApiClient
from app.config import Settings

LOG = logging.getLogger(__name__)

MOSCOW = timezone(timedelta(hours=3))

SHOPPING_CATEGORIES: tuple[tuple[str, str, str], ...] = (
    ("groceries", "🛒 Продукты и дом", ""),
    ("clothes", "👕 Одежда", "👕 "),
    ("attention", "⚠️ Внимание", "⚠️ "),
)

MAX_SHOPPING_BOUGHT_SHOWN = 6
MAX_DONE_TASKS_SHOWN = 5


def _esc(value: Any) -> str:
    return html.escape(str(value or "").strip())


def _short_due(due_date: str | None) -> str:
    raw = str(due_date or "").strip()
    if not raw:
        return ""
    parts = raw.split("-")
    if len(parts) == 3:
        return f"{parts[2]}.{parts[1]}"
    return raw


def shopping_fingerprint(overview: dict[str, Any]) -> str:
    snapshot: list[Any] = []
    for cat, _, _ in SHOPPING_CATEGORIES:
        section = overview.get(cat) or {}
        header = section.get("list") or {}
        items = section.get("items") or []
        snapshot.append(
            [
                cat,
                header.get("id"),
                header.get("title"),
                [
                    [i.get("id"), i.get("title"), i.get("quantity"), bool(i.get("bought"))]
                    for i in items
                ],
            ]
        )
    raw = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def tasks_fingerprint(tasks: list[dict[str, Any]], trash: dict[str, Any]) -> str:
    snapshot = {
        "trash": [bool(trash.get("needed")), str(trash.get("note") or "").strip()],
        "tasks": [
            [
                t.get("id"),
                t.get("title"),
                bool(t.get("done")),
                t.get("dueDate"),
            ]
            for t in tasks
        ],
    }
    raw = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def render_shopping_board(
    overview: dict[str, Any], *, updated_at: datetime | None = None
) -> str:
    now = updated_at or datetime.now(MOSCOW)
    total_remaining = 0
    sections: list[str] = []

    for cat, label, _ in SHOPPING_CATEGORIES:
        section = overview.get(cat) or {}
        items = section.get("items") or []
        unbought = [i for i in items if not i.get("bought")]
        bought = [i for i in items if i.get("bought")]
        total_remaining += len(unbought)

        if not unbought and not bought:
            continue

        block = [f"<b>{label}</b> ({len(unbought)})"]
        for item in unbought:
            title = _esc(item.get("title"))
            qty = _esc(item.get("quantity"))
            suffix = f" — <i>{qty}</i>" if qty else ""
            block.append(f"▫️ {title}{suffix}")

        if bought:
            shown = bought[:MAX_SHOPPING_BOUGHT_SHOWN]
            for item in shown:
                title = _esc(item.get("title"))
                qty = _esc(item.get("quantity"))
                suffix = f" ({qty})" if qty else ""
                block.append(f"✅ <s>{title}{suffix}</s>")
            extra = len(bought) - len(shown)
            if extra > 0:
                block.append(f"<i>… и ещё куплено: {extra}</i>")

        sections.append("\n".join(block))

    if total_remaining > 0:
        header = f"📌 <b>Покупки</b> · осталось {total_remaining}"
    else:
        header = "📌 <b>Покупки</b> · всё куплено ✨"

    if not sections:
        body = "Список пуст. Напишите или надиктуйте, что нужно купить."
    else:
        body = "\n\n".join(sections)

    footer = f"<i>Обновлено {now.strftime('%H:%M')}</i>"
    text = f"{header}\n\n{body}\n\n{footer}"
    if len(text) > 3900:
        text = text[:3850].rstrip() + f"\n…\n\n{footer}"
    return text


def build_shopping_board_keyboard(
    overview: dict[str, Any], *, confirm_close: bool = False
) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []

    if confirm_close:
        groceries = overview.get("groceries") or {}
        remaining = len([i for i in (groceries.get("items") or []) if not i.get("bought")])
        rows.append(
            [
                InlineKeyboardButton(
                    text=f"↪️ Закрыть продукты и перенести ({remaining})",
                    callback_data="pin:shop:close:carry",
                )
            ]
        )
        rows.append(
            [
                InlineKeyboardButton(
                    text="🆕 Закрыть продукты и начать чисто",
                    callback_data="pin:shop:close:fresh",
                )
            ]
        )
        rows.append([InlineKeyboardButton(text="← Отмена", callback_data="pin:shop:refresh")])
        return InlineKeyboardMarkup(inline_keyboard=rows)

    groceries_items = (overview.get("groceries") or {}).get("items") or []
    controls: list[InlineKeyboardButton] = [
        InlineKeyboardButton(text="🔄 Обновить", callback_data="pin:shop:refresh")
    ]
    if groceries_items:
        controls.append(
            InlineKeyboardButton(text="📦 Закрыть продукты", callback_data="pin:shop:close_prompt")
        )
    rows.append(controls)
    return InlineKeyboardMarkup(inline_keyboard=rows)


def render_tasks_board(
    tasks: list[dict[str, Any]],
    trash: dict[str, Any],
    *,
    updated_at: datetime | None = None,
) -> str:
    now = updated_at or datetime.now(MOSCOW)
    active = [t for t in tasks if not t.get("done")]
    done = [t for t in tasks if t.get("done")]

    if active:
        header = f"📌 <b>Дела и дом</b> · активных {len(active)}"
    else:
        header = "📌 <b>Дела и дом</b> · всё выполнено ✨"

    if trash.get("needed"):
        note = _esc(trash.get("note"))
        note_part = f" — <i>{note}</i>" if note else ""
        trash_line = f"🗑 <b>Мусор: надо вынести!</b>{note_part}"
    else:
        trash_line = "✅ Мусор: вынесен"

    lines = [header, "", trash_line]

    if active:
        lines.append("")
        for task in active:
            title = _esc(task.get("title"))
            due = _short_due(task.get("dueDate"))
            if due:
                lines.append(f"📅 <b>{due}</b> — {title}")
            else:
                lines.append(f"▫️ {title}")
    else:
        lines.append("")
        lines.append("Активных дел нет. Напишите или надиктуйте задачу сюда.")

    if done:
        lines.append("")
        shown = done[:MAX_DONE_TASKS_SHOWN]
        for task in shown:
            lines.append(f"✅ <s>{_esc(task.get('title'))}</s>")
        extra = len(done) - len(shown)
        if extra > 0:
            lines.append(f"<i>… и ещё выполнено: {extra}</i>")

    footer = f"<i>Обновлено {now.strftime('%H:%M')}</i>"
    lines.append("")
    lines.append(footer)

    text = "\n".join(lines)
    if len(text) > 3900:
        text = text[:3850].rstrip() + f"\n…\n\n{footer}"
    return text


def build_tasks_board_keyboard(
    tasks: list[dict[str, Any]], trash: dict[str, Any]
) -> InlineKeyboardMarkup:
    trash_btn = (
        InlineKeyboardButton(text="✅ Вынес мусор", callback_data="pin:trash:set:0")
        if trash.get("needed")
        else InlineKeyboardButton(text="🗑 Надо вынести мусор", callback_data="pin:trash:set:1")
    )
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                trash_btn,
                InlineKeyboardButton(text="🔄 Обновить", callback_data="pin:tasks:refresh"),
            ]
        ]
    )


class PinnedBoardsManager:
    """Keeps live pinned summary messages updated in Shopping and Tasks forum topics."""

    def __init__(self, bot: Bot, settings: Settings, api: CommandApiClient) -> None:
        self._bot = bot
        self._settings = settings
        self._api = api
        base_dir = Path(settings.notes_export_dir) if settings.notes_export_dir else Path("/tmp")
        self._state_path = base_dir / ".pinned_messages.json"
        self._state: dict[str, dict[str, int]] = self._load_state()
        self._fingerprints: dict[str, str] = {}
        self._locks: dict[str, asyncio.Lock] = {
            "shopping": asyncio.Lock(),
            "tasks": asyncio.Lock(),
        }
        self._bg_tasks: set[asyncio.Task[Any]] = set()

    def _load_state(self) -> dict[str, dict[str, int]]:
        try:
            if self._state_path.exists():
                raw = json.loads(self._state_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    return raw
        except Exception as exc:
            LOG.warning("Failed to load pinned board state from %s: %s", self._state_path, exc)
        return {}

    def _save_state(self) -> None:
        try:
            self._state_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._state_path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(self._state, indent=2), encoding="utf-8")
            tmp.replace(self._state_path)
        except Exception as exc:
            LOG.warning("Failed to persist pinned board state to %s: %s", self._state_path, exc)

    def _target(self, kind: str) -> tuple[int, int] | None:
        chat_id = self._settings.telegram_chat_id
        if chat_id is None:
            return None
        thread_id = (
            self._settings.topic_shopping_id
            if kind == "shopping"
            else self._settings.topic_trash_id
        )
        if thread_id is None:
            return None
        return chat_id, thread_id

    def _get_saved_message_id(self, kind: str, chat_id: int, thread_id: int) -> int | None:
        entry = self._state.get(kind)
        if not isinstance(entry, dict):
            return None
        if entry.get("chat_id") == chat_id and entry.get("thread_id") == thread_id:
            msg_id = entry.get("message_id")
            if isinstance(msg_id, int) and msg_id > 0:
                return msg_id
        return None

    def _set_saved_message_id(self, kind: str, chat_id: int, thread_id: int, message_id: int) -> None:
        self._state[kind] = {
            "chat_id": chat_id,
            "thread_id": thread_id,
            "message_id": message_id,
        }
        self._save_state()

    def _clear_saved_message_id(self, kind: str) -> None:
        if kind in self._state:
            self._state.pop(kind, None)
            self._save_state()

    def schedule_sync(self, *kinds: str, force: bool = False) -> None:
        targets = kinds or ("shopping", "tasks")
        for kind in targets:
            if kind not in ("shopping", "tasks"):
                continue
            task = asyncio.create_task(self._safe_sync(kind, force=force))
            self._bg_tasks.add(task)
            task.add_done_callback(self._bg_tasks.discard)

    async def _safe_sync(self, kind: str, *, force: bool = False) -> None:
        try:
            if kind == "shopping":
                await self.sync_shopping(force=force)
            elif kind == "tasks":
                await self.sync_tasks(force=force)
        except Exception as exc:
            LOG.warning("Background pinned board sync (%s) failed: %s", kind, exc)

    async def sync_shopping(
        self,
        *,
        force: bool = False,
        recreate: bool = False,
        confirm_close: bool = False,
    ) -> bool:
        target = self._target("shopping")
        if target is None:
            return False
        chat_id, thread_id = target

        async with self._locks["shopping"]:
            overview = await self._api.get_shopping_overview()
            fp = shopping_fingerprint(overview) + (":close" if confirm_close else "")
            existing_id = None if recreate else self._get_saved_message_id("shopping", chat_id, thread_id)
            if not force and not recreate and existing_id and self._fingerprints.get("shopping") == fp:
                return False

            text = render_shopping_board(overview)
            markup = build_shopping_board_keyboard(overview, confirm_close=confirm_close)
            updated = await self._upsert_pin("shopping", chat_id, thread_id, existing_id, text, markup)
            if updated:
                self._fingerprints["shopping"] = fp
            return updated

    async def sync_tasks(self, *, force: bool = False, recreate: bool = False) -> bool:
        target = self._target("tasks")
        if target is None:
            return False
        chat_id, thread_id = target

        async with self._locks["tasks"]:
            tasks, trash = await asyncio.gather(
                self._api.list_tasks(100),
                self._api.get_trash_status(),
            )
            fp = tasks_fingerprint(tasks, trash)
            existing_id = None if recreate else self._get_saved_message_id("tasks", chat_id, thread_id)
            if not force and not recreate and existing_id and self._fingerprints.get("tasks") == fp:
                return False

            text = render_tasks_board(tasks, trash)
            markup = build_tasks_board_keyboard(tasks, trash)
            updated = await self._upsert_pin("tasks", chat_id, thread_id, existing_id, text, markup)
            if updated:
                self._fingerprints["tasks"] = fp
            return updated

    async def _upsert_pin(
        self,
        kind: str,
        chat_id: int,
        thread_id: int,
        existing_id: int | None,
        text: str,
        markup: InlineKeyboardMarkup,
    ) -> bool:
        if existing_id is not None:
            try:
                await self._bot.edit_message_text(
                    chat_id=chat_id,
                    message_id=existing_id,
                    text=text,
                    reply_markup=markup,
                    parse_mode="HTML",
                )
                return True
            except TelegramBadRequest as exc:
                low = str(exc).lower()
                if "message is not modified" in low:
                    return True
                if (
                    "message to edit not found" in low
                    or "message_id_invalid" in low
                    or "message can't be edited" in low
                ):
                    LOG.info("Pinned %s board message %s missing, recreating", kind, existing_id)
                    self._clear_saved_message_id(kind)
                else:
                    raise

        sent = await self._bot.send_message(
            chat_id=chat_id,
            message_thread_id=thread_id,
            text=text,
            reply_markup=markup,
            parse_mode="HTML",
            disable_notification=True,
        )
        self._set_saved_message_id(kind, chat_id, thread_id, sent.message_id)
        try:
            await self._bot.pin_chat_message(
                chat_id=chat_id,
                message_id=sent.message_id,
                disable_notification=True,
            )
            LOG.info("Created and pinned %s board message_id=%s in thread=%s", kind, sent.message_id, thread_id)
        except Exception as exc:
            LOG.warning("Sent %s board message_id=%s but pin failed: %s", kind, sent.message_id, exc)
        return True

    async def run_periodic_sync(self, interval_sec: int = 20) -> None:
        # Initial sync shortly after startup so pins exist immediately
        await asyncio.sleep(2)
        while True:
            await self._safe_sync("shopping", force=False)
            await self._safe_sync("tasks", force=False)
            await asyncio.sleep(interval_sec)
