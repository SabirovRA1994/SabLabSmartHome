from __future__ import annotations

from datetime import date, datetime, timedelta
import calendar
import json
import logging
import re
from typing import Any

import httpx

from app.config import Settings
from app.notes_processor import MOSCOW

LOG = logging.getLogger(__name__)

VALID_CATEGORIES = {"groceries", "clothes", "attention"}
VALID_ROOMS = {"bedroom", "kids", "both"}
VALID_PRESETS = {"manual", "turbo"}
VALID_LIGHT_TARGETS = {
    "kitchen",
    "kitchen-rz",
    "corridor",
    "bedroom",
    "bedroom-sconce",
    "bathroom",
    "bathroom-mirror",
    "kids",
    "living",
    "new-year",
    "all",
}
_LIGHT_ALIASES: dict[str, str] = {
    "kitchen": "kitchen",
    "кухня": "kitchen",
    "на кухне": "kitchen",
    "свет на кухне": "kitchen",
    "kitchen-rz": "kitchen-rz",
    "kitchen_rz": "kitchen-rz",
    "рабочая зона": "kitchen-rz",
    "рабочая зона кухни": "kitchen-rz",
    "подсветка кухни": "kitchen-rz",
    "фартук": "kitchen-rz",
    "corridor": "corridor",
    "коридор": "corridor",
    "в коридоре": "corridor",
    "прихожая": "corridor",
    "в прихожей": "corridor",
    "bedroom": "bedroom",
    "спальня": "bedroom",
    "в спальне": "bedroom",
    "bedroom-sconce": "bedroom-sconce",
    "bedroom_sconce": "bedroom-sconce",
    "бра": "bedroom-sconce",
    "бра в спальне": "bedroom-sconce",
    "ночник": "bedroom-sconce",
    "светильник в спальне": "bedroom-sconce",
    "bathroom": "bathroom",
    "ванна": "bathroom",
    "ванная": "bathroom",
    "в ванной": "bathroom",
    "санузел": "bathroom",
    "bathroom-mirror": "bathroom-mirror",
    "bathroom_mirror": "bathroom-mirror",
    "зеркало": "bathroom-mirror",
    "зеркало в ванной": "bathroom-mirror",
    "подсветка зеркала": "bathroom-mirror",
    "kids": "kids",
    "детская": "kids",
    "в детской": "kids",
    "living": "living",
    "гостиная": "living",
    "в гостиной": "living",
    "зал": "living",
    "в зале": "living",
    "new-year": "new-year",
    "new_year": "new-year",
    "newyear": "new-year",
    "новый год": "new-year",
    "гирлянда": "new-year",
    "гирлянды": "new-year",
    "ёлка": "new-year",
    "елка": "new-year",
    "праздник": "new-year",
    "all": "all",
    "весь": "all",
    "весь свет": "all",
    "все": "all",
    "всё": "all",
    "везде": "all",
}
_TRASH_WORD_RE = re.compile(r"\bмусор\w*", re.IGNORECASE)
_ATTENTION_HINT_RE = re.compile(
    r"(?:"
    r"\bлюстр\w*|\bсветильник\w*|\bторшер\w*|\bбра\b|\bспот\w*|\bлампочк\w*|\bламп[ауеы]\b"
    r"|\bмебел\w*|\bкроват\w*|\bдиван\w*|\bшкаф\w*|\bстол\b|\bстул\w*|\bкресл\w*|\bматрас\w*|\bтумб\w*|\bкомод\w*|\bполк[ауи]\b|\bстеллаж\w*|\bвешалк\w*"
    r"|\bсолонк\w*|\bперечниц\w*|\bсковород\w*|\bкастрюл\w*|\bсервиз\w*|\bтарелк\w*|\bбокал\w*|\bкружк\w*|\bчайник\w*|\bкофеварк\w*|\bкофемашин\w*|\bблендер\w*|\bмиксер\w*|\bтостер\w*"
    r"|\bпылесос\w*|\bтелевизор\w*|\bмонитор\w*|\bноутбук\w*|\bпланшет\w*|\bсмартфон\w*|\bнаушник\w*|\bколонк\w*|\bроутер\w*|\bрегистратор\w*|\bкамер\w*"
    r"|\bприточк\w*|\bобогревател\w*|\bувлажнител\w*|\bкондиционер\w*|\bтермоголовк\w*|\bдатчик\w*"
    r"|\bсмесител\w*|\bунитаз\w*|\bраковин\w*|\bсантехник\w*|\bзеркал\w*|\bштор[ауы]\b|\bкарниз\w*|\bков[её]р\w*"
    r"|\bдрел\w*|\bшурупов[её]рт\w*|\bперфоратор\w*|\bинструмент\w*|\bшин[ауы]\b"
    r")",
    re.IGNORECASE,
)
_GROCERY_CONSUMABLE_RE = re.compile(
    r"\b(?:губк\w*|средств\w*|таблетк\w*|порош\w*|гель\w*|салфетк\w*|пакет\w*|фольг\w*|пергамент\w*|бумаг\w*|тряпк\w*|моющее|жидкост\w*)\b",
    re.IGNORECASE,
)
_WHISPER_HALLUCINATION_RE = re.compile(
    r"(?:"
    r"\bсубтитр\w*"
    r"|\bdimatorzok\b"
    r"|\bредактор\s+субтитр\w*"
    r"|\bкорректор\s+[а-я]\."
    r"|\bа\.?\s*семкин\w*|\bа\.?\s*егоров\w*"
    r"|\bпродолжение\s+следует\b"
    r"|\bспасибо\s+за\s+просмотр\b"
    r"|\bподписыва\w*\s+на\s+канал\b"
    r"|\bставь\w*\s+лайк\w*\b"
    r"|\bдо\s+новых\s+встреч\b"
    r"|\bthank\s+you\s+for\s+watching\b"
    r"|^\s*(?:\[[^\]]*\]|\([^)]*\)|музыка|аплодисменты|тишина|смех)\s*[.!?…]*\s*$"
    r")",
    re.IGNORECASE,
)
_CHITCHAT_ACK_RE = re.compile(
    r"^(?:"
    r"ок+|окей|оке|океюшки|ok+|okay|ага+|угу+|да+|нет|неа|не\s+надо|не\s+нужно"
    r"|спс|спасибо(?:\s+большое)?|благодарю|понял[аи]?|понятно|ясно|хорошо|ладно"
    r"|супер|отлично|класс|круто|норм|нормально|договорились|принял[аи]?"
    r"|купил[аи]?|взял[аи]?|готово|сделал[аи]?|есть|уже\s+есть|ок\s+спс"
    r")$",
    re.IGNORECASE,
)
_WORD_TOKEN_RE = re.compile(r"[a-zа-яё0-9]+", re.IGNORECASE)
_GROUNDING_STOPWORDS = frozenset(
    {
        "на", "из", "по", "до", "за", "от", "для", "под", "над", "без", "про", "при",
        "или", "не", "ну", "же", "бы", "во", "со", "ко", "об", "да", "но", "тут", "там",
        "шт", "кг", "гр", "мл", "уп", "пачка", "пачки", "пачек", "упаковка", "упаковки",
        "банка", "банки", "бутылка", "бутылки", "купи", "купить", "надо", "нужно",
        "добавь", "добавить", "возьми", "взять",
    }
)
_DATE_CUE_RE = re.compile(
    r"(?:"
    r"\b(?:сегодня|завтра|послезавтра)\b"
    r"|\b(?:понедельник\w*|вторник\w*|сред[ауеы]|четверг\w*|пятниц[ауеы]|суббот[ауеы]|воскресень\w*|воскресени\w*)\b"
    r"|\b(?:пн|вт|ср|чт|пт|сб|вс)\b"
    r"|\b(?:январ\w*|феврал\w*|март\w*|апрел\w*|ма[йяею]|маем|июн\w*|июл\w*|август\w*|сентябр\w*|октябр\w*|ноябр\w*|декабр\w*)\b"
    r"|\bчерез\s+(?:\d+|пару|несколько|один|два|две|три|четыре|пять|шесть|семь|неделю|месяц|день)\b"
    r"|\b(?:выходн\w+|недел[еюия]|месяц\w*|числ[аео])\b"
    r"|(?<!\d)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)"
    r"|(?<!\d)(?:0?[1-9]|[12]\d|3[01])[./](?:0[1-9]|1[0-2])(?:[./](?:\d{2}|\d{4}))?(?!\d)"
    r"|(?<!\d)(?:[1-9]|[12]\d|3[01])\s*-?\s*(?:го|ого)\b"
    r")",
    re.IGNORECASE,
)
_WEEKDAYS_RU = (
    "понедельник",
    "вторник",
    "среда",
    "четверг",
    "пятница",
    "суббота",
    "воскресенье",
)

