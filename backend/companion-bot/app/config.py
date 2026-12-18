from __future__ import annotations

import os
from dataclasses import dataclass


def _int_or_none(value: str | None) -> int | None:
    if not value or not value.strip():
        return None
    try:
        return int(value.strip())
    except ValueError:
        return None


def _int_set(value: str | None) -> frozenset[int]:
    if not value or not value.strip():
        return frozenset()
    result: set[int] = set()
    for part in value.split(","):
        parsed = _int_or_none(part)
        if parsed is not None:
            result.add(parsed)
    return frozenset(result)


@dataclass(frozen=True)
class Settings:
    telegram_bot_token: str
    telegram_api_base: str
    telegram_proxy_url: str
    telegram_chat_id: int | None
    allowed_user_ids: frozenset[int]
    topic_shopping_id: int | None
    topic_trash_id: int | None
    topic_notes_id: int | None
    topic_general_id: int | None
    command_api_url: str
    companion_api_token: str
    mqtt_host: str
    mqtt_port: int
    mqtt_client_id: str
    trash_alert_topic: str
    trash_followup_delay_sec: int
    notes_export_dir: str
    llm_base_url: str
    llm_fallback_base_url: str
    llm_api_key: str
    llm_model: str
    llm_fallback_model: str
    llm_timeout_sec: int
    stt_base_url: str
    stt_api_key: str
    stt_model: str
    topic_notifications_id: int | None = None
    notifications_topic: str = "sablab/notifications/alert"
    topic_work_id: int | None = None

    @classmethod
    def from_env(cls) -> "Settings":
        llm_model = os.getenv("LLM_MODEL", "qwen2.5:3b").strip() or "qwen2.5:3b"
        return cls(
            telegram_bot_token=os.getenv("TELEGRAM_BOT_TOKEN", "").strip(),
            telegram_api_base=os.getenv("TELEGRAM_API_BASE", "").strip().rstrip("/"),
            telegram_proxy_url=os.getenv("TELEGRAM_PROXY_URL", "").strip(),
            telegram_chat_id=_int_or_none(os.getenv("TELEGRAM_CHAT_ID")),
            allowed_user_ids=_int_set(os.getenv("TELEGRAM_ALLOWED_USER_IDS")),
            topic_shopping_id=_int_or_none(os.getenv("TELEGRAM_TOPIC_SHOPPING_ID")),
            topic_trash_id=_int_or_none(os.getenv("TELEGRAM_TOPIC_TRASH_ID")),
            topic_notes_id=_int_or_none(os.getenv("TELEGRAM_TOPIC_NOTES_ID")),
            topic_general_id=_int_or_none(os.getenv("TELEGRAM_TOPIC_GENERAL_ID")),
            command_api_url=os.getenv("COMMAND_API_URL", "http://command-api:8081").rstrip("/"),
            companion_api_token=os.getenv("COMPANION_API_TOKEN", "").strip(),
            mqtt_host=os.getenv("MQTT_HOST", "192.168.1.10").strip(),
            mqtt_port=_int_or_none(os.getenv("MQTT_PORT")) or 1883,
            mqtt_client_id=os.getenv("MQTT_CLIENT_ID", "sablab-companion-bot").strip()
            or "sablab-companion-bot",
            trash_alert_topic=os.getenv(
                "TRASH_ALERT_TOPIC", "/devices/SabLabTasks/controls/trash_alert"
            ).strip(),
            trash_followup_delay_sec=max(
                5, _int_or_none(os.getenv("TRASH_FOLLOWUP_DELAY_SEC")) or 90
            ),
            notes_export_dir=os.getenv("NOTES_EXPORT_DIR", "/data/notes").strip(),
            llm_base_url=os.getenv("LLM_BASE_URL", "").strip().rstrip("/"),
            llm_fallback_base_url=os.getenv("LLM_FALLBACK_BASE_URL", "").strip().rstrip("/"),
            llm_api_key=os.getenv("LLM_API_KEY", "ollama").strip() or "ollama",
            llm_model=llm_model,
            llm_fallback_model=os.getenv("LLM_FALLBACK_MODEL", "").strip() or llm_model,
            llm_timeout_sec=max(5, _int_or_none(os.getenv("LLM_TIMEOUT_SEC")) or 45),
            stt_base_url=os.getenv("STT_BASE_URL", "").strip().rstrip("/"),
            stt_api_key=os.getenv("STT_API_KEY", "").strip(),
            stt_model=os.getenv("STT_MODEL", "Systran/faster-whisper-small").strip()
            or "Systran/faster-whisper-small",
            topic_notifications_id=_int_or_none(os.getenv("TELEGRAM_TOPIC_NOTIFICATIONS_ID")),
            notifications_topic=os.getenv(
                "NOTIFICATIONS_MQTT_TOPIC", "sablab/notifications/alert"
            ).strip()
            or "sablab/notifications/alert",
            topic_work_id=_int_or_none(os.getenv("TELEGRAM_TOPIC_WORK_ID")),
        )
