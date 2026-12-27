from __future__ import annotations

import asyncio
import json
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from aiogram.exceptions import TelegramBadRequest

from app.ai_router import (
    _extract_json_object,
    enforce_topic_actions,
    extract_due_date,
    has_explicit_date_cue,
    is_chitchat_ack,
    is_whisper_hallucination,
    parse_task_entries,
    parse_vacuum_schedule_request,
    validate_actions,
)
from app.config import Settings
from app.executor import ALL_LIGHT_IDS, execute_actions
from app.handlers import _topic_hint, format_notification_html, send_notification
from app.mqtt_watcher import MqttTrashWatcher, _parse_notification_payload
from app.notes_processor import MOSCOW, export_note_to_file, extract_tags, format_note_markdown, slugify
from app.parser import ParsedItem, parse_shopping_message
from app.pinned_boards import (
    PinnedBoardsManager,
    build_shopping_board_keyboard,
    build_tasks_board_keyboard,
    render_shopping_board,
    render_tasks_board,
    shopping_fingerprint,
    tasks_fingerprint,
)


class ShoppingParserTests(unittest.TestCase):
    def test_multiline_with_bullets_and_quantities(self) -> None:
        raw = """
        - молоко 2л
        * хлеб
        1. яйца 2 дес
        2) творог 500 г
        """
        items = parse_shopping_message(raw)
        self.assertEqual(
            items,
            [
                ParsedItem("Молоко", "2л"),
                ParsedItem("Хлеб", ""),
                ParsedItem("Яйца", "2 дес"),
                ParsedItem("Творог", "500 г"),
            ],
        )

    def test_single_line_commas_preserve_decimal(self) -> None:
        items = parse_shopping_message("яблоки 1,5 кг, бананы, кофе x2")
        self.assertEqual(
            items,
            [
                ParsedItem("Яблоки", "1,5 кг"),
                ParsedItem("Бананы", ""),
                ParsedItem("Кофе", "x2"),
            ],
        )

    def test_deduplicates_case_insensitively(self) -> None:
        items = parse_shopping_message("молоко\nМолоко")
        self.assertEqual(items, [ParsedItem("Молоко", "")])

    def test_empty_input(self) -> None:
        self.assertEqual(parse_shopping_message("   \n  "), [])


class NotesProcessorTests(unittest.TestCase):
    def test_format_and_export_markdown(self) -> None:
        dt = datetime(2026, 11, 26, 10, 15, tzinfo=MOSCOW)
        raw = "Поставить геркон на входную дверь #smarthome #door\nПодключить к Алисе"
        formatted = format_note_markdown(raw, author="Алексей", source_type="text", created_at=dt)

        self.assertEqual(formatted.tags, ["smarthome", "door"])
        self.assertIn("tags: [smarthome, door]", formatted.markdown_body)
        self.assertIn('author: "Алексей"', formatted.markdown_body)
        self.assertTrue(formatted.slug.startswith("postavit-gerkon"))

        with tempfile.TemporaryDirectory() as tmp:
            path = export_note_to_file(Path(tmp), 42, formatted, created_at=dt)
            self.assertTrue(path.exists())
            self.assertEqual(path.parent.name, "inbox")
            self.assertIn("2026-11-26-42-", path.name)
            self.assertEqual(path.read_text(encoding="utf-8"), formatted.markdown_body)

    def test_extract_tags_and_slug(self) -> None:
        self.assertEqual(extract_tags("Идея #UI #smarthome #ui"), ["ui", "smarthome"])
        self.assertEqual(slugify("Умный дом: свет"), "umnyy-dom-svet")