SYSTEM_PROMPT = """Ты — домашний роутер SabLab. Верни ТОЛЬКО JSON: {"actions":[...]}.

Типы действий:
1) {"type":"add_shopping","items":[{"title":"...","quantity":"","category":"groceries|clothes|attention"}]}
- groceries: ТОЛЬКО регулярные расходники из супермаркета — еда, напитки, бытовая химия, губки, салфетки, пакеты, туалетная бумага, средства гигиены.
- clothes: одежда, обувь, аксессуары (куртка, ботинки, шапка, носки).
- attention: ВСЁ, что нужно выбирать/искать не в продуктовом — техника, электроника, свет/люстры/светильники, мебель, посуда и кухонные аксессуары (солонка, перечница, сковорода), декор/шторы, ремонт/инструменты/сантехника, автотовары.
2) {"type":"add_task","tasks":[{"title":"...","due_date":"YYYY-MM-DD"|null}]} — дело, задача или событие в календарь. Сохраняй исходный смысл и важные детали (время, место, паспорт); НЕ додумывай глаголы вроде «забронировать» или «купить», если их не было (билет/поезд/запись — это уже факт). Заполняй due_date ТОЛЬКО если в сообщении явно названа дата («сегодня», «завтра», «15 мая», «в пятницу», «27.12»); иначе СТРОГО null (никогда не подставляй сегодняшнюю дату по умолчанию).
3) {"type":"set_trash","needed":true|false,"note":""} — ТОЛЬКО про вынос мусора (если явно упомянуто слово «мусор»).
4) {"type":"save_note","title":"...","text":"...","tags":["..."]} — идея или заметка.
5) {"type":"control_breezer","room":"bedroom|kids|both","on":true|false|null,"preset":"manual|turbo|null","speed":1..7|null,"temperature":15..25|null} — приточка (спальня=bedroom, детская=kids). Два режима: manual (скорость 1..7) и turbo (турбо / скорость 8, без speed).
6) {"type":"control_light","targets":["kitchen"|"kitchen-rz"|"corridor"|"bedroom"|"bedroom-sconce"|"bathroom"|"bathroom-mirror"|"kids"|"living"|"new-year"|"all"],"on":true|false} — свет по комнатам (kitchen=кухня, kitchen-rz=рабочая зона кухни, corridor=коридор, bedroom=спальня, bedroom-sconce=бра в спальне, bathroom=ванная, bathroom-mirror=зеркало в ванной, kids=детская, living=гостиная, all=весь свет) и режим «Новый год» (new-year=новый год/гирлянды/ёлка).
7) {"type":"vacuum_schedule","op":"create"|"list"|"cancel_all","kind":"once"|"recurring","time":"HH:MM"|null,"days":[1..7],"run_date":"YYYY-MM-DD"|null,"delay_minutes":1..1440|null,"label":""} — таймер и расписание робота-пылесоса (days: 1=Пн..7=Вс). Используй ТОЛЬКО когда просят запланировать, показать или отменить уборку пылесоса по времени/расписанию.

Правила топиков:
- shopping -> ТОЛЬКО add_shopping и ТОЛЬКО товары, явно названные в сообщении (НЕ выдумывай товары из примеров); на короткие реплики («ок», «спс», «ага», «поняла») верни {"actions":[]}.
- tasks -> ТОЛЬКО add_task (или set_trash, если явно сказано про мусор).
- ideas -> ТОЛЬКО save_note.
- general -> сам выбери действие; на обычную переписку верни {"actions":[]}.
Водой и газом не управляешь. Только JSON."""


