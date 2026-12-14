# Правила проекта SabLab SmartHome

Короткие обязательные правила для работы в этом репозитории. Подробности по системе: `ARCHITECTURE.md`, `HOST.md`, `DEPLOY.md`, `AUTOMATION.md`, `SCENARIOS.md`, `VERSIONING.md`.

## 1. Ландшафты: тест на ПК vs прод на `sablab-srv`

### Тест (локальный ПК)
- Сюда пишем код, собираем, проверяем в браузере (`npm run frontend:dev`, при необходимости `npm run command-api`).
- Домашняя автоматизация: **можно** ходить в **живой MQTT Wiren Board** (`WIRENBOARD_HOST:1883` из `.env`) — реальные выключатели и сенсоры. Это ожидаемо, не «ошибка».
- Перед отправкой команды на реле предупреждать, что щёлкнет живой дом.
- Не считать тест «песочницей без железа», пока явно не попросили mock MQTT.

### Прод (`sablab-srv`, `/opt/sablab`)
- Живой пульт (`PUBLIC_URL` из `.env` и LAN `:8088`). Контейнеры: SabLab Remote (`:8088`), Command API (`:8081`), PostgreSQL (`postgres:16-alpine`, внутренняя сеть Docker), Companion Bot (Telegram long polling), Home Assistant (`:8123`). Wiren Board не заменяется, MQTT-брокер остаётся на нём.
- Код на диске сервера = ветка **`main`** (или явно указанный релизный тег) **после merge**.
- **Запрещено** без явной просьбы («выкати main» / «деплой прод»):
  - править файлы в `/opt/sablab` в обход git (SFTP, `nano`, `scp` исходников);
  - запускать `docker compose up --build` с незакоммиченного/несмерженного дерева;
  - делать hot-fix «сразу на сервер, PR потом».

### Как катим
1. Работаем в ветке `dev` (или feature-ветке) → Pull Request в `main`.
2. Пользователь мержит PR.
3. По просьбе выкатить: на сервере только `git fetch && git checkout main && git pull`, затем `sudo bash deploy/debian/up.sh`. Ставить то, что в remote `main`, не копию из чата.
4. Секреты (`.env`, Cloudflare, HA `.storage`, `/opt/sablab-secrets`) не в git и не копируются с теста на прод как код.

## 2. База данных (PostgreSQL)

- **PostgreSQL 16** используется на `sablab-srv` в `docker-compose.yml` (внутренний контейнер `postgres`, постоянный volume `sablab_pgdata`, бэкапы через `deploy/debian/backup-db.sh`).
- Схема управляется миграциями Flyway в `backend/command-api/src/main/resources/db/migration/` (списки покупок и категории, дела/задачи с датами, статус/история выноса мусора, входящие идеи/заметки, семейные пользователи).
- Авторизация UI остаётся на Command API (`AUTH_BOOTSTRAP_*` для владельца, `AUTH_GUEST_*` для гостевого read-only режима, HttpOnly cookie `sablab_session`).
- Внутренний сервис `companion-bot` ходит в Command API по заголовку `X-Companion-Token` в разделы компаньона (`/api/v1/shopping/**`, `/api/v1/tasks/**`, `/api/v1/trash/**`, `/api/v1/notes/**`, `/api/v1/users/**`), а также **строго только** в реле и сенсоры, явно помеченные `companion-allowed: true` в `backend/command-api/src/main/resources/application.yml` (свет, приточки Ballu ASP-100, автоскорость вентиляции, сцены `new-year` и `air-out`).

## 3. ИИ и безопасность

- Домашний экран — пульт в 1–2 касания (свет, сцены, климат, вода/газ). **Не добавлять** чат и ключи Telegram/LLM в `frontend` или `command-api`. Кнопка голосового ввода в боковом меню пульта только записывает аудио и проксирует его через `command-api` в `companion-bot`.
- Опциональный локальный AI-контур (лёгкая CPU-модель в `ollama` + `faster-whisper` для голосовых) запускается **только** отдельным overlay `docker-compose.ai.yml` с жёсткими лимитами RAM/CPU и вызывается исключительно из `backend/companion-bot` по OpenAI-совместимому API (`LLM_BASE_URL`, `STT_BASE_URL`). Падение бота или модели не должно влиять на свет, климат и защиту дома.
- Голосовое управление климатом уже есть: Алиса через Hommyn. Оповещения на Яндекс Станции (гостиная Макс, кухня Мини) идут через Home Assistant по событиям MQTT.
- Пороги CO₂, протечка и газ — детерминированные правила в UI (`frontend/src/alerts.ts`) и Wiren Board (`wirenboard/`), не мнение модели.
- **Вода (`water-valve`), `leakage-mode`, `leakage-reset`, `v-out` и газ строго запрещены для автоисполнения любой моделью и любым ботом — запрет захардкожен в `AuthFilter.java` поверх YAML-белого списка.**

## 4. Версионирование

- Единственный источник версии — файл `VERSION` в корне.
- Обычные коммиты и `git push` в `dev` версию **не поднимают**.
- Поднятие `VERSION`, `npm run version:sync`, обновление `CHANGELOG.md` и git tag делаются только при осознанном релизе (см. `VERSIONING.md`).