class AiRouterValidationTests(unittest.TestCase):
    def test_validates_shopping_categories_and_breezer_bounds(self) -> None:
        raw = _extract_json_object(
            """```json
            {
              "actions": [
                {
                  "type": "add_shopping",
                  "items": [
                    {"title": "молоко", "quantity": "2 л", "category": "groceries"},
                    {"title": "ботинки", "quantity": "", "category": "одежда"},
                    {"title": "видеорегистратор", "quantity": "", "category": "attention"}
                  ]
                },
                {
                  "type": "control_breezer",
                  "room": "спальня",
                  "on": true,
                  "preset": "turbo",
                  "speed": 99,
                  "temperature": 21
                },
                {
                  "type": "water_valve",
                  "on": false
                }
              ]
            }
            ```"""
        )
        actions = validate_actions(raw)
        self.assertEqual(len(actions), 2)
        self.assertEqual(actions[0]["items"][0]["category"], "groceries")
        self.assertEqual(actions[0]["items"][1]["category"], "clothes")
        self.assertEqual(actions[0]["items"][2]["category"], "attention")
        self.assertEqual(actions[1]["room"], "bedroom")
        self.assertEqual(actions[1]["preset"], "turbo")
        self.assertIsNone(actions[1]["speed"])  # 99 is out of 1..7 bounds -> rejected
        self.assertEqual(actions[1]["temperature"], 21)

    def test_promotes_non_supermarket_items_from_groceries_to_attention(self) -> None:
        actions = validate_actions(
            {
                "actions": [
                    {
                        "type": "add_shopping",
                        "items": [
                            {"title": "Люстра в ванную", "quantity": "", "category": "groceries"},
                            {"title": "Солонка/перечница", "quantity": "", "category": "groceries"},
                            {"title": "Сковорода 26 см", "quantity": "", "category": "groceries"},
                            {"title": "Соль", "quantity": "", "category": "groceries"},
                            {"title": "Черный чай", "quantity": "", "category": "groceries"},
                            {"title": "Губки для посуды", "quantity": "", "category": "groceries"},
                            {"title": "Средство для зеркал", "quantity": "", "category": "groceries"},
                        ],
                    }
                ]
            }
        )
        cats = {item["title"]: item["category"] for item in actions[0]["items"]}
        self.assertEqual(cats["Люстра в ванную"], "attention")
        self.assertEqual(cats["Солонка/перечница"], "attention")
        self.assertEqual(cats["Сковорода 26 см"], "attention")
        self.assertEqual(cats["Соль"], "groceries")
        self.assertEqual(cats["Черный чай"], "groceries")
        self.assertEqual(cats["Губки для посуды"], "groceries")
        self.assertEqual(cats["Средство для зеркал"], "groceries")

    def test_filters_whisper_hallucinations_chitchat_and_ungrounded_shopping(self) -> None:
        for fake in (
            "",
            "...",
            "Субтитры",
            "Субтитры создавал DimaTorzok",
            "Редактор субтитров А.Семкин",
            "Продолжение следует...",
            "Спасибо за просмотр!",
            "[музыка]",
        ):
            self.assertTrue(is_whisper_hallucination(fake), fake)

        for real in ("Купи молоко", "Выключи свет на кухне", "Поезд 27.12"):
            self.assertFalse(is_whisper_hallucination(real), real)

        for ack in ("ок", "окей", "ага", "спс!", "Спасибо", "поняла", "👍", "+"):
            self.assertTrue(is_chitchat_ack(ack), ack)

        for shop in ("хлеб", "сыр", "чай", "молоко 2л", "люстра в ванную"):
            self.assertFalse(is_chitchat_ack(shop), shop)

        # Hallucinated prompt examples from a 4-char ack MUST be completely dropped
        hallucinated_clothes = [
            {
                "type": "add_shopping",
                "items": [
                    {"title": "Салфетки", "quantity": "1 пачка", "category": "clothes"},
                    {"title": "Губки", "quantity": "1 пачка", "category": "clothes"},
                    {"title": "Туалетная бумага", "quantity": "1 упаковка", "category": "clothes"},
                    {"title": "Бытовая химия", "quantity": "1 упаковка", "category": "clothes"},
                ],
            }
        ]
        self.assertEqual(enforce_topic_actions(hallucinated_clothes, "shopping", "окей"), [])
        self.assertEqual(enforce_topic_actions(hallucinated_clothes, "shopping", "тест"), [])

        # Grounded items survive, while extra hallucinated items in the same list are dropped
        mixed = [
            {
                "type": "add_shopping",
                "items": [
                    {"title": "Молоко", "quantity": "2 л", "category": "groceries"},
                    {"title": "Яйца", "quantity": "", "category": "groceries"},
                    {"title": "Туалетная бумага", "quantity": "", "category": "groceries"},
                ],
            }
        ]
        kept = enforce_topic_actions(mixed, "shopping", "купи молочка 2 л и яиц")
        self.assertEqual(len(kept), 1)
        self.assertEqual([i["title"] for i in kept[0]["items"]], ["Молоко", "Яйца"])

    def test_enforces_strict_topic_pinning(self) -> None:
        misrouted_shopping = [
            {"type": "add_shopping", "items": [{"title": "Вытяжка на кухне", "quantity": "", "category": "attention"}]}
        ]
        # In tasks topic, misrouted shopping MUST become add_task
        pinned_tasks = enforce_topic_actions(
            misrouted_shopping, "tasks", "добавить отключение вытяжки на кухне при выходе"
        )
        self.assertEqual(len(pinned_tasks), 1)
        self.assertEqual(pinned_tasks[0]["type"], "add_task")
        self.assertEqual(
            pinned_tasks[0]["tasks"],
            [{"title": "Добавить отключение вытяжки на кухне при выходе", "due_date": None}],
        )

        # In tasks topic with explicit 'мусор', set_trash is allowed
        trash_act = [{"type": "set_trash", "needed": True, "note": "полное ведро"}]
        self.assertEqual(
            enforce_topic_actions(trash_act, "tasks", "надо вынести мусор"),
            trash_act,
        )

        # In shopping topic, non-shopping actions are dropped (caller falls back to shopping parser)
        self.assertEqual(enforce_topic_actions(trash_act, "shopping", "молоко"), [])

        # In ideas topic, non-note actions are dropped (caller falls back to note saver)
        self.assertEqual(
            enforce_topic_actions(misrouted_shopping, "ideas", "сделать датчик"), []
        )

        # In general topic, model decides freely
        self.assertEqual(
            enforce_topic_actions(misrouted_shopping, "general", "купить вытяжку"),
            misrouted_shopping,
        )

    def test_validates_tasks_with_and_without_due_date(self) -> None:
        actions = validate_actions(
            {
                "actions": [
                    {
                        "type": "add_task",
                        "tasks": [
                            {"title": "поменять фильтры", "due_date": "2026-12-15"},
                            {"title": "найти кейс", "due_date": None},
                            {"title": "плохая дата", "due_date": "завтра"},
                            "простая строка",
                        ],
                    }
                ]
            }
        )
        self.assertEqual(len(actions), 1)
        self.assertEqual(
            actions[0]["tasks"],
            [
                {"title": "Поменять фильтры", "due_date": "2026-12-15"},
                {"title": "Найти кейс", "due_date": None},
                {"title": "Плохая дата", "due_date": None},
                {"title": "Простая строка", "due_date": None},
            ],
        )

    def test_strips_hallucinated_due_date_without_date_cue(self) -> None:
        hallucinated = [
            {"type": "add_task", "tasks": [{"title": "Поточить ножи", "due_date": "2026-12-08"}]}
        ]
        # No date words -> due_date MUST be stripped to None (in both tasks and general)
        for sample in (
            "Поточить ножи",
            "Сделать карту",
            "Снять хомут",
            "Погладить шторы в ванной",
            "Купить сок 1.5 л",
            "Нурофен 5:10",
        ):
            self.assertFalse(has_explicit_date_cue(sample), sample)
            out_tasks = enforce_topic_actions(hallucinated, "tasks", sample)
            self.assertIsNone(out_tasks[0]["tasks"][0]["due_date"], sample)
            out_general = enforce_topic_actions(hallucinated, "general", sample)
            self.assertIsNone(out_general[0]["tasks"][0]["due_date"], sample)

        # Explicit date cues -> due_date from LLM is preserved
        for sample in (
            "Сегодня поточить ножи",
            "Завтра забрать посылку",
            "В пятницу врач 15:15",
            "Посетить корпоратив 25.12",
            "15 мая пройти техосмотр",
            "До 15-го оплатить ЖКХ",
            "Через 3 дня сменить фильтр",
        ):
            self.assertTrue(has_explicit_date_cue(sample), sample)
            out = enforce_topic_actions(hallucinated, "tasks", sample)
            self.assertEqual(out[0]["tasks"][0]["due_date"], "2026-12-08", sample)

    def test_validates_and_executes_lights_and_new_year(self) -> None:
        actions = validate_actions(
            {
                "actions": [
                    {
                        "type": "control_light",
                        "targets": ["кухня", "бра", "water-valve", "floor-bath", "ёлка"],
                        "on": True,
                    },
                    {
                        "type": "control_light",
                        "target": "весь свет",
                        "on": False,
                    },
                    {
                        "type": "control_light",
                        "targets": ["v-out"],
                        "on": False,
                    },
                ]
            }
        )
        self.assertEqual(
            actions,
            [
                {"type": "control_light", "targets": ["kitchen", "bedroom-sconce", "new-year"], "on": True},
                {"type": "control_light", "targets": ["all"], "on": False},
            ],
        )

        class _FakeRelayApi:
            def __init__(self) -> None:
                self.calls: list[tuple[str, bool]] = []

            async def set_whitelisted_relay(self, relay_id: str, on: bool) -> dict:
                self.calls.append((relay_id, on))
                return {"relayId": relay_id, "on": on}

        async def _run() -> None:
            api = _FakeRelayApi()
            res1 = await execute_actions(None, api, [actions[0]])  # type: ignore[arg-type]
            self.assertTrue(res1.has_hardware)
            self.assertEqual(
                api.calls,
                [("kitchen", True), ("bedroom-sconce", True), ("new-year", True)],
            )
            self.assertEqual(
                res1.summary_lines,
                ["💡 Свет (кухня, бра в спальне): вкл", "🎄 Новый год: вкл"],
            )

            api2 = _FakeRelayApi()
            res2 = await execute_actions(None, api2, [actions[1]])  # type: ignore[arg-type]
            self.assertEqual(api2.calls, [(lid, False) for lid in ALL_LIGHT_IDS])
            self.assertEqual(res2.summary_lines, ["💡 Весь свет: выкл"])

        asyncio.run(_run())

    def test_extract_due_date_and_verbatim_task_entries(self) -> None:
        today = date(2026, 12, 12)  # Saturday
        cases = [
            ("Поезд в отпуск 27.12 00:42 ЦЕНТРАЛЬНЫЙ ВОКЗАЛ", "2026-12-27"),
            ("Запись на 19.12 в 10:00\nВстреча в офисе\nВЗЯТЬ ПРОПУСК", "2026-12-19"),
            ("Обратный рейс 05.01", "2027-01-05"),
            ("15 мая техосмотр", "2027-05-15"),
            ("27 декабря корпоратив", "2026-12-27"),
            ("сегодня поточить ножи", "2026-12-12"),
            ("завтра к врачу", "2026-12-13"),
            ("послезавтра забрать посылку", "2026-12-14"),
            ("через 3 дня сменить фильтр", "2026-12-15"),
            ("через неделю ТО", "2026-12-19"),
            ("в пятницу врач 15:15", "2026-12-18"),
            ("до 20-го оплатить ЖКХ", "2026-12-20"),
            ("до 5-го числа передать показания", "2027-01-05"),
            ("Почистить фильтр вытяжки", None),
            ("Стоматолог 18.30", None),
            ("Купить сок 1.5 л", None),
        ]
        for text, expected in cases:
            self.assertEqual(extract_due_date(text, today=today), expected, text)

        # Multiline event stays ONE task verbatim with all details and parsed due_date
        appointment = (
            "Запись на 19.12 в 10:00\n"
            "Встреча в сервисном центре\n\n"
            "На приём потребуется ВЗЯТЬ С СОБОЙ ДОКУМЕНТЫ ! Обязательно!"
        )
        entries = parse_task_entries(appointment, today=today)
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["due_date"], "2026-12-19")
        self.assertIn("ВЗЯТЬ С СОБОЙ ДОКУМЕНТЫ", entries[0]["title"] or "")

        # Bullet list splits into separate tasks with per-line due dates
        bullets = "- 20.12 купить ёлку\n- починить кран"
        split = parse_task_entries(bullets, today=today)
        self.assertEqual(
            split,
            [
                {"title": "20.12 купить ёлку", "due_date": "2026-12-20"},
                {"title": "Починить кран", "due_date": None},
            ],
        )

        # If LLM drops due_date in general topic despite explicit 27.12, enforce_topic_actions backfills it
        llm_missing_due = [
            {"type": "add_task", "tasks": [{"title": "Поезд в отпуск 27.12 00:42", "due_date": None}]}
        ]
        fixed = enforce_topic_actions(
            llm_missing_due,
            "general",
            "Поезд в отпуск 27.12 00:42",
        )
        self.assertIsNotNone(fixed[0]["tasks"][0]["due_date"])
        self.assertTrue(fixed[0]["tasks"][0]["due_date"].endswith("-12-27"))


