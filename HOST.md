# LAN-хост SabLab (`sablab-srv`)

Wiren Board (`WIRENBOARD_HOST`, MQTT `:1883`) **не заменяется** — все реле, датчики Modbus и Zigbee остаются на контроллере.

| Параметр | Значение |
| --- | --- |
| Хост / IP | `SABLAB_HOST` в `.env` (например `192.168.1.20`) |
| CPU | Intel Core i3-12100 (или любой x86_64 мини-ПК / SFF) |
| RAM | 16 ГБ |
| Диск ОС | SSD ~240 ГБ |
| ОС | Debian 13, Docker |
| Пульт | `:8088` |
| Command API | `:8081` |
| PostgreSQL | контейнер `postgres:16-alpine` (внутренняя сеть Docker, volume `sablab_pgdata`) |
| Companion Bot | контейнер `companion-bot` (Telegram long polling, экспорт `.md` в `/opt/sablab-notes`) |
| Home Assistant | контейнер `:8123` (`/opt/homeassistant/config`) |
| Туннель | Cloudflare Tunnel (`PUBLIC_URL` → `:8088`, опционально) |
| Секреты | `/opt/sablab-secrets` (не в git) |

Развёртывание с git: **[DEPLOY.md](DEPLOY.md)**.

Опциональный локальный AI-контур (`ollama` + `faster-whisper`) запускается только отдельным overlay `docker-compose.ai.yml` с лимитами RAM/CPU и используется исключительно из `companion-bot`. В пульте и `command-api` LLM нет. Вода / `leakage-mode` / `leakage-reset` / `v-out` / газ жёстко запрещены для автоисполнения моделью и ботом (`AuthFilter.java`).
