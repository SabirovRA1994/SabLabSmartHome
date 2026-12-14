from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Awaitable, Callable

import paho.mqtt.client as mqtt

LOG = logging.getLogger(__name__)


def _is_truthy(payload: str) -> bool:
    return payload.strip().lower() in {"1", "true", "on", "open"}


def _parse_notification_payload(raw: str) -> dict[str, Any] | None:
    text = raw.strip()
    if not text:
        return None
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    return {"type": "generic", "message": text}


class MqttTrashWatcher:
    """Listens to Wiren Board MQTT events: trash_alert pulse and security/system notifications."""

    def __init__(
        self,
        host: str,
        port: int,
        topic: str,
        delay_sec: int,
        loop: asyncio.AbstractEventLoop,
        on_followup: Callable[[], Awaitable[None]],
        client_id: str = "sablab-companion-bot",
        notifications_topic: str = "",
        on_notification: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
    ) -> None:
        self._host = host
        self._port = port
        self._topic = topic
        self._notifications_topic = notifications_topic.strip()
        self._delay_sec = delay_sec
        self._loop = loop
        self._on_followup = on_followup
        self._on_notification = on_notification
        self._pending_task: asyncio.Task[None] | None = None
        self._client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=client_id,
            clean_session=True,
        )
        self._client.on_connect = self._on_connect
        self._client.on_message = self._on_message
        self._client.reconnect_delay_set(min_delay=2, max_delay=30)

    def start(self) -> None:
        if not self._host or (not self._topic and not self._notifications_topic):
            LOG.info("MQTT watcher disabled (missing host or topics)")
            return
        try:
            self._client.connect_async(self._host, self._port, keepalive=30)
            self._client.loop_start()
            LOG.info(
                "MQTT watcher started for %s:%s (trash=%s, notifications=%s)",
                self._host,
                self._port,
                self._topic or "-",
                self._notifications_topic or "-",
            )
        except Exception as exc:
            LOG.warning("MQTT watcher failed to start: %s", exc)

    def stop(self) -> None:
        try:
            self._client.loop_stop()
            self._client.disconnect()
        except Exception:
            pass
        if self._pending_task and not self._pending_task.done():
            self._pending_task.cancel()

    def _on_connect(self, client: mqtt.Client, userdata, flags, reason_code, properties=None) -> None:
        topics: list[tuple[str, int]] = []
        if self._topic:
            topics.append((self._topic, 0))
        if self._notifications_topic and self._notifications_topic != self._topic:
            topics.append((self._notifications_topic, 1))
        LOG.info("MQTT connected (code=%s), subscribing to %s", reason_code, [t for t, _ in topics])
        if topics:
            client.subscribe(topics)

    def _on_message(self, client: mqtt.Client, userdata, msg: mqtt.MQTTMessage) -> None:
        payload = msg.payload.decode("utf-8", errors="ignore")
        if self._topic and msg.topic == self._topic and _is_truthy(payload):
            LOG.info("Received trash_alert=1 from MQTT — scheduling follow-up in %ss", self._delay_sec)
            self._loop.call_soon_threadsafe(self._schedule_followup)
            return

        if (
            self._notifications_topic
            and msg.topic == self._notifications_topic
            and self._on_notification is not None
        ):
            if getattr(msg, "retain", False):
                LOG.debug("Ignoring retained notification on %s", msg.topic)
                return
            parsed = _parse_notification_payload(payload)
            if parsed is not None:
                LOG.info("Received notification on %s: type=%s", msg.topic, parsed.get("type"))
                self._loop.call_soon_threadsafe(self._schedule_notification, parsed)

    def _schedule_followup(self) -> None:
        if self._pending_task and not self._pending_task.done():
            LOG.debug("Trash follow-up already scheduled, skipping duplicate")
            return
        self._pending_task = self._loop.create_task(self._run_delayed())

    def _schedule_notification(self, payload: dict[str, Any]) -> None:
        self._loop.create_task(self._run_notification(payload))

    async def _run_delayed(self) -> None:
        try:
            await asyncio.sleep(self._delay_sec)
            await self._on_followup()
        except asyncio.CancelledError:
            return
        except Exception as exc:
            LOG.warning("Trash follow-up failed: %s", exc)

    async def _run_notification(self, payload: dict[str, Any]) -> None:
        if self._on_notification is None:
            return
        try:
            await self._on_notification(payload)
        except asyncio.CancelledError:
            return
        except Exception as exc:
            LOG.warning("Notification delivery failed: %s", exc)