class TopicWhitelistTests(unittest.TestCase):
    def _settings(self, *, general_id: int | None = None) -> Settings:
        return Settings(
            telegram_bot_token="test",
            telegram_api_base="",
            telegram_proxy_url="",
            telegram_chat_id=-100123456,
            allowed_user_ids=frozenset({100000001}),
            topic_shopping_id=7,
            topic_trash_id=9,
            topic_notes_id=3,
            topic_general_id=general_id,
            command_api_url="http://command-api:8081",
            companion_api_token="secret",
            mqtt_host="127.0.0.1",
            mqtt_port=1883,
            mqtt_client_id="test",
            trash_alert_topic="/devices/SabLabTasks/controls/trash_alert",
            trash_followup_delay_sec=90,
            notes_export_dir="",
            llm_base_url="",
            llm_fallback_base_url="",
            llm_api_key="ollama",
            llm_model="qwen2.5:3b",
            llm_fallback_model="qwen2.5:3b",
            llm_timeout_sec=45,
            stt_base_url="",
            stt_api_key="",
            stt_model="Systran/faster-whisper-small",
        )

    def test_allows_configured_topics_general_and_dm(self) -> None:
        s = self._settings()
        self.assertEqual(_topic_hint(s, 7, is_topic_message=True), "shopping")
        self.assertEqual(_topic_hint(s, 9, is_topic_message=True), "tasks")
        self.assertEqual(_topic_hint(s, 3, is_topic_message=True), "ideas")
        self.assertEqual(_topic_hint(s, None, is_topic_message=None), "general")
        self.assertEqual(_topic_hint(s, 1, is_topic_message=None), "general")
        self.assertEqual(_topic_hint(s, 42, is_topic_message=False), "general")
        self.assertEqual(_topic_hint(s, None, is_private=True), "general")

    def test_ignores_unknown_topics_unless_explicitly_whitelisted(self) -> None:
        s = self._settings()
        self.assertIsNone(_topic_hint(s, 93, is_topic_message=True))
        self.assertIsNone(_topic_hint(s, 94, is_topic_message=None))

        s_with_general = self._settings(general_id=94)
        self.assertEqual(_topic_hint(s_with_general, 94, is_topic_message=True), "general")
        self.assertIsNone(_topic_hint(s_with_general, 93, is_topic_message=True))