def _extract_json_object(content: str) -> dict[str, Any] | None:
    text = (content or "").strip()
    if not text:
        return None
    # Strip optional ```json ... ``` fences
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL | re.IGNORECASE)
    if fenced:
        text = fenced.group(1)
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start >= 0 and end > start:
            text = text[start : end + 1]
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        LOG.warning("LLM returned non-JSON content: %s", text[:200])
        return None


def _normalize_category(raw: Any, title: str = "") -> str:
    val = str(raw or "").strip().lower()
    if val in VALID_CATEGORIES:
        cat = val
    elif val.startswith("одеж") or val in {"clothing", "wear"}:
        cat = "clothes"
    elif val.startswith("вниман") or val in {"important", "major", "later"}:
        cat = "attention"
    else:
        cat = "groceries"

    # Guardrail for 3B models: promote clear non-supermarket goods (lights, cookware, furniture, tech)
    # out of groceries unless the title clearly describes a supermarket consumable (e.g. "губки для посуды").
    if cat == "groceries" and title and _ATTENTION_HINT_RE.search(title) and not _GROCERY_CONSUMABLE_RE.search(title):
        return "attention"
    return cat


def _normalize_due_date(raw: Any) -> str | None:
    if raw is None or isinstance(raw, bool):
        return None
    val = str(raw).strip()
    if not val or val.lower() in {"null", "none"}:
        return None
    val = val[:10]
    try:
        return date.fromisoformat(val).isoformat()
    except ValueError:
        return None


def _normalize_light_target(raw: Any) -> str | None:
    val = str(raw or "").strip().lower().replace("ё", "е")
    if not val:
        return None
    mapped = _LIGHT_ALIASES.get(val)
    if mapped is not None:
        return mapped
    val_orig = str(raw or "").strip().lower()
    if val_orig in VALID_LIGHT_TARGETS:
        return val_orig
    return None


def _clamp_int(value: Any, low: int, high: int) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = int(round(float(value)))
    except (TypeError, ValueError):
        return None
    if low <= num <= high:
        return num
    return None


def _normalize_hhmm(raw: Any) -> str | None:
    if raw is None or isinstance(raw, bool):
        return None
    text = str(raw).strip()
    m = re.match(r"^([01]?\d|2[0-3])[:.]([0-5]\d)$", text)
    if not m:
        return None
    return f"{int(m.group(1)):02d}:{int(m.group(2)):02d}"


