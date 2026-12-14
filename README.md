# SabLab SmartHome

Event-driven smart home platform built for a real apartment: **industrial Wiren Board controller (Modbus/Zigbee + MQTT)**, **Java Spring Boot Command API**, **React/TypeScript PWA wall & mobile panel (iOS 12+ compatible)**, **PostgreSQL 16**, **Home Assistant custom integrations**, and a **Telegram Companion Bot** with optional local AI voice routing.

---

## Key Highlights

- **1–2 Tap Control Panel (`frontend/`)** — custom PWA (`SabLab Home`) designed for both a wall-mounted iPad (Safari 12 / iOS 12 compatible) and smartphones: lighting, scenes (*«Проветрить»* 5-min boost, *«С наступающим»*), Home/Away security state, CO₂/humidity/temperature per room, Ballu ASP-100 breezers, SONOFF TRVZB thermostatic valves, heated floors, water/gas safety alerts, and Zigbee battery health.
- **Read-Only Guest Demo Mode** — built-in `guest` role (`AUTH_GUEST_*`) shows live telemetry while simulating clicks locally in the browser and strictly blocking hardware writes and private household tabs at the API filter level (`AuthFilter.java`).
- **Deterministic Safety First** — leak detection, gas thresholds, CO₂ auto-ventilation, and intrusion alerts run locally on the Wiren Board controller (`wirenboard/wb-rules/`) and deterministic UI rules (`frontend/src/alerts.ts`). Critical relays (`water-valve`, `leakage-mode`, `leakage-reset`, `v-out`, gas) are **hardcoded as forbidden** for any bot or AI model inside `AuthFilter.java`.
- **Household Companion (`backend/companion-bot/` + PostgreSQL 16)** — Telegram supergroup with Forum Topics (*Shopping*, *Tasks/Calendar*, *Trash*, *Ideas/Notes*, *Notifications*), live auto-updating pinned boards, front-door reed sensor trash reminder with TTS announcements, Obsidian-ready Markdown export, and voice input from the panel sidebar.
- **Custom Ballu ASP-100 Local UDP Integration (`homeassistant/custom_components/asp100/`)** — reverse-engineered local LAN protocol for Syncleo/Hommyn/Ballu breezers (no cloud dependency) with discovery & pairing tools (`homeassistant/asp100-tools/`).
- **12-Factor Configuration & Disaster Recovery** — zero secrets, domains, IPs, or personal data in Git; all instance settings live in `.env` and `/opt/sablab-secrets` with one-command backup/restore (`deploy/debian/backup-secrets.sh`, `restore-secrets.sh`).

---

## Architecture

```text
┌──────────────────┐  Modbus / Zigbee  ┌──────────────────────────┐
│ Relays & Sensors │ ────────────────► │ Wiren Board (MQTT :1883) │
│ (WB, TRVZB, etc) │                   │ + wb-rules (ES5 Duktape) │
└──────────────────┘                   └────┬────────────────┬────┘
                                            │                │
                         ┌──────────────────┘                └──────────────────┐
                         ▼                                                      ▼
               ┌──────────────────┐                                   ┌──────────────────┐
               │  Home Assistant  │                                   │   Command API    │
               │ ASP-100, Vacuum, │                                   │ Java Spring Boot │
               │ Weather, TTS     │                                   │ REST → MQTT / PG │
               └──────────────────┘                                   └────▲────────▲────┘
                                                                      /api │        │ X-Companion-Token
                                                                  ┌────────┴─────┐  │ (scoped whitelist)
                                                                  │ SabLab Home  │  │
                                                                  │ React + Vite │  │
                                                                  │ Nginx (:8088)│  │
                                                                  └──────────────┘  │
                                                                                    │
┌──────────────────┐  long polling     ┌──────────────────────────┐                 │
│     Telegram     │ ◄───────────────► │  Companion Bot (Python)  │─────────────────┘
│    Supergroup    │                   │  aiogram + voice :8090   │
└──────────────────┘                   └─────────────┬────────────┘
                                                     │ optional overlay: docker-compose.ai.yml
                                                     │ (Ollama + faster-whisper, CPU-limited)
                                                     ▼
                                          ┌────────────────────┐
                                          │   PostgreSQL 16    │ ◄── Flyway migrations (V1–V5)
                                          └────────────────────┘
```

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite, CSS (Safari 12 / iOS 12 + mobile PWA), Nginx |
| **Backend API** | Java 21, Spring Boot 3, Spring JDBC, Flyway, Eclipse Paho MQTT, BCrypt, HttpOnly cookie sessions |
| **Database** | PostgreSQL 16 (`postgres:16-alpine`), H2 PostgreSQL-mode for integration tests |
| **Companion Bot** | Python 3.12, `aiogram`, `httpx`, `paho-mqtt`, optional OpenAI-compatible LLM & Whisper STT |
| **Controller Rules** | Wiren Board `wb-rules` (ES5 Duktape) — modular lighting, ventilation, security alerts, buzzer melodies, scenes |
| **Home Assistant** | Custom UDP component `asp100`, YAML MQTT packages (Roborock, Yandex Weather, TTS) |
| **Infrastructure** | Docker Compose, Debian systemd units, Cloudflare Tunnel (`cloudflared`) + watchdog |