class PinnedBoardsTests(unittest.TestCase):
    def _sample_overview(self) -> dict:
        return {
            "groceries": {
                "list": {"id": 1, "title": "Продукты"},
                "items": [
                    {"id": 10, "title": "Молоко <3.2%>", "quantity": "2 л", "bought": False},
                    {"id": 11, "title": "Хлеб", "quantity": "", "bought": True},
                ],
            },
            "clothes": {
                "list": {"id": 2, "title": "Одежда"},
                "items": [
                    {"id": 20, "title": "Ботинки", "quantity": "42", "bought": False},
                ],
            },
            "attention": {
                "list": {"id": 3, "title": "Внимание"},
                "items": [
                    {"id": 30, "title": "Фильтр & соль", "quantity": "", "bought": False},
                ],
            },
        }

    def test_render_shopping_board_and_keyboard(self) -> None:
        dt = datetime(2026, 12, 7, 20, 15, tzinfo=MOSCOW)
        ov = self._sample_overview()
        text = render_shopping_board(ov, updated_at=dt)

        self.assertIn("осталось 3", text)
        self.assertIn("🛒 Продукты и дом", text)
        self.assertIn("👕 Одежда", text)
        self.assertIn("⚠️ Внимание", text)
        self.assertIn("Молоко &lt;3.2%&gt;", text)
        self.assertIn("Фильтр &amp; соль", text)
        self.assertIn("<s>Хлеб</s>", text)
        self.assertIn("Обновлено 20:15", text)

        kb = build_shopping_board_keyboard(ov)
        callbacks = [btn.callback_data for row in kb.inline_keyboard for btn in row]
        self.assertEqual(callbacks, ["pin:shop:refresh", "pin:shop:close_prompt"])

        fp1 = shopping_fingerprint(ov)
        ov["groceries"]["items"][0]["bought"] = True
        fp2 = shopping_fingerprint(ov)
        self.assertNotEqual(fp1, fp2)

    def test_render_tasks_board_and_keyboard(self) -> None:
        dt = datetime(2026, 12, 7, 20, 15, tzinfo=MOSCOW)
        tasks = [
            {"id": 1, "title": "Оплатить ЖКХ", "done": False, "dueDate": "2026-12-10"},
            {"id": 2, "title": "Найти кейс для iPad", "done": False, "dueDate": None},
            {"id": 3, "title": "Почистить пылесос", "done": True, "dueDate": None},
        ]
        trash = {"needed": True, "note": "полный пакет"}
        text = render_tasks_board(tasks, trash, updated_at=dt)

        self.assertIn("активных 2", text)
        self.assertIn("Мусор: надо вынести!", text)
        self.assertIn("полный пакет", text)
        self.assertIn("📅 <b>10.12</b> — Оплатить ЖКХ", text)
        self.assertIn("▫️ Найти кейс для iPad", text)
        self.assertIn("<s>Почистить пылесос</s>", text)

        kb = build_tasks_board_keyboard(tasks, trash)
        callbacks = [btn.callback_data for row in kb.inline_keyboard for btn in row]
        self.assertEqual(callbacks, ["pin:trash:set:0", "pin:tasks:refresh"])

        fp1 = tasks_fingerprint(tasks, trash)
        fp2 = tasks_fingerprint(tasks, {"needed": False, "note": ""})
        self.assertNotEqual(fp1, fp2)

    def test_manager_creates_edits_skips_unchanged_and_recovers_deleted_pin(self) -> None:
        class _SentMsg:
            def __init__(self, msg_id: int) -> None:
                self.message_id = msg_id

        class _FakeBot:
            def __init__(self) -> None:
                self.sent: list[dict] = []
                self.edited: list[dict] = []
                self.pinned: list[dict] = []
                self.next_id = 100
                self.fail_edit_missing = False

            async def send_message(self, **kwargs):
                self.next_id += 1
                self.sent.append({"id": self.next_id, **kwargs})
                return _SentMsg(self.next_id)

            async def pin_chat_message(self, **kwargs):
                self.pinned.append(kwargs)

            async def edit_message_text(self, **kwargs):
                if self.fail_edit_missing:
                    raise TelegramBadRequest(method="editMessageText", message="Bad Request: message to edit not found")
                self.edited.append(kwargs)

        class _FakeApi:
            def __init__(self, overview: dict) -> None:
                self.overview = overview

            async def get_shopping_overview(self) -> dict:
                return self.overview

        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmp:
                settings = Settings(
                    telegram_bot_token="t",
                    telegram_api_base="",
                    telegram_proxy_url="",
                    telegram_chat_id=-100555,
                    allowed_user_ids=frozenset({1}),
                    topic_shopping_id=7,
                    topic_trash_id=9,
                    topic_notes_id=3,
                    topic_general_id=None,
                    command_api_url="http://command-api:8081",
                    companion_api_token="",
                    mqtt_host="127.0.0.1",
                    mqtt_port=1883,
                    mqtt_client_id="t",
                    trash_alert_topic="/t",
                    trash_followup_delay_sec=90,
                    notes_export_dir=tmp,
                    llm_base_url="",
                    llm_fallback_base_url="",
                    llm_api_key="",
                    llm_model="qwen2.5:3b",
                    llm_fallback_model="qwen2.5:3b",
                    llm_timeout_sec=45,
                    stt_base_url="",
                    stt_api_key="",
                    stt_model="",
                )
                ov = self._sample_overview()
                bot = _FakeBot()
                api = _FakeApi(ov)
                mgr = PinnedBoardsManager(bot, settings, api)

                # 1) First sync creates & pins silently
                self.assertTrue(await mgr.sync_shopping())
                self.assertEqual(len(bot.sent), 1)
                self.assertEqual(bot.sent[0]["message_thread_id"], 7)
                self.assertEqual(len(bot.pinned), 1)
                self.assertEqual(bot.pinned[0]["message_id"], 101)
                self.assertTrue(bot.pinned[0]["disable_notification"])

                # Persisted on disk
                saved = json.loads((Path(tmp) / ".pinned_messages.json").read_text(encoding="utf-8"))
                self.assertEqual(saved["shopping"]["message_id"], 101)

                # 2) Unchanged second sync does nothing
                self.assertFalse(await mgr.sync_shopping())
                self.assertEqual(len(bot.sent), 1)
                self.assertEqual(len(bot.edited), 0)

                # 3) Data change edits existing pin in-place
                ov["groceries"]["items"][0]["bought"] = True
                self.assertTrue(await mgr.sync_shopping())
                self.assertEqual(len(bot.sent), 1)
                self.assertEqual(len(bot.edited), 1)
                self.assertEqual(bot.edited[0]["message_id"], 101)

                # 4) Missing pin auto-recreates and re-pins
                bot.fail_edit_missing = True
                ov["clothes"]["items"][0]["bought"] = True
                self.assertTrue(await mgr.sync_shopping())
                self.assertEqual(len(bot.sent), 2)
                self.assertEqual(len(bot.pinned), 2)
                self.assertEqual(bot.pinned[1]["message_id"], 102)

        asyncio.run(_run())