def validate_actions(payload: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not payload or not isinstance(payload, dict):
        return []
    raw_list = payload.get("actions")
    if isinstance(raw_list, list):
        candidates = raw_list
    elif "type" in payload:
        # Small models occasionally return a single action object without {"actions": [...]}
        candidates = [payload]
    elif isinstance(payload.get("items"), list):
        candidates = [{"type": "add_shopping", "items": payload["items"]}]
    else:
        return []

    result: list[dict[str, Any]] = []
    for raw in candidates:
        if not isinstance(raw, dict):
            continue
        kind = str(raw.get("type") or "").strip().lower()
        if kind == "add_shopping":
            raw_items = raw.get("items")
            if not isinstance(raw_items, list):
                continue
            items: list[dict[str, str]] = []
            for item in raw_items:
                if not isinstance(item, dict):
                    continue
                title = str(item.get("title") or "").strip()
                if not title:
                    continue
                title = title[0].upper() + title[1:]
                qty = str(item.get("quantity") or "").strip()[:64]
                cat = _normalize_category(item.get("category"), title)
                items.append({"title": title[:200], "quantity": qty, "category": cat})
            if items:
                result.append({"type": "add_shopping", "items": items})

        elif kind == "add_task":
            raw_tasks = raw.get("tasks")
            parsed_tasks: list[dict[str, str | None]] = []
            if isinstance(raw_tasks, list):
                for entry in raw_tasks:
                    if isinstance(entry, dict):
                        val = str(entry.get("title") or "").strip()
                        due = _normalize_due_date(
                            entry.get("due_date") if "due_date" in entry else entry.get("dueDate")
                        )
                    else:
                        val = str(entry or "").strip()
                        due = None
                    if val:
                        parsed_tasks.append({"title": (val[0].upper() + val[1:])[:300], "due_date": due})
            else:
                single = str(raw.get("title") or raw.get("text") or "").strip()
                if single:
                    due = _normalize_due_date(
                        raw.get("due_date") if "due_date" in raw else raw.get("dueDate")
                    )
                    parsed_tasks.append({"title": (single[0].upper() + single[1:])[:300], "due_date": due})
            seen: set[tuple[str, str | None]] = set()
            deduped: list[dict[str, str | None]] = []
            for item in parsed_tasks:
                key = (item["title"] or "", item["due_date"])
                if key not in seen:
                    seen.add(key)
                    deduped.append(item)
            if deduped:
                result.append({"type": "add_task", "tasks": deduped})

        elif kind == "set_trash":
            needed = raw.get("needed")
            if isinstance(needed, bool):
                result.append(
                    {
                        "type": "set_trash",
                        "needed": needed,
                        "note": str(raw.get("note") or "").strip()[:180],
                    }
                )

        elif kind == "save_note":
            text = str(raw.get("text") or "").strip()
            title = str(raw.get("title") or "").strip()[:120]
            if not text and title:
                text = title
            if text:
                raw_tags = raw.get("tags")
                tags: list[str] = []
                if isinstance(raw_tags, list):
                    tags = [str(t).lstrip("#").strip().lower() for t in raw_tags if str(t).strip()]
                result.append(
                    {"type": "save_note", "title": title, "text": text, "tags": tags[:8]}
                )

        elif kind == "control_breezer":
            room = str(raw.get("room") or "").strip().lower()
            if room in {"спальня", "в спальне"}:
                room = "bedroom"
            elif room in {"детская", "в детской"}:
                room = "kids"
            elif room in {"обе", "везде", "все"}:
                room = "both"
            if room not in VALID_ROOMS:
                continue
            on_val = raw.get("on") if isinstance(raw.get("on"), bool) else None
            preset_raw = str(raw.get("preset") or "").strip().lower()
            preset = preset_raw if preset_raw in VALID_PRESETS else None
            raw_speed = raw.get("speed")
            if preset == "turbo":
                speed = None
            elif not isinstance(raw_speed, bool) and raw_speed in (8, "8"):
                preset = "turbo"
                speed = None
            else:
                speed = _clamp_int(raw_speed, 1, 7)
            temp = _clamp_int(raw.get("temperature"), 15, 25)
            if on_val is None and preset is None and speed is None and temp is None:
                continue
            result.append(
                {
                    "type": "control_breezer",
                    "room": room,
                    "on": on_val,
                    "preset": preset,
                    "speed": speed,
                    "temperature": temp,
                }
            )

        elif kind == "control_light":
            on_val = raw.get("on")
            if not isinstance(on_val, bool):
                continue
            raw_targets = raw.get("targets")
            if isinstance(raw_targets, str):
                target_candidates: list[Any] = [raw_targets]
            elif isinstance(raw_targets, list):
                target_candidates = raw_targets
            elif raw.get("target") is not None:
                target_candidates = [raw.get("target")]
            elif raw.get("room") is not None:
                target_candidates = [raw.get("room")]
            else:
                target_candidates = []

            targets: list[str] = []
            seen_targets: set[str] = set()
            for candidate in target_candidates:
                normalized = _normalize_light_target(candidate)
                if normalized and normalized not in seen_targets:
                    seen_targets.add(normalized)
                    targets.append(normalized)
            if targets:
                result.append(
                    {
                        "type": "control_light",
                        "targets": targets,
                        "on": on_val,
                    }
                )

        elif kind == "vacuum_schedule":
            op = str(raw.get("op") or "create").strip().lower()
            if op in {"list", "show", "status"}:
                result.append({"type": "vacuum_schedule", "op": "list"})
                continue
            if op in {"cancel", "cancel_all", "delete", "clear", "disable", "off"}:
                result.append({"type": "vacuum_schedule", "op": "cancel_all"})
                continue
            if op != "create":
                continue
            delay = _clamp_int(
                raw.get("delay_minutes") if "delay_minutes" in raw else raw.get("delayMinutes"),
                1,
                1440,
            )
            label = str(raw.get("label") or "").strip()[:120]
            if delay is not None:
                result.append(
                    {
                        "type": "vacuum_schedule",
                        "op": "create",
                        "kind": "once",
                        "delay_minutes": delay,
                        "label": label,
                    }
                )
                continue
            time_str = _normalize_hhmm(raw.get("time") or raw.get("time_of_day") or raw.get("timeOfDay"))
            if not time_str:
                continue
            sched_kind = str(raw.get("kind") or "").strip().lower()
            raw_days = raw.get("days")
            days: list[int] = []
            if isinstance(raw_days, list):
                seen_days: set[int] = set()
                for d in raw_days:
                    val = _clamp_int(d, 1, 7)
                    if val is not None and val not in seen_days:
                        seen_days.add(val)
                        days.append(val)
                days.sort()
            if sched_kind == "recurring" or (not sched_kind and days):
                if not days:
                    days = [1, 2, 3, 4, 5, 6, 7]
                result.append(
                    {
                        "type": "vacuum_schedule",
                        "op": "create",
                        "kind": "recurring",
                        "time": time_str,
                        "days": days,
                        "label": label,
                    }
                )
            else:
                run_date = _normalize_due_date(
                    raw.get("run_date") if "run_date" in raw else raw.get("runDate")
                )
                result.append(
                    {
                        "type": "vacuum_schedule",
                        "op": "create",
                        "kind": "once",
                        "time": time_str,
                        "run_date": run_date,
                        "label": label,
                    }
                )
    return result


_MONTH_STEMS: tuple[tuple[str, int], ...] = (
    ("январ", 1),
    ("феврал", 2),
    ("март", 3),
    ("апрел", 4),
    ("июн", 6),
    ("июл", 7),
    ("август", 8),
    ("сентябр", 9),
    ("октябр", 10),
    ("ноябр", 11),
    ("декабр", 12),
)
_WEEKDAY_PATTERNS: tuple[tuple[re.Pattern[str], int], ...] = (
    (re.compile(r"\b(?:понедельник\w*|пн)\b", re.IGNORECASE), 0),
    (re.compile(r"\b(?:вторник\w*|вт)\b", re.IGNORECASE), 1),
    (re.compile(r"\b(?:сред[ауеы]|ср)\b", re.IGNORECASE), 2),
    (re.compile(r"\b(?:четверг\w*|чт)\b", re.IGNORECASE), 3),
    (re.compile(r"\b(?:пятниц[ауеы]|пт)\b", re.IGNORECASE), 4),
    (re.compile(r"\b(?:суббот[ауеы]|сб)\b", re.IGNORECASE), 5),
    (re.compile(r"\b(?:воскресень\w*|воскресени\w*|вс)\b", re.IGNORECASE), 6),
)
_ISO_DATE_RE = re.compile(r"(?<!\d)(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?!\d)")
_DM_DATE_RE = re.compile(
    r"(?<!\d)(0?[1-9]|[12]\d|3[01])[./](0[1-9]|1[0-2])(?:[./](\d{2}|\d{4}))?(?!\d)"
)
_TEXT_MONTH_DATE_RE = re.compile(
    r"(?<!\d)(0?[1-9]|[12]\d|3[01])\s+"
    r"(январ\w*|феврал\w*|март\w*|апрел\w*|ма[йяею]|маем|июн\w*|июл\w*|август\w*|сентябр\w*|октябр\w*|ноябр\w*|декабр\w*)"
    r"(?:\s+(\d{4}))?\b",
    re.IGNORECASE,
)
_IN_N_RE = re.compile(
    r"\bчерез\s+(\d+|пару|один|одну|два|две|три|четыре|пять|шесть|семь)?\s*"
    r"(дн\w*|ден\w*|недел\w*|месяц\w*)\b",
    re.IGNORECASE,
)
_DAY_OF_MONTH_RE = re.compile(
    r"(?<!\d)(0?[1-9]|[12]\d|3[01])(?:\s*-?\s*(?:го|ого)\b|\s+числ[аео]\b)",
    re.IGNORECASE,
)
_BULLET_LINE_RE = re.compile(r"^\s*(?:[-*•–—]|\d+[.)])\s+(.+?)\s*$")
_RU_NUM_WORDS = {
    "один": 1,
    "одну": 1,
    "пару": 2,
    "два": 2,
    "две": 2,
    "три": 3,
    "четыре": 4,
    "пять": 5,
    "шесть": 6,
    "семь": 7,
}


def has_explicit_date_cue(raw_text: str) -> bool:
    return bool(_DATE_CUE_RE.search(raw_text or ""))


def _resolve_year(day: int, month: int, explicit_year: int | None, today: date) -> date | None:
    if explicit_year is not None:
        year = explicit_year + 2000 if explicit_year < 100 else explicit_year
        try:
            return date(year, month, day)
        except ValueError:
            return None
    try:
        candidate = date(today.year, month, day)
    except ValueError:
        return None
    if candidate < today - timedelta(days=1):
        try:
            return date(today.year + 1, month, day)
        except ValueError:
            return candidate
    return candidate


def _month_from_word(word: str) -> int | None:
    low = word.lower()
    if low in {"май", "мая", "мае", "маю", "маем"}:
        return 5
    for stem, num in _MONTH_STEMS:
        if low.startswith(stem):
            return num
    return None


def extract_due_date(raw_text: str, *, today: date | None = None) -> str | None:
    """Deterministically extract an ISO due_date (YYYY-MM-DD) from Russian/numeric text."""
    text = (raw_text or "").strip()
    if not text:
        return None
    base = today or datetime.now(MOSCOW).date()

    # 1) Explicit ISO date: 2026-12-27
    m = _ISO_DATE_RE.search(text)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3))).isoformat()
        except ValueError:
            pass

    # 2) Numeric DD.MM or DD.MM.YY(YY) / DD/MM
    m = _DM_DATE_RE.search(text)
    if m:
        day = int(m.group(1))
        month = int(m.group(2))
        year = int(m.group(3)) if m.group(3) else None
        resolved = _resolve_year(day, month, year, base)
        if resolved is not None:
            return resolved.isoformat()

    # 3) Text month: "27 декабря", "15 мая 2027"
    m = _TEXT_MONTH_DATE_RE.search(text)
    if m:
        day = int(m.group(1))
        month = _month_from_word(m.group(2))
        year = int(m.group(3)) if m.group(3) else None
        if month is not None:
            resolved = _resolve_year(day, month, year, base)
            if resolved is not None:
                return resolved.isoformat()

    # 4) Relative day words
    if re.search(r"\bпослезавтра\b", text, re.IGNORECASE):
        return (base + timedelta(days=2)).isoformat()
    if re.search(r"\bзавтра\b", text, re.IGNORECASE):
        return (base + timedelta(days=1)).isoformat()
    if re.search(r"\bсегодня\b", text, re.IGNORECASE):
        return base.isoformat()

    # 5) "через N дня/недели/месяц"
    m = _IN_N_RE.search(text)
    if m:
        qty_raw = (m.group(1) or "").strip().lower()
        unit = m.group(2).lower()
        count = int(qty_raw) if qty_raw.isdigit() else _RU_NUM_WORDS.get(qty_raw, 1)
        if unit.startswith(("дн", "ден")):
            return (base + timedelta(days=count)).isoformat()
        if unit.startswith("недел"):
            return (base + timedelta(days=7 * count)).isoformat()
        if unit.startswith("месяц"):
            total_months = (base.month - 1) + count
            target_year = base.year + total_months // 12
            target_month = (total_months % 12) + 1
            max_day = calendar.monthrange(target_year, target_month)[1]
            return date(target_year, target_month, min(base.day, max_day)).isoformat()

    # 6) Russian weekdays: "в пятницу", "во вторник"
    for pattern, target_wd in _WEEKDAY_PATTERNS:
        if pattern.search(text):
            delta = (target_wd - base.weekday()) % 7
            if delta == 0:
                delta = 7
            return (base + timedelta(days=delta)).isoformat()

    # 7) Day of month: "15-го", "20 числа"
    m = _DAY_OF_MONTH_RE.search(text)
    if m:
        day = int(m.group(1))
        year, month = base.year, base.month
        if day < base.day:
            month += 1
            if month > 12:
                month = 1
                year += 1
        max_day = calendar.monthrange(year, month)[1]
        if day <= max_day:
            return date(year, month, day).isoformat()

    return None


