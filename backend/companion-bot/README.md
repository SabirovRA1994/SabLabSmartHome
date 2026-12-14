# SabLab Companion Bot

Отдельный контейнер Telegram-бота для SabLab SmartHome (супергруппа с Топиками + внутренний голосовой HTTP-сервер `:8090` для пульта):
- **Покупки**: текст/список/голос → парсинг (правила или опциональная LLM) → PostgreSQL через Command API → отображение на iPad-панели и автообновляемая закреплённая доска в Telegram.
- **Дела**: задачи с опциональной датой (`due_date`) → PostgreSQL → блок «Дела / Календарь» в пульте и закреплённая доска в Telegram.
- **Мусор**: включение/сброс статуса + отложенный вопрос *«Выходил из дома — мусор захватил?»* по MQTT-сигналу входной двери.
- **Идеи и заметки**: текст, голосовые, пересланные посты → PostgreSQL + экспорт `.md` файлов (Obsidian-совместимый frontmatter) в `NOTES_EXPORT_DIR`.
- **Notifications**: приём системных и охранных JSON-алертов с Wiren Board (`SecurityAlerts.js` → MQTT `sablab/notifications/alert`) и доставка в отдельный топик уведомлений.
- **General / Голос**: роутинг голосовых и текстовых команд в нужный раздел или в разрешённые устройства.

Бот ходит в Command API по заголовку `X-Companion-Token` в разделы компаньона (`/api/v1/{shopping,tasks,trash,notes,users}/**`) и **строго только** в реле/сенсоры, явно помеченные `companion-allowed: true` в `backend/command-api/src/main/resources/application.yml` (свет, приточки Ballu ASP-100, автоскорость вентиляции, сцены `new-year` и `air-out`). Вода (`water-valve`), `leakage-mode`, `leakage-reset`, `v-out` и газ заблокированы на уровне `AuthFilter.java`.

## Быстрая настройка Telegram-супергруппы (2 минуты)

1. Создайте бота в `@BotFather` (`/newbot`) и отключите Privacy Mode (`/setprivacy` → `Disable`), чтобы бот видел обычные сообщения в топиках без слэш-команд.
2. Создайте новую группу в Telegram (например, «SabLab Дом»), в настройках группы включите **Темы (Topics)** и добавьте бота **администратором** (права на чтение/отправку и закрепление сообщений).
3. Создайте нужные темы (топики) и используйте `General` при необходимости:
   - `🛒 Покупки` (`TELEGRAM_TOPIC_SHOPPING_ID`)
   - `🗑 Мусор` (`TELEGRAM_TOPIC_TRASH_ID`)
   - `💡 Идеи` (`TELEGRAM_TOPIC_NOTES_ID`)
   - `🔔 Notifications` (`TELEGRAM_TOPIC_NOTIFICATIONS_ID`)
   - `💬 General` (`TELEGRAM_TOPIC_GENERAL_ID`, также используется для дел и общих команд)
4. Пропишите `TELEGRAM_BOT_TOKEN` и случайный `COMPANION_API_TOKEN` в `.env`, поднимите контейнеры. При блокировке API Telegram можно задать `TELEGRAM_API_BASE` (HTTPS reverse-proxy) или `TELEGRAM_PROXY_URL`.
5. В каждом топике напишите `/chatinfo` — бот ответит значениями `TELEGRAM_CHAT_ID`, `TELEGRAM_TOPIC_*_ID` и вашим `user_id`.
6. Вставьте эти ID и `TELEGRAM_ALLOWED_USER_IDS` в `.env` и перезапустите контейнер `companion-bot`.