class NotificationsTests(unittest.TestCase):
    def test_format_and_send_security_motion_to_notifications_topic(self) -> None:
        class FakeBot:
            def __init__(self) -> None:
                self.sent: list[dict] = []

            async def send_message(self, **kwargs):
                self.sent.append(kwargs)

        settings = Settings(
            telegram_bot_token="t",
            telegram_api_base="",
            telegram_proxy_url="",
            telegram_chat_id=-100555,
            allowed_user_ids=frozenset({1}),
            topic_shopping_id=7,
            topic_trash_id=9,
            topic_notes_id=3,
            topic_general_id=None,
            command_api_url="http://command-api:8081",
            companion_api_token="tok",
            mqtt_host="127.0.0.1",
            mqtt_port=1883,
            mqtt_client_id="c",
            trash_alert_topic="/devices/SabLabTasks/controls/trash_alert",
            trash_followup_delay_sec=90,
            notes_export_dir="/tmp",
            llm_base_url="",
            llm_fallback_base_url="",
            llm_api_key="",
            llm_model="",
            llm_fallback_model="",
            llm_timeout_sec=30,
            stt_base_url="",
            stt_api_key="",
            stt_model="",
            topic_notifications_id=55,
            notifications_topic="sablab/notifications/alert",
        )
        payload = {"type": "security_motion", "room": "Спальня", "value": 310}
        self.assertIn("Дом в режиме охраны, но есть движение", format_notification_html(payload))
        self.assertIn("Спальня", format_notification_html(payload))
        self.assertIn("ПРОТЕЧКА ВОДЫ", format_notification_html({"type": "leak", "source": "Ванная"}))
        self.assertIn("ТРЕВОГА ГАЗ", format_notification_html({"type": "gas_alarm", "co": 10, "ch": 5}))
        self.assertIn("Входная дверь не закрыта", format_notification_html({"type": "door_left_open", "minutes": 4}))
        self.assertIn("не на связи", format_notification_html({"type": "breezer_offline", "room": "Спальня", "minutes": 5}))
        self.assertIn("снова на связи", format_notification_html({"type": "breezer_online", "room": "Спальня"}))
        self.assertIn("Низкий заряд батарейки (12%)", format_notification_html({"type": "battery_low", "title": "Геркон", "battery": 12}))
        self.assertIn("Регламент", format_notification_html({"type": "maintenance", "message": "Почистить фильтры"}))
        self.assertIn(
            "В увлажнителе заканчивается вода (11%)",
            format_notification_html({"type": "humidifier_water_low", "water": 11}),
        )
        self.assertIn(
            "Увлажнитель не работает, а в спальне очень сухо (38%), пополни пожалуйста.",
            format_notification_html({"type": "humidifier_dry_reminder", "humidity": 38}),
        )

        bot = FakeBot()
        asyncio.run(send_notification(bot, settings, payload))
        self.assertEqual(len(bot.sent), 1)
        self.assertEqual(bot.sent[0]["chat_id"], -100555)
        self.assertEqual(bot.sent[0]["message_thread_id"], 55)
        self.assertNotIn("disable_notification", bot.sent[0])

        # Silent flag & breezer_online send with disable_notification=True
        asyncio.run(
            send_notification(
                bot, settings, {"type": "breezer_offline", "room": "Детская", "minutes": 30, "silent": True}
            )
        )
        asyncio.run(send_notification(bot, settings, {"type": "breezer_online", "room": "Детская"}))
        self.assertTrue(bot.sent[1].get("disable_notification"))
        self.assertIn("уже 30 мин", bot.sent[1]["text"])
        self.assertTrue(bot.sent[2].get("disable_notification"))

    def test_mqtt_watcher_ignores_retained_notifications_and_delivers_live(self) -> None:
        async def _run() -> None:
            received: list[dict] = []
            loop = asyncio.get_running_loop()

            async def on_notif(p: dict) -> None:
                received.append(p)

            async def noop() -> None:
                return None

            watcher = MqttTrashWatcher(
                host="127.0.0.1",
                port=1883,
                topic="/devices/SabLabTasks/controls/trash_alert",
                delay_sec=5,
                loop=loop,
                on_followup=noop,
                notifications_topic="sablab/notifications/alert",
                on_notification=on_notif,
            )

            class FakeMsg:
                def __init__(self, topic: str, payload: bytes, retain: bool) -> None:
                    self.topic = topic
                    self.payload = payload
                    self.retain = retain

            body = json.dumps({"type": "security_motion", "room": "Гостиная", "value": 240}).encode("utf-8")
            watcher._on_message(None, None, FakeMsg("sablab/notifications/alert", body, retain=True))
            watcher._on_message(None, None, FakeMsg("sablab/notifications/alert", body, retain=False))
            await asyncio.sleep(0.05)
            self.assertEqual(len(received), 1)
            self.assertEqual(received[0]["room"], "Гостиная")
            self.assertEqual(_parse_notification_payload("plain text"), {"type": "generic", "message": "plain text"})

        asyncio.run(_run())