---

## Quick Start (Any Server)

### 1. Clone and configure

```bash
git clone https://github.com/SabirovRA1994/SabLabSmartHome.git
cd SabLabSmartHome
cp .env.example .env
```

Edit `.env` and fill in your environment:
- `WIRENBOARD_HOST` — IP of your MQTT broker / Wiren Board controller
- `AUTH_BOOTSTRAP_PASSWORD` — strong owner password (≥ 8 chars or BCrypt hash)
- `AUTH_GUEST_PASSWORD` — optional read-only demo password (leave empty to disable)
- `POSTGRES_PASSWORD`, `COMPANION_API_TOKEN` — generated random secrets
- `FAMILY_USERS` — household members seeded on first boot (`code:DisplayName[:telegramUserId],...`)
- `CORS_ALLOWED_ORIGIN_PATTERNS` & `PUBLIC_URL` — your HTTPS domain (if using a tunnel / reverse proxy)
- `TELEGRAM_*` — optional Telegram bot & supergroup topic IDs

### 2. Run with Docker Compose

```bash
docker compose up -d --build
```

Services:
- **SabLab Home UI:** `http://localhost:8088`
- **Command API:** `http://localhost:8081/api/v1/health`
- **Home Assistant:** `http://localhost:8123`

*(Optional local AI voice/text routing: `docker compose -f docker-compose.yml -f docker-compose.ai.yml up -d`.)*

### 3. Optional custom wallpaper

Drop any `bg-home.jpg` into `./data/ui/bg-home.jpg` (or point `SABLAB_UI_CUSTOM_DIR` to your directory) — Nginx serves it automatically at `/bg-home.jpg` and falls back to the built-in dark architectural wallpaper when absent.

### 4. Local Frontend Development

```bash
npm --prefix frontend install
npm run frontend:dev
```

---

## Security Design

- **Authentication:** BCrypt password verification, HttpOnly `SameSite=Lax` cookie (`sablab_session`), normalized per-login and per-IP brute-force rate limiting (`AuthController.java`, `AuthService.java`).
- **Role Isolation:** `guest` sessions can only read `/api/v1/snapshot` and `/api/v1/auth/me` — all relay/sensor mutations and household DB endpoints return `403 guest_read_only`.
- **AI / Bot Containment:** `companion-bot` authenticates with `X-Companion-Token` and is restricted by `AuthFilter.java` to companion endpoints and explicitly whitelisted `companion-allowed: true` relays/sensors. Water shutoff, leak reset, `v-out`, and gas controls are hardcoded as blocked.
- **No Secrets in Git:** `.env`, HA `.storage`, Cloudflare credentials, DB dumps, and custom UI media are excluded via `.gitignore` and managed in `/opt/sablab-secrets` via `deploy/debian/backup-secrets.sh` and `restore-secrets.sh`.

---

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — system topology, components, auth model, and data flows
- [DEPLOY.md](DEPLOY.md) — clean Debian + Docker deployment, Cloudflare Tunnel, backup & 1-to-1 disaster recovery
- [SCENARIOS.md](SCENARIOS.md) — wall switches, scenes (`AirOut`, `NewYear`), security alerts, and Wiren Board rules
- [AUTOMATION.md](AUTOMATION.md) — ventilation, radiator telemetry, and safety algorithms
- [HOST.md](HOST.md) — LAN host hardware & service layout
- [CHANGELOG.md](CHANGELOG.md) — project history

## License

[MIT](LICENSE)
