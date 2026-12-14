# Changelog

Все заметные изменения проекта SabLab SmartHome фиксируются в этом файле.

Формат основан на [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/).
Версии следуют [Semantic Versioning](https://semver.org/lang/ru/): `MAJOR.MINOR.PATCH`.

## [Unreleased]

Изменения в работе, ещё не вошедшие в релиз (можно писать сюда по ходу разработки).

### Added

- Контур на LAN-сервере (`sablab-srv`): Remote `:8088`, Command API `:8081`, PostgreSQL 16 (внутренний контейнер), Companion Bot (Telegram), HA container `:8123`, Cloudflare Tunnel (`DEPLOY.md`, `HOST.md`)
- Бэкап секретов и дампов БД `/opt/sablab-secrets` (HA `.storage`, `.env`, cloudflared, `postgres/*.sql.gz`) — не git
- PostgreSQL 16 + Flyway миграции (`V1`–`V5`): списки покупок с категориями, дела/задачи с датами (`due_date`), статус/история мусора, идеи/заметки, семейные пользователи
- Companion Bot (`backend/companion-bot/`): супергруппа Telegram с топиками (Покупки, Дела, Мусор, Идеи, General, Notifications), живые автообновляемые закреплённые доски, экспорт заметок в Obsidian-ready `.md`, поддержка `TELEGRAM_API_BASE` reverse-proxy, внутренний голосовой сервер `:8090`
- Опциональный локальный AI-overlay `docker-compose.ai.yml` (`ollama` + `faster-whisper`) с лимитами CPU/RAM исключительно для `companion-bot`
- Голосовой ввод в боковом меню пульта (включая WAV-фоллбэк для iOS 12) с проксированием через Command API в `companion-bot`
- Гостевой read-only демо-режим (`AUTH_GUEST_*`) в Command API и UI
- Command API: Java Spring Boot REST → MQTT + PostgreSQL (`backend/command-api/`)
- Приточки Ballu ASP-100: HA custom component (локальный UDP), MQTT-мост на Wiren Board, карточки в UI (детская/спальня), ресурс фильтра, раздельные тумблеры автоскорости по CO₂ (`Ventilation.js`)
- Термоголовки радиаторов SONOFF TRVZB (`RadiatorSensors.js`), контроль батареек Zigbee, карточка вытяжки ванной и пылесоса Roborock
- Статус дома и охрана (`HomeState.js`), единые системные/охранные уведомления (`SecurityAlerts.js` → Telegram Notifications), напоминание о мусоре (`TrashReminder.js` + Яндекс Станции TTS), сцены «С наступающим» (`NewYear.js`) и «Проветрить» (`AirOut.js`, 5 мин), справочник `SCENARIOS.md`
- LAN-хост веба: Debian+Docker (`deploy/debian/`)
- CORS для LAN/`sablab-srv` и единый файл правил `AGENTS.md`

### Changed

- Текущий контур: Frontend + Command API + PostgreSQL 16 + Companion Bot + HA container + MQTT на Wiren Board. HA OS / hassio-addons сняты из репозитория.
- Вход в UI: учётные записи владельца и гостя в env Command API, сессия HttpOnly cookie; для `companion-bot` — токен `X-Companion-Token` со строгим белым списком `companion-allowed: true` и захардкоженным запретом воды/протечки/газа в `AuthFilter.java`.
- Домашний экран остаётся пультом в 1–2 касания без чата и ключей LLM; пороги CO₂, протечки и газа остаются детерминированными (`frontend/src/alerts.ts`, `wirenboard/`).

### Fixed

- Command API: повтор подключения к MQTT после ребута, пока Wiren Board не ответит.
- ASP-100: игнорирование IPv6-only mDNS записей и восстановление после ошибок сокета.
- UI: `no-cache` для `index.html`, таймаут 10 с на запросы API, фикс iOS 12 и скачка фона на мобильных (`100lvh`).

## [0.1.0] — 2026-10-17

Первый зафиксированный релиз каркаса системы.

### Added

- Архитектура: MQTT на Wiren Board, HA OS, PostgreSQL, PostgREST, Ingestor, Frontend (`ARCHITECTURE.md`)
- SQL: `users`, `rooms`, `devices`, `user_action_logs` + роли PostgREST (`sql/`)
- Frontend smoke-страница (Vite + React) (`frontend/`)
- Скелеты backend: PostgREST, Ingestor (`backend/`)
- Каркас HA addons: frontend, postgrest, ingestor (`hassio-addons/`)
- `docker-compose.yml`, `DEPLOY.md`
- Ветки GitHub: `main` (стабильная), `dev` (разработка)
- Единая версия проекта (`VERSION`) и этот changelog

[Unreleased]: https://github.com/SabirovRA1994/SabLabSmartHome/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/SabirovRA1994/SabLabSmartHome/releases/tag/v0.1.0