_VACUUM_WORD_RE = re.compile(r"\b(?:пылесос\w*|роборок\w*|roborock)\b", re.IGNORECASE)
_VACUUM_SHOPPING_GUARD_RE = re.compile(
    r"\b(?:купи\w*|закаж\w*|заказ\w*|фильтр\w*|щ[её]тк\w*|тряпк\w*|мешк\w*|мешок|пакет\w*|запчаст\w*|аккумулятор\w*)\b",
    re.IGNORECASE,
)
_VACUUM_CANCEL_RE = re.compile(
    r"\b(?:отмен\w*|удал\w*|выключ\w*|отключ\w*|убер\w*|убрать|очист\w*|сброс\w*)\b",
    re.IGNORECASE,
)
_VACUUM_SCHED_WORD_RE = re.compile(
    r"\b(?:таймер\w*|расписан\w*|график\w*|автозапуск\w*)\b",
    re.IGNORECASE,
)
_VACUUM_LIST_RE = re.compile(
    r"\b(?:покаж\w*|какие|какой|список|статус|когда\s+(?:убира\w*|запуск\w*|поедет))\b",
    re.IGNORECASE,
)
_VACUUM_DELAY_HALF_HOUR_RE = re.compile(r"\bчерез\s+пол\s*-?\s*часа\b", re.IGNORECASE)
_VACUUM_DELAY_1_5_HOUR_RE = re.compile(r"\bчерез\s+полтора\s+часа\b", re.IGNORECASE)
_VACUUM_DELAY_HOURS_RE = re.compile(
    r"\bчерез\s+(?:(\d+|один|пару|два|три|четыре|пять|шесть|семь|восемь|девять|десять)\s+)?"
    r"(?:час\w*|ч\.?)"
    r"(?:\s+(?:и\s+)?(\d+|пять|десять|пятнадцать|двадцать|тридцать|сорок|сорок\s+пять)\s*(?:мин\w*|м\.?))?\b",
    re.IGNORECASE,
)
_VACUUM_DELAY_MINS_RE = re.compile(
    r"\bчерез\s+(\d+|пару|пять|десять|пятнадцать|двадцать|тридцать|сорок|сорок\s+пять|пятьдесят)\s*"
    r"(?:мин\w*|м\.?)\b",
    re.IGNORECASE,
)
_VACUUM_TIME_COLON_RE = re.compile(r"(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)")
_VACUUM_TIME_SPOKEN_RE = re.compile(
    r"\b(?:в|на)\s+([01]?\d|2[0-3])(?:\s*(?:час\w*|ч\.?))?(?:\s+([0-5]\d)\s*(?:мин\w*)?)?"
    r"(?:\s+(утр\w*|дн\w*|вечер\w*|ноч\w*))?\b",
    re.IGNORECASE,
)
_VACUUM_RECUR_DAILY_RE = re.compile(r"\b(?:кажд\w*\s+ден\w*|ежедневн\w*)\b", re.IGNORECASE)
_VACUUM_RECUR_WEEKDAYS_RE = re.compile(r"\b(?:по\s+будн\w*|в\s+будн\w*|по\s+рабочим)\b", re.IGNORECASE)
_VACUUM_RECUR_WEEKENDS_RE = re.compile(r"\b(?:по\s+выходн\w*|в\s+выходн\w*)\b", re.IGNORECASE)
_VACUUM_RECUR_CUE_RE = re.compile(
    r"\b(?:кажд\w*|по\s+(?:понедельникам|вторникам|средам|четвергам|пятницам|субботам|воскресеньям|пн|вт|ср|чт|пт|сб|вс))\b",
    re.IGNORECASE,
)
_RU_TIME_NUMS: dict[str, int] = {
    **_RU_NUM_WORDS,
    "восемь": 8,
    "девять": 9,
    "десять": 10,
    "пятнадцать": 15,
    "двадцать": 20,
    "тридцать": 30,
    "сорок": 40,
    "сорок пять": 45,
    "пятьдесят": 50,
}


