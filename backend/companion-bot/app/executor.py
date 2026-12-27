from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Any

from app.api_client import CommandApiClient
from app.config import Settings
from app.notes_processor import export_note_to_file, format_note_markdown

LOG = logging.getLogger(__name__)

# Give Home Assistant's ASP-100 Syncleo UDP session time to finish before sending the next command.
BREEZER_CMD_DELAY_SEC = 2.0

CAT_LABELS = {
    "groceries": "🛒 Продукты и дом",
    "clothes": "👕 Одежда",
    "attention": "⚠️ Внимание",
}

PRESET_LABELS = {
    "manual": "ручной",
    "turbo": "турбо",
}

ALL_LIGHT_IDS: tuple[str, ...] = (
    "kitchen",
    "kitchen-rz",
    "corridor",
    "bedroom",
    "bedroom-sconce",
    "bathroom",
    "bathroom-mirror",
    "kids",
    "living",
)

LIGHT_LABELS: dict[str, str] = {
    "kitchen": "кухня",
    "kitchen-rz": "рабочая зона кухни",
    "corridor": "коридор",
    "bedroom": "спальня",
    "bedroom-sconce": "бра в спальне",
    "bathroom": "ванная",
    "bathroom-mirror": "зеркало в ванной",
    "kids": "детская",
    "living": "гостиная",
    "new-year": "Новый год",
}

VACUUM_DAY_SHORT: dict[int, str] = {
    1: "Пн",
    2: "Вт",
    3: "Ср",
    4: "Чт",
    5: "Пт",
    6: "Сб",
    7: "Вс",
}


def format_vacuum_schedule_line(item: dict[str, Any]) -> str:
    icon = "✅" if item.get("enabled") else "⏸"
    time_str = str(item.get("timeOfDay") or "??:??")
    kind = str(item.get("kind") or "recurring")
    if kind == "once":
        raw_date = str(item.get("runDate") or "").strip()
        if len(raw_date) == 10 and raw_date.count("-") == 2:
            parts = raw_date.split("-")
            cadence = f"один раз {parts[2]}.{parts[1]}"
        else:
            cadence = "один раз"
    else:
        days = sorted(int(d) for d in (item.get("days") or []) if isinstance(d, int))
        if days == [1, 2, 3, 4, 5, 6, 7]:
            cadence = "каждый день"
        elif days == [1, 2, 3, 4, 5]:
            cadence = "будни"
        elif days == [6, 7]:
            cadence = "выходные"
        else:
            cadence = ", ".join(VACUUM_DAY_SHORT.get(d, str(d)) for d in days)
    label = str(item.get("label") or "").strip()
    suffix = f" ({label})" if label else ""
    return f"{icon} {time_str} — {cadence}{suffix}"


@dataclass(frozen=True)
class ExecutionResult:
    summary_lines: list[str]
    has_hardware: bool
    reaction_emoji: str