class VacuumScheduleTests(unittest.TestCase):
    def test_parse_vacuum_schedule_phrases(self) -> None:
        ref = date(2026, 12, 27)  # Sunday

        # Relative delays
        self.assertEqual(
            parse_vacuum_schedule_request("запусти пылесос через 30 минут", today=ref),
            {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "once",
                "delay_minutes": 30,
                "label": "Через 30 мин",
            },
        )
        self.assertEqual(
            parse_vacuum_schedule_request("включи пылесос через полчаса", today=ref),
            {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "once",
                "delay_minutes": 30,
                "label": "Через 30 мин",
            },
        )
        self.assertEqual(
            parse_vacuum_schedule_request("запусти пылесос через час", today=ref),
            {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "once",
                "delay_minutes": 60,
                "label": "Через 1 ч",
            },
        )

        # One-shot at clock time + relative day
        self.assertEqual(
            parse_vacuum_schedule_request("запусти пылесос завтра в 11:00", today=ref),
            {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "once",
                "time": "11:00",
                "run_date": "2026-12-28",
                "label": "",
            },
        )
        self.assertEqual(
            parse_vacuum_schedule_request("поставь пылесос на 2 часа дня", today=ref),
            {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "once",
                "time": "14:00",
                "run_date": None,
                "label": "",
            },
        )

        # Recurring schedules
        self.assertEqual(
            parse_vacuum_schedule_request("запускай пылесос по будням в 10:30", today=ref),
            {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "recurring",
                "time": "10:30",
                "days": [1, 2, 3, 4, 5],
                "label": "",
            },
        )
        self.assertEqual(
            parse_vacuum_schedule_request("уборка пылесосом пн ср пт в 11:00", today=ref),
            {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "recurring",
                "time": "11:00",
                "days": [1, 3, 5],
                "label": "",
            },
        )
        self.assertEqual(
            parse_vacuum_schedule_request("запускай пылесос каждый день в 12:00", today=ref),
            {
                "type": "vacuum_schedule",
                "op": "create",
                "kind": "recurring",
                "time": "12:00",
                "days": [1, 2, 3, 4, 5, 6, 7],
                "label": "",
            },
        )

        # List & cancel
        self.assertEqual(
            parse_vacuum_schedule_request("покажи расписание пылесоса", today=ref),
            {"type": "vacuum_schedule", "op": "list"},
        )
        self.assertEqual(
            parse_vacuum_schedule_request("отмени таймер пылесоса", today=ref),
            {"type": "vacuum_schedule", "op": "cancel_all"},
        )

        # Must NOT hijack shopping items
        self.assertIsNone(parse_vacuum_schedule_request("купить фильтр для пылесоса", today=ref))

    def test_validate_and_execute_vacuum_schedule(self) -> None:
        validated = validate_actions(
            {
                "actions": [
                    {
                        "type": "vacuum_schedule",
                        "op": "create",
                        "kind": "recurring",
                        "time": "9:15",
                        "days": [5, 1, 3],
                    }
                ]
            }
        )
        self.assertEqual(
            validated,
            [
                {
                    "type": "vacuum_schedule",
                    "op": "create",
                    "kind": "recurring",
                    "time": "09:15",
                    "days": [1, 3, 5],
                    "label": "",
                }
            ],
        )

        class _FakeApi:
            def __init__(self) -> None:
                self.items: list[dict] = []
                self.deleted: list[int] = []
                self.toggled: list[tuple[int, bool | None]] = []

            async def create_vacuum_schedule(self, **kwargs):
                item = {
                    "id": 10,
                    "enabled": True,
                    "kind": kwargs.get("kind", "recurring"),
                    "timeOfDay": kwargs.get("time_of_day") or "11:30",
                    "days": kwargs.get("days") or [],
                    "runDate": kwargs.get("run_date"),
                    "label": kwargs.get("label") or "",
                }
                self.items.append(item)
                return item

            async def list_vacuum_schedules(self):
                return list(self.items)

            async def delete_vacuum_schedule(self, sid: int):
                self.deleted.append(sid)

            async def toggle_vacuum_schedule(self, sid: int, enabled: bool | None = None):
                self.toggled.append((sid, enabled))
                return {"id": sid, "enabled": bool(enabled)}

        async def _run() -> None:
            api = _FakeApi()
            settings = Settings(
                telegram_bot_token="t",
                telegram_api_base="",
                telegram_proxy_url="",
                telegram_chat_id=1,
                allowed_user_ids=frozenset({1}),
                topic_shopping_id=None,
                topic_trash_id=None,
                topic_notes_id=None,
                topic_general_id=None,
                command_api_url="http://command-api:8081",
                companion_api_token="",
                mqtt_host="127.0.0.1",
                mqtt_port=1883,
                mqtt_client_id="t",
                trash_alert_topic="/t",
                trash_followup_delay_sec=90,
                notes_export_dir="",
                llm_base_url="",
                llm_fallback_base_url="",
                llm_api_key="",
                llm_model="",
                llm_fallback_model="",
                llm_timeout_sec=30,
                stt_base_url="",
                stt_api_key="",
                stt_model="",
            )
            res = await execute_actions(settings, api, validated, author="Сабир")
            self.assertEqual(len(res.summary_lines), 1)
            self.assertIn("09:15", res.summary_lines[0])
            self.assertIn("Пн, Ср, Пт", res.summary_lines[0])

            list_res = await execute_actions(
                settings, api, [{"type": "vacuum_schedule", "op": "list"}]
            )
            self.assertIn("09:15", list_res.summary_lines[0])

            cancel_res = await execute_actions(
                settings, api, [{"type": "vacuum_schedule", "op": "cancel_all"}]
            )
            self.assertIn("отключено таймеров — 1", cancel_res.summary_lines[0])
            self.assertEqual(api.toggled, [(10, False)])

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main()