def _parse_ru_num(raw: str | None, default: int = 1) -> int:
    clean = re.sub(r"\s+", " ", (raw or "").strip().lower())
    if not clean:
        return default
    if clean.isdigit():
        return int(clean)
    return _RU_TIME_NUMS.get(clean, default)


def _extract_vacuum_delay_minutes(text: str) -> int | None:
    if _VACUUM_DELAY_1_5_HOUR_RE.search(text):
        return 90
    if _VACUUM_DELAY_HALF_HOUR_RE.search(text):
        return 30
    m = _VACUUM_DELAY_HOURS_RE.search(text)
    if m:
        hours = _parse_ru_num(m.group(1), 1)
        mins = _parse_ru_num(m.group(2), 0) if m.group(2) else 0
        total = hours * 60 + mins
        if 1 <= total <= 1440:
            return total
    m = _VACUUM_DELAY_MINS_RE.search(text)
    if m:
        mins = _parse_ru_num(m.group(1), 0)
        if 1 <= mins <= 1440:
            return mins
    return None


def _extract_vacuum_time_hhmm(text: str) -> str | None:
    m = _VACUUM_TIME_COLON_RE.search(text)
    if m:
        return f"{int(m.group(1)):02d}:{int(m.group(2)):02d}"
    if re.search(r"\bв\s+полдень\b", text, re.IGNORECASE):
        return "12:00"
    m = _VACUUM_TIME_SPOKEN_RE.search(text)
    if m:
        hour = int(m.group(1))
        minute = int(m.group(2)) if m.group(2) else 0
        period = (m.group(3) or "").lower()
        if period.startswith("вечер") and 1 <= hour <= 11:
            hour += 12
        elif period.startswith("дн") and 1 <= hour <= 6:
            hour += 12
        elif period.startswith("ноч") and hour == 12:
            hour = 0
        if 0 <= hour <= 23 and 0 <= minute <= 59:
            return f"{hour:02d}:{minute:02d}"
    return None


