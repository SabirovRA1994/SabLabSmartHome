from __future__ import annotations

from typing import Any

import httpx


class CommandApiClient:
    """Scoped HTTP client for SabLab Command API companion endpoints only."""

    def __init__(self, base_url: str, token: str, timeout: float = 10.0) -> None:
        self._base_url = base_url.rstrip("/")
        self._headers = {"Content-Type": "application/json"}
        if token:
            self._headers["X-Companion-Token"] = token
        self._client = httpx.AsyncClient(
            base_url=self._base_url,
            headers=self._headers,
            timeout=timeout,
        )

    async def close(self) -> None:
        await self._client.aclose()

    async def get_active_shopping(self, category: str = "groceries") -> dict[str, Any]:
        res = await self._client.get("/api/v1/shopping/active", params={"category": category})
        res.raise_for_status()
        return res.json()

    async def get_shopping_overview(self) -> dict[str, Any]:
        res = await self._client.get("/api/v1/shopping/overview")
        res.raise_for_status()
        return res.json()

    async def add_shopping_items(
        self,
        items: list[dict[str, str]],
        added_by: str,
        added_by_user_id: int | None = None,
        telegram_user_id: int | None = None,
        default_category: str = "groceries",
        source: str = "telegram",
    ) -> dict[str, Any]:
        payload = {
            "category": default_category,
            "addedBy": added_by,
            "addedByUserId": added_by_user_id,
            "telegramUserId": telegram_user_id,
            "source": source,
            "items": [
                {
                    "title": item["title"],
                    "quantity": item.get("quantity", ""),
                    "category": item.get("category") or default_category,
                    "addedBy": added_by,
                    "addedByUserId": added_by_user_id,
                    "telegramUserId": telegram_user_id,
                    "source": source,
                }
                for item in items
            ],
        }
        res = await self._client.post("/api/v1/shopping/items", json=payload)
        res.raise_for_status()
        return res.json()

    async def toggle_shopping_item(self, item_id: int) -> dict[str, Any]:
        res = await self._client.post(f"/api/v1/shopping/items/{item_id}/toggle")
        res.raise_for_status()
        return res.json()

    async def delete_shopping_item(self, item_id: int) -> None:
        res = await self._client.delete(f"/api/v1/shopping/items/{item_id}")
        res.raise_for_status()

    async def close_shopping_list(
        self, carry_over_unbought: bool, next_title: str | None = None, actor: str = ""
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "carryOverUnbought": carry_over_unbought,
            "actor": actor,
        }
        if next_title:
            payload["nextTitle"] = next_title
        res = await self._client.post("/api/v1/shopping/lists/close", json=payload)
        res.raise_for_status()
        return res.json()

    async def list_tasks(self, limit: int = 100) -> list[dict[str, Any]]:
        res = await self._client.get("/api/v1/tasks", params={"limit": limit})
        res.raise_for_status()
        data = res.json()
        return data if isinstance(data, list) else []

    async def create_task(
        self,
        title: str,
        *,
        created_by: str = "",
        created_by_user_id: int | None = None,
        telegram_user_id: int | None = None,
        source: str = "telegram",
        due_date: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "title": title,
            "createdBy": created_by,
            "createdByUserId": created_by_user_id,
            "telegramUserId": telegram_user_id,
            "source": source,
        }
        if due_date:
            payload["dueDate"] = due_date
        res = await self._client.post("/api/v1/tasks", json=payload)
        res.raise_for_status()
        return res.json()

    async def toggle_task(self, task_id: int, done: bool | None = None) -> dict[str, Any]:
        payload: dict[str, Any] | None = {"done": done} if done is not None else None
        res = await self._client.post(f"/api/v1/tasks/{task_id}/toggle", json=payload)
        res.raise_for_status()
        return res.json()

    async def get_trash_status(self) -> dict[str, Any]:
        res = await self._client.get("/api/v1/trash")
        res.raise_for_status()
        return res.json()

    async def set_trash_needed(
        self,
        needed: bool,
        note: str = "",
        actor: str = "",
        actor_user_id: int | None = None,
        telegram_user_id: int | None = None,
        source: str = "telegram",
    ) -> dict[str, Any]:
        payload = {
            "needed": needed,
            "note": note,
            "actor": actor,
            "actorUserId": actor_user_id,
            "telegramUserId": telegram_user_id,
            "source": source,
        }
        res = await self._client.post("/api/v1/trash", json=payload)
        res.raise_for_status()
        return res.json()

    async def create_note(
        self,
        *,
        title: str,
        raw_text: str,
        markdown_body: str,
        tags: list[str],
        source_type: str,
        author: str,
        author_user_id: int | None = None,
        telegram_user_id: int | None = None,
        telegram_message_id: int | None = None,
        transcript: str = "",
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "title": title,
            "rawText": raw_text,
            "transcript": transcript,
            "markdownBody": markdown_body,
            "tags": ", ".join(tags),
            "sourceType": source_type,
            "status": "inbox",
            "author": author,
            "authorUserId": author_user_id,
            "telegramUserId": telegram_user_id,
            "telegramMessageId": telegram_message_id,
        }
        res = await self._client.post("/api/v1/notes", json=payload)
        res.raise_for_status()
        return res.json()

    async def get_note_markdown(self, note_id: int) -> str:
        res = await self._client.get(f"/api/v1/notes/{note_id}/markdown")
        res.raise_for_status()
        return res.text

    async def delete_note(self, note_id: int) -> None:
        res = await self._client.delete(f"/api/v1/notes/{note_id}")
        res.raise_for_status()

    async def set_whitelisted_relay(self, relay_id: str, on: bool) -> dict[str, Any]:
        action = "on" if on else "off"
        res = await self._client.post(f"/api/v1/relays/{relay_id}/{action}")
        res.raise_for_status()
        return res.json()

    async def set_whitelisted_sensor(self, sensor_id: str, value: str) -> dict[str, Any]:
        res = await self._client.post(f"/api/v1/sensors/{sensor_id}", json={"value": value})
        res.raise_for_status()
        return res.json()

    async def get_whitelisted_sensor(self, sensor_id: str) -> str:
        try:
            res = await self._client.get(f"/api/v1/sensors/{sensor_id}")
            if res.status_code != 200:
                return ""
            return str(res.json().get("value") or "").strip().lower()
        except Exception:
            return ""

    async def list_vacuum_schedules(self) -> list[dict[str, Any]]:
        res = await self._client.get("/api/v1/vacuum/schedules")
        res.raise_for_status()
        data = res.json()
        return data if isinstance(data, list) else []

    async def create_vacuum_schedule(
        self,
        *,
        kind: str = "recurring",
        time_of_day: str | None = None,
        days: list[int] | None = None,
        run_date: str | None = None,
        delay_minutes: int | None = None,
        label: str = "",
        created_by: str = "",
        created_by_user_id: int | None = None,
        telegram_user_id: int | None = None,
        source: str = "telegram",
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "kind": kind,
            "label": label,
            "createdBy": created_by,
            "createdByUserId": created_by_user_id,
            "telegramUserId": telegram_user_id,
            "source": source,
        }
        if delay_minutes is not None:
            payload["delayMinutes"] = int(delay_minutes)
        else:
            if time_of_day:
                payload["timeOfDay"] = time_of_day
            if days is not None:
                payload["days"] = list(days)
            if run_date:
                payload["runDate"] = run_date
        res = await self._client.post("/api/v1/vacuum/schedules", json=payload)
        res.raise_for_status()
        return res.json()

    async def toggle_vacuum_schedule(
        self, schedule_id: int, enabled: bool | None = None
    ) -> dict[str, Any]:
        payload: dict[str, Any] | None = {"enabled": enabled} if enabled is not None else None
        res = await self._client.post(f"/api/v1/vacuum/schedules/{schedule_id}/toggle", json=payload)
        res.raise_for_status()
        return res.json()

    async def delete_vacuum_schedule(self, schedule_id: int) -> None:
        res = await self._client.delete(f"/api/v1/vacuum/schedules/{schedule_id}")
        res.raise_for_status()
