from __future__ import annotations

import asyncio
import logging
import signal

from aiogram import Bot, Dispatcher
from aiogram.client.session.aiohttp import AiohttpSession
from aiogram.client.telegram import TelegramAPIServer
from aiogram.types import BotCommand

from app.ai_router import AiRouter
from app.api_client import CommandApiClient
from app.config import Settings
from app.features.crossing.config import CrossingConfig
from app.features.crossing.handlers import build_crossing_router
from app.features.crossing.schedule_provider import (
    CachedScheduleService,
    SqliteScheduleCache,
    YandexRaspProvider,
)
from app.handlers import (
    _is_authorized,
    build_router,
    send_notification,
    send_trash_followup,
    sync_boards_for_actions,
)
from app.mqtt_watcher import MqttTrashWatcher
from app.pinned_boards import PinnedBoardsManager
from app.voice_server import start_voice_server

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
LOG = logging.getLogger("companion-bot")


async def _standby_forever() -> None:
    LOG.info(
        "TELEGRAM_BOT_TOKEN is empty — companion-bot is in standby mode. "
        "Add TELEGRAM_BOT_TOKEN to .env and restart this container to activate."
    )
    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass
    await stop_event.wait()


async def main() -> None:
    settings = Settings.from_env()
    api = CommandApiClient(settings.command_api_url, settings.companion_api_token)
    ai = AiRouter(settings)
    if ai.llm_enabled:
        LOG.info("LLM router enabled (%s, model=%s)", settings.llm_base_url, settings.llm_model)
    if ai.stt_enabled:
        LOG.info("Voice STT enabled (%s, model=%s)", settings.stt_base_url, settings.stt_model)

    boards_holder: list[PinnedBoardsManager] = []
    voice_runner = await start_voice_server(
        settings,
        api,
        ai,
        on_actions=lambda actions: sync_boards_for_actions(
            boards_holder[0] if boards_holder else None, actions
        ),
    )

    if not settings.telegram_bot_token:
        try:
            await _standby_forever()
        finally:
            await voice_runner.cleanup()
            await ai.close()
            await api.close()
        return

    session_kwargs: dict[str, object] = {}
    if settings.telegram_api_base:
        session_kwargs["api"] = TelegramAPIServer.from_base(settings.telegram_api_base)
        LOG.info("Using custom Telegram Bot API reverse-proxy")
    if settings.telegram_proxy_url:
        session_kwargs["proxy"] = settings.telegram_proxy_url
        LOG.info("Using configured Telegram proxy")
    session = AiohttpSession(**session_kwargs) if session_kwargs else None
    bot = Bot(token=settings.telegram_bot_token, session=session)
    boards = PinnedBoardsManager(bot, settings, api)
    boards_holder.append(boards)

    crossing_cfg = CrossingConfig.from_env(notes_export_dir=settings.notes_export_dir)
    crossing_cache = SqliteScheduleCache(crossing_cfg.cache_db_path)
    crossing_provider = YandexRaspProvider(crossing_cfg, crossing_cache)
    crossing_service = CachedScheduleService(crossing_cfg, crossing_provider, crossing_cache)

    dp = Dispatcher()
    dp.include_router(
        build_crossing_router(settings, crossing_cfg, crossing_service, _is_authorized)
    )
    dp.include_router(build_router(settings, api, ai, boards=boards))

    try:
        await bot.set_my_commands(
            [
                BotCommand(command="crossing", description="🚦 Переезд Удельная"),
                BotCommand(command="list", description="🛒 Список покупок"),
                BotCommand(command="trash", description="🗑 Статус мусора"),
                BotCommand(command="pin", description="📌 Обновить закрепы"),
                BotCommand(command="chatinfo", description="ℹ️ ID чата и топика"),
                BotCommand(command="help", description="❓ Помощь"),
            ]
        )
    except Exception as exc:
        LOG.warning("Failed to register Telegram bot commands: %s", exc)

    loop = asyncio.get_running_loop()
    watcher = MqttTrashWatcher(
        host=settings.mqtt_host,
        port=settings.mqtt_port,
        topic=settings.trash_alert_topic,
        delay_sec=settings.trash_followup_delay_sec,
        loop=loop,
        on_followup=lambda: send_trash_followup(bot, settings, api),
        client_id=settings.mqtt_client_id,
        notifications_topic=settings.notifications_topic,
        on_notification=lambda payload: send_notification(bot, settings, payload),
    )
    watcher.start()
    pin_sync_task = asyncio.create_task(boards.run_periodic_sync(interval_sec=20))
    crossing_refresh_task = asyncio.create_task(crossing_service.run_daily_refresh_loop())

    try:
        LOG.info("Starting SabLab Companion Bot (long polling)...")
        await dp.start_polling(bot)
    finally:
        crossing_refresh_task.cancel()
        pin_sync_task.cancel()
        for task in (crossing_refresh_task, pin_sync_task):
            try:
                await task
            except asyncio.CancelledError:
                pass
        watcher.stop()
        await crossing_service.close()
        await voice_runner.cleanup()
        await ai.close()
        await api.close()
        await bot.session.close()


if __name__ == "__main__":
    asyncio.run(main())