def parse_vacuum_schedule_request(
    raw_text: str, *, today: date | None = None
) -> dict[str, Any] | None:
    """Deterministically parse Russian text/voice requests for robot vacuum timers & schedules."""
    text = (raw_text or "").strip()
    if not text or not _VACUUM_WORD_RE.search(text):
        return None
    if _VACUUM_SHOPPING_GUARD_RE.search(text):
        return None

    has_sched_word = bool(_VACUUM_SCHED_WORD_RE.search(text))

    # 1) Cancel / disable vacuum timers
    if _VACUUM_CANCEL_RE.search(text) and (has_sched_word or re.search(r"\bзапуск\w*|\bуборк\w*", text, re.IGNORECASE)):
        return {"type": "vacuum_schedule", "op": "cancel_all"}

    # 2) Relative delay ("через 30 минут", "через полчаса", "через час")
    delay = _extract_vacuum_delay_minutes(text)
    if delay is not None:
        label = f"Через {delay} мин" if delay < 60 else (f"Через {delay // 60} ч" if delay % 60 == 0 else f"Через {delay // 60} ч {delay % 60} мин")
        return {
            "type": "vacuum_schedule",
            "op": "create",
            "kind": "once",
            "delay_minutes": delay,
            "label": label,
        }

    # 3) Specific clock time (recurring or one-shot)
    time_str = _extract_vacuum_time_hhmm(text)
    if time_str is not None:
        if _VACUUM_RECUR_DAILY_RE.search(text):
            return {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "recurring",
                "time": time_str,
                "days": [1, 2, 3, 4, 5, 6, 7],
                "label": "",
            }
        if _VACUUM_RECUR_WEEKDAYS_RE.search(text):
            return {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "recurring",
                "time": time_str,
                "days": [1, 2, 3, 4, 5],
                "label": "",
            }
        if _VACUUM_RECUR_WEEKENDS_RE.search(text):
            return {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "recurring",
                "time": time_str,
                "days": [6, 7],
                "label": "",
            }
        matched_days = sorted(
            {wd + 1 for pat, wd in _WEEKDAY_PATTERNS if pat.search(text)}
        )
        if len(matched_days) >= 2 or (len(matched_days) == 1 and _VACUUM_RECUR_CUE_RE.search(text)):
            return {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "recurring",
                "time": time_str,
                "days": matched_days,
                "label": "",
            }
        run_date = extract_due_date(text, today=today)
        return {
            "type": "vacuum_schedule",
            "op": "create",
            "kind": "once",
            "time": time_str,
            "run_date": run_date,
            "label": "",
        }

    # 4) Show schedules list
    if has_sched_word or _VACUUM_LIST_RE.search(text):
        return {"type": "vacuum_schedule", "op": "list"}

    return None


def parse_task_entries(
    raw_text: str, *, today: date | None = None
) -> list[dict[str, str | None]]:
    """Parse text posted in Tasks verbatim without LLM rewriting, extracting due_date per item."""
    lines = [line.strip() for line in (raw_text or "").splitlines() if line.strip()]
    if not lines:
        return []

    bullet_items: list[str] = []
    if len(lines) >= 2:
        for line in lines:
            m = _BULLET_LINE_RE.match(line)
            if not m:
                bullet_items = []
                break
            bullet_items.append(m.group(1).strip())

    raw_items = bullet_items if bullet_items else [" — ".join(lines)]
    result: list[dict[str, str | None]] = []
    for item in raw_items:
        compact = re.sub(r"\s+", " ", item).strip()
        if not compact:
            continue
        title = (compact[0].upper() + compact[1:])[:300]
        result.append({"title": title, "due_date": extract_due_date(compact, today=today)})
    return result


def _normalize_task_dates(
    actions: list[dict[str, Any]], raw_text: str, *, today: date | None = None
) -> list[dict[str, Any]]:
    has_cue = has_explicit_date_cue(raw_text)
    sanitized: list[dict[str, Any]] = []
    for action in actions:
        if action.get("type") == "add_task":
            tasks: list[dict[str, str | None]] = []
            for entry in action.get("tasks") or []:
                item = (
                    dict(entry)
                    if isinstance(entry, dict)
                    else {"title": str(entry), "due_date": None}
                )
                if not has_cue:
                    item["due_date"] = None
                elif not item.get("due_date"):
                    item["due_date"] = extract_due_date(
                        str(item.get("title") or ""), today=today
                    ) or extract_due_date(raw_text, today=today)
                tasks.append(item)
            sanitized.append({**action, "tasks": tasks})
        else:
            sanitized.append(action)
    return sanitized


def is_whisper_hallucination(raw_text: str) -> bool:
    text = (raw_text or "").strip()
    if not text:
        return True
    if not _WORD_TOKEN_RE.search(text):
        return True
    if len(text) <= 140 and _WHISPER_HALLUCINATION_RE.search(text):
        return True
    return False


def is_chitchat_ack(raw_text: str) -> bool:
    tokens = _WORD_TOKEN_RE.findall((raw_text or "").lower().replace("ё", "е"))
    if not tokens:
        return True
    if len(tokens) > 3:
        return False
    normalized = " ".join(tokens)
    return bool(_CHITCHAT_ACK_RE.match(normalized))


def _grounding_tokens(text: str) -> list[str]:
    norm = (text or "").lower().replace("ё", "е").replace("й", "и")
    return [
        t
        for t in _WORD_TOKEN_RE.findall(norm)
        if len(t) >= 2 and not t.isdigit() and t not in _GROUNDING_STOPWORDS
    ]


def _is_item_grounded_in_text(title: str, raw_text: str) -> bool:
    raw_tokens = _grounding_tokens(raw_text)
    title_tokens = _grounding_tokens(title)
    if not raw_tokens or not title_tokens:
        return False
    for t in title_tokens:
        stem_len = len(t) if len(t) <= 3 else (3 if len(t) == 4 else 4)
        stem = t[:stem_len]
        for r in raw_tokens:
            if len(t) <= 3:
                if r == t or (len(r) >= 3 and r.startswith(t)):
                    return True
            else:
                if r.startswith(stem) or (len(r) >= 3 and t.startswith(r[: min(len(r), 4)])):
                    return True
    return False


