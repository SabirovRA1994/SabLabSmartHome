from __future__ import annotations

import hmac
import logging
import time
from typing import Any, Callable

from aiohttp import web

from app.ai_router import AiRouter, parse_vacuum_schedule_request
from app.api_client import CommandApiClient
from app.config import Settings
from app.executor import execute_actions

LOG = logging.getLogger(__name__)


def _check_token(settings: Settings, provided: str | None) -> bool:
    expected = settings.companion_api_token
    if not expected:
        return True
    if not provided:
        return False
    return hmac.compare_digest(expected.encode("utf-8"), provided.strip().encode("utf-8"))


async def start_voice_server(
    settings: Settings,
    api: CommandApiClient,
    ai: AiRouter,
    host: str = "0.0.0.0",
    port: int = 8090,
    on_actions: Callable[[list[dict[str, Any]]], None] | None = None,
) -> web.AppRunner:
    app = web.Application(client_max_size=15 * 1024 * 1024)

    async def handle_health(_request: web.Request) -> web.Response:
        return web.json_response(
            {"status": "ok", "stt": ai.stt_enabled, "llm": ai.llm_enabled}
        )

    async def handle_voice(request: web.Request) -> web.Response:
        if not _check_token(settings, request.headers.get("X-Companion-Token")):
            return web.json_response({"error": "unauthorized"}, status=401)
        if not ai.stt_enabled:
            return web.json_response(
                {"error": "Распознавание речи (Whisper) не подключено"}, status=503
            )

        audio_bytes = await request.read()
        if not audio_bytes:
            return web.json_response({"error": "Пустая аудиозапись"}, status=400)

        filename = request.headers.get("X-Audio-Filename", "voice.webm").strip() or "voice.webm"
        topic_hint = request.headers.get("X-Topic-Hint", "general").strip() or "general"
        raw_uid = request.headers.get("X-Actor-User-Id", "").strip()
        actor_user_id = int(raw_uid) if raw_uid.isdigit() else None
        actor_name = request.headers.get("X-Actor-Name", "").strip()

        t_start = time.perf_counter()
        transcript = await ai.transcribe_voice(audio_bytes, filename=filename)
        t_stt = time.perf_counter()
        stt_ms = int((t_stt - t_start) * 1000)
        if not transcript:
            return web.json_response(
                {"error": "Не удалось распознать речь — попробуйте говорить чуть чётче"},
                status=422,
            )

        if ai.llm_enabled:
            actions = await ai.route_text(transcript, topic_hint=topic_hint)
        elif (topic_hint or "general").strip().lower() == "general":
            vac_action = parse_vacuum_schedule_request(transcript)
            actions = [vac_action] if vac_action else None
        else:
            actions = None
        t_llm = time.perf_counter()
        llm_ms = int((t_llm - t_stt) * 1000)
        if not actions:
            return web.json_response(
                {
                    "transcript": transcript,
                    "actions": [],
                    "summary": [],
                    "message": "Команда не распознана",
                    "timings": {
                        "sttMs": stt_ms,
                        "llmMs": llm_ms,
                        "execMs": 0,
                        "totalMs": int((t_llm - t_start) * 1000),
                    },
                }
            )

        result = await execute_actions(
            settings,
            api,
            actions,
            author=actor_name,
            user_id=actor_user_id,
            transcript=transcript,
            is_voice=True,
            source="panel",
        )
        if on_actions is not None:
            on_actions(actions)
        t_end = time.perf_counter()
        return web.json_response(
            {
                "transcript": transcript,
                "actions": actions,
                "summary": result.summary_lines,
                "hasHardware": result.has_hardware,
                "timings": {
                    "sttMs": stt_ms,
                    "llmMs": llm_ms,
                    "execMs": int((t_end - t_llm) * 1000),
                    "totalMs": int((t_end - t_start) * 1000),
                },
            }
        )

    app.router.add_get("/internal/health", handle_health)
    app.router.add_post("/internal/voice", handle_voice)

    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, host, port)
    await site.start()
    LOG.info("Internal voice HTTP server listening on %s:%s", host, port)
    return runner