async def execute_actions(
    settings: Settings,
    api: CommandApiClient,
    actions: list[dict[str, Any]],
    *,
    author: str = "",
    user_id: int | None = None,
    telegram_user_id: int | None = None,
    telegram_message_id: int | None = None,
    transcript: str = "",
    is_voice: bool = False,
    source: str = "telegram",
) -> ExecutionResult:
    summary_lines: list[str] = []
    has_hardware = False
    reaction_emoji = "👍"

    for action in actions:
        kind = action.get("type")
        if kind == "add_shopping":
            items = action.get("items", [])
            if not items:
                continue
            res = await api.add_shopping_items(
                items,
                added_by=author,
                added_by_user_id=user_id,
                telegram_user_id=telegram_user_id,
                source=source,
            )
            created = res.get("created", [])
            grouped: dict[str, list[str]] = {}
            for item in created:
                cat = item.get("category", "groceries")
                label = (
                    f"{item['title']} ({item['quantity']})"
                    if item.get("quantity")
                    else item["title"]
                )
                grouped.setdefault(cat, []).append(label)
            for cat, names in grouped.items():
                summary_lines.append(f"{CAT_LABELS.get(cat, '🛒 Покупки')}: {', '.join(names)}")
            reaction_emoji = "👍"

        elif kind == "add_task":
            raw_tasks = action.get("tasks", [])
            undated_titles: list[str] = []
            dated_titles: list[str] = []
            for entry in raw_tasks:
                if isinstance(entry, dict):
                    clean = str(entry.get("title") or "").strip()
                    due_date = str(entry.get("due_date") or "").strip() or None
                else:
                    clean = str(entry or "").strip()
                    due_date = None
                if not clean:
                    continue
                created = await api.create_task(
                    clean,
                    created_by=author,
                    created_by_user_id=user_id,
                    telegram_user_id=telegram_user_id,
                    source=source,
                    due_date=due_date,
                )
                created_title = str(created.get("title") or clean)
                created_due = str(created.get("dueDate") or due_date or "").strip()
                if created_due:
                    parts = created_due.split("-")
                    short_date = f"{parts[2]}.{parts[1]}" if len(parts) == 3 else created_due
                    dated_titles.append(f"{created_title} ({short_date})")
                else:
                    undated_titles.append(created_title)
            if undated_titles:
                summary_lines.append(f"📋 Дела: {', '.join(undated_titles)}")
                reaction_emoji = "👍"
            if dated_titles:
                summary_lines.append(f"📅 Календарь: {', '.join(dated_titles)}")
                reaction_emoji = "👍"

        elif kind == "set_trash":
            needed = bool(action.get("needed"))
            note = str(action.get("note") or "")
            await api.set_trash_needed(
                needed=needed,
                note=note,
                actor=author,
                actor_user_id=user_id,
                telegram_user_id=telegram_user_id,
                source=source,
            )
            summary_lines.append("🗑 Отметил: надо вынести мусор" if needed else "✅ Мусор вынесен")
            reaction_emoji = "👀" if needed else "👏"

        elif kind == "save_note":
            raw_text = str(action.get("text") or transcript).strip()
            title = str(action.get("title") or "").strip()
            tags = list(action.get("tags") or [])
            formatted = format_note_markdown(
                raw_text,
                author=author,
                source_type="voice" if is_voice else source,
                transcript=transcript,
            )
            merged_tags = list(dict.fromkeys([*tags, *formatted.tags]))
            created = await api.create_note(
                title=title or formatted.title,
                raw_text=raw_text,
                markdown_body=formatted.markdown_body,
                tags=merged_tags,
                source_type="voice" if is_voice else source,
                author=author,
                author_user_id=user_id,
                telegram_user_id=telegram_user_id,
                telegram_message_id=telegram_message_id,
                transcript=transcript,
            )
            if settings.notes_export_dir:
                try:
                    export_note_to_file(settings.notes_export_dir, created["id"], formatted)
                except Exception as exc:
                    LOG.warning("Failed to export note %s: %s", created["id"], exc)
            summary_lines.append(f"💡 Заметка: {title or formatted.title}")
            reaction_emoji = "✍"

        elif kind == "control_breezer":
            has_hardware = True
            room = action["room"]
            targets = (
                [("спальня", "asp100-bed")]
                if room == "bedroom"
                else [("детская", "asp100-kids")]
                if room == "kids"
                else [("спальня", "asp100-bed"), ("детская", "asp100-kids")]
            )
            for room_ru, prefix in targets:
                changes: list[str] = []
                ops: list[tuple[str, str, Any]] = []
                on_val = action.get("on")
                preset = action.get("preset")
                speed = action.get("speed")
                temp = action.get("temperature")

                if on_val is False:
                    ops.append(("relay", prefix, False))
                    changes.append("выкл")
                elif preset == "turbo":
                    ops.append(("sensor", f"{prefix}-preset", "turbo"))
                    changes.append("турбо")
                    if temp is not None:
                        ops.append(("sensor", f"{prefix}-setpoint", str(temp)))
                        changes.append(f"{temp} °C")
                else:
                    # Only 2 active modes are used: manual (with speed 1..7) and turbo.
                    # If the breezer is already running in manual mode, skip redundant preset=manual
                    # so HA executes just a single UDP command (~4-5s instead of ~12-15s).
                    current_preset = await api.get_whitelisted_sensor(f"{prefix}-preset")
                    already_manual = current_preset == "manual"

                    if speed is not None:
                        if not already_manual:
                            ops.append(("sensor", f"{prefix}-preset", "manual"))
                            changes.append("вкл")
                        ops.append(("sensor", f"{prefix}-speed", str(speed)))
                        changes.append(f"скорость {speed}")
                    elif preset == "manual":
                        if not already_manual:
                            ops.append(("sensor", f"{prefix}-preset", "manual"))
                        changes.append("ручной")
                    elif on_val is True or temp is not None:
                        if not already_manual:
                            ops.append(("relay", prefix, True))
                            changes.append("вкл")

                    if temp is not None:
                        ops.append(("sensor", f"{prefix}-setpoint", str(temp)))
                        changes.append(f"{temp} °C")

                for idx, (op_kind, target_id, op_val) in enumerate(ops):
                    if idx > 0:
                        await asyncio.sleep(BREEZER_CMD_DELAY_SEC)
                    if op_kind == "relay":
                        await api.set_whitelisted_relay(target_id, bool(op_val))
                    else:
                        await api.set_whitelisted_sensor(target_id, str(op_val))

                summary_lines.append(f"💨 Приточка ({room_ru}): {', '.join(changes)}")
            reaction_emoji = "👍"

        elif kind == "control_light":
            has_hardware = True
            on_val = bool(action.get("on"))
            raw_targets = list(action.get("targets") or [])
            relay_ids: list[str] = []
            seen_relays: set[str] = set()
            has_all_lights = False
            has_new_year = False
            named_lights: list[str] = []

            for target in raw_targets:
                if target == "all":
                    has_all_lights = True
                    for lid in ALL_LIGHT_IDS:
                        if lid not in seen_relays:
                            seen_relays.add(lid)
                            relay_ids.append(lid)
                elif target == "new-year":
                    has_new_year = True
                    if target not in seen_relays:
                        seen_relays.add(target)
                        relay_ids.append(target)
                elif target in LIGHT_LABELS:
                    if target not in seen_relays:
                        seen_relays.add(target)
                        relay_ids.append(target)
                    named_lights.append(LIGHT_LABELS[target])

            for relay_id in relay_ids:
                await api.set_whitelisted_relay(relay_id, on_val)

            state_ru = "вкл" if on_val else "выкл"
            if has_all_lights:
                summary_lines.append(f"💡 Весь свет: {state_ru}")
            elif named_lights:
                summary_lines.append(f"💡 Свет ({', '.join(named_lights)}): {state_ru}")
            if has_new_year:
                summary_lines.append(f"🎄 Новый год: {state_ru}")
            reaction_emoji = "👍"

        elif kind == "vacuum_schedule":
            op = str(action.get("op") or "create").strip().lower()
            if op == "list":
                items = await api.list_vacuum_schedules()
                if not items:
                    summary_lines.append("🤖 Пылесос: расписание пока не задано.")
                else:
                    lines = ["🤖 Расписание пылесоса:"] + [
                        format_vacuum_schedule_line(item) for item in items
                    ]
                    summary_lines.append("\n".join(lines))
                reaction_emoji = "👍"
            elif op == "cancel_all":
                items = await api.list_vacuum_schedules()
                active_items = [item for item in items if item.get("enabled")]
                if not active_items:
                    summary_lines.append("🤖 Пылесос: активных таймеров нет.")
                else:
                    for item in active_items:
                        if item.get("kind") == "once":
                            await api.delete_vacuum_schedule(int(item["id"]))
                        else:
                            await api.toggle_vacuum_schedule(int(item["id"]), enabled=False)
                    summary_lines.append(
                        f"🤖 Пылесос: отключено таймеров — {len(active_items)}."
                    )
                reaction_emoji = "👍"
            elif op == "create":
                created = await api.create_vacuum_schedule(
                    kind=str(action.get("kind") or "once"),
                    time_of_day=action.get("time"),
                    days=action.get("days"),
                    run_date=action.get("run_date"),
                    delay_minutes=action.get("delay_minutes"),
                    label=str(action.get("label") or ""),
                    created_by=author,
                    created_by_user_id=user_id,
                    telegram_user_id=telegram_user_id,
                    source=source,
                )
                summary_lines.append(
                    f"🤖 Таймер пылесоса: {format_vacuum_schedule_line(created)}"
                )
                reaction_emoji = "👍"

    return ExecutionResult(
        summary_lines=summary_lines,
        has_hardware=has_hardware,
        reaction_emoji=reaction_emoji,
    )