def _filter_grounded_shopping(
    actions: list[dict[str, Any]], raw_text: str
) -> list[dict[str, Any]]:
    filtered: list[dict[str, Any]] = []
    for action in actions:
        if action.get("type") != "add_shopping":
            filtered.append(action)
            continue
        kept: list[dict[str, str]] = []
        dropped: list[str] = []
        for item in action.get("items") or []:
            title = str(item.get("title") or "").strip()
            if title and _is_item_grounded_in_text(title, raw_text):
                kept.append(item)
            elif title:
                dropped.append(title)
        if dropped:
            LOG.warning(
                "Dropped ungrounded LLM shopping items %s for raw text %r",
                dropped,
                raw_text[:80],
            )
        if kept:
            filtered.append({**action, "items": kept})
    return filtered


def enforce_topic_actions(
    actions: list[dict[str, Any]],
    topic_hint: str,
    raw_text: str,
) -> list[dict[str, Any]]:
    """Deterministically pin dedicated topics so the LLM can never misroute them.

    - shopping -> ONLY add_shopping
    - tasks    -> ONLY add_task (or set_trash if 'мусор' is explicitly mentioned)
    - ideas    -> ONLY save_note
    - general  -> model decides freely
    """
    hint = (topic_hint or "general").strip().lower()
    clean_text = (raw_text or "").strip()
    if is_chitchat_ack(clean_text) and hint in {"shopping", "general"}:
        return []
    actions = _filter_grounded_shopping(actions, clean_text)
    actions = _normalize_task_dates(actions, clean_text)

    if hint == "shopping":
        return [a for a in actions if a.get("type") == "add_shopping"]

    if hint == "tasks":
        if _TRASH_WORD_RE.search(clean_text):
            trash_actions = [a for a in actions if a.get("type") == "set_trash"]
            if trash_actions:
                return trash_actions
            return []
        task_actions = [a for a in actions if a.get("type") == "add_task"]
        if task_actions:
            return task_actions
        parsed = parse_task_entries(clean_text)
        if parsed:
            return [{"type": "add_task", "tasks": parsed}]
        return []

    if hint == "ideas":
        note_actions = [a for a in actions if a.get("type") == "save_note"]
        if note_actions:
            return note_actions
        return []

    return actions


class AiRouter:
    """OpenAI-compatible STT (Whisper) + LLM intent/tool router with optional fallback."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._client = httpx.AsyncClient(timeout=float(settings.llm_timeout_sec))

    @property
    def llm_enabled(self) -> bool:
        return bool(self._settings.llm_base_url)

    @property
    def stt_enabled(self) -> bool:
        return bool(self._settings.stt_base_url)

    async def close(self) -> None:
        await self._client.aclose()

    async def transcribe_voice(self, audio_bytes: bytes, filename: str = "voice.ogg") -> str | None:
        if not self._settings.stt_base_url:
            return None
        url = f"{self._settings.stt_base_url}/audio/transcriptions"
        headers: dict[str, str] = {}
        if self._settings.stt_api_key:
            headers["Authorization"] = f"Bearer {self._settings.stt_api_key}"
        ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else "ogg"
        mime = (
            "audio/mp4"
            if ext in {"m4a", "mp4"}
            else "audio/webm"
            if ext == "webm"
            else "audio/wav"
            if ext == "wav"
            else "audio/ogg"
        )
        files = {"file": (filename, audio_bytes, mime)}
        data = {"model": self._settings.stt_model, "language": "ru", "vad_filter": "true"}
        try:
            res = await self._client.post(url, headers=headers, files=files, data=data)
            res.raise_for_status()
            body = res.json()
            text = str(body.get("text") or "").strip()
            if not text or is_whisper_hallucination(text):
                if text:
                    LOG.info("Filtered Whisper silence hallucination: %r", text[:100])
                return None
            return text
        except Exception as exc:
            LOG.warning("STT transcription failed (%s): %s", url, exc)
            return None

    async def route_text(self, text: str, topic_hint: str = "general") -> list[dict[str, Any]] | None:
        hint = (topic_hint or "general").strip().lower()
        if hint == "general":
            vac_action = parse_vacuum_schedule_request(text)
            if vac_action is not None:
                return [vac_action]

        endpoints: list[tuple[str, str]] = []
        if self._settings.llm_base_url:
            endpoints.append((self._settings.llm_base_url, self._settings.llm_model))
        if self._settings.llm_fallback_base_url:
            endpoints.append(
                (self._settings.llm_fallback_base_url, self._settings.llm_fallback_model)
            )
        if not endpoints:
            return None

        if has_explicit_date_cue(text):
            now_msk = datetime.now(MOSCOW)
            today_str = now_msk.strftime("%Y-%m-%d")
            weekday_ru = _WEEKDAYS_RU[now_msk.weekday()]
            user_prompt = f"Сегодня: {today_str} ({weekday_ru})\nТопик: {topic_hint}\nСообщение: {text}"
        else:
            user_prompt = f"Топик: {topic_hint}\nСообщение: {text}"
        for base_url, model in endpoints:
            parsed = await self._call_chat_completion(base_url, model, user_prompt)
            if parsed is not None:
                validated = validate_actions(parsed)
                return enforce_topic_actions(validated, topic_hint, text)
        return None

    async def _call_chat_completion(
        self, base_url: str, model: str, user_prompt: str
    ) -> dict[str, Any] | None:
        url = f"{base_url}/chat/completions"
        headers = {"Content-Type": "application/json"}
        if self._settings.llm_api_key:
            headers["Authorization"] = f"Bearer {self._settings.llm_api_key}"
        payload = {
            "model": model,
            "temperature": 0.1,
            "max_tokens": 256,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": user_prompt},
            ],
        }
        try:
            res = await self._client.post(url, headers=headers, json=payload)
            res.raise_for_status()
            body = res.json()
            content = body["choices"][0]["message"]["content"]
            return _extract_json_object(content)
        except Exception as exc:
            LOG.warning("LLM request failed (%s model=%s): %s", url, model, exc)
            return None
