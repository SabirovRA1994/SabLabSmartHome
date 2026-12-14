# SabLab SmartHome — Architecture

Event-driven smart home: hardware over MQTT (Wiren Board broker), custom UI over REST (Command API).

Control path runs on the **LAN server (`SABLAB_HOST` in `.env`, e.g. `192.168.1.20`)** (Debian + Docker): SabLab Remote, Command API, PostgreSQL 16, Companion Bot, Home Assistant container. PostgREST, Ingestor and mqtt-ha-bridge remain out of scope. Host notes: `HOST.md`.

## Goals

- Live control of lights, climate, and scenes from a custom frontend (iPad wall panel & mobile)
- Commands go Wiren Board MQTT, not through Home Assistant
- Login on the UI (`owner` + optional read-only `guest` demo account) so the page is not a public remote for relays
- Household companion features stored in PostgreSQL: shopping lists (with categories and closable headers), tasks/agenda with optional due dates, trash reminder linked to the front door reed sensor & Yandex Stations, family users, and Telegram ideas/notes inbox exported to Obsidian-ready Markdown
- Security & health alerts from Wiren Board delivered to Telegram Notifications topic (`SecurityAlerts.js` → MQTT → `companion-bot`)

## Deployment (current)

| Host | Role |
|------|------|
| **Wiren Board** (`WIRENBOARD_HOST`) | Hardware gateway + **MQTT broker** :1883 |
| **LAN Server** (`SABLAB_HOST`) | SabLab Remote `:8088`, Command API `:8081`, PostgreSQL 16 (internal), Companion Bot (Telegram long polling), HA container `:8123`, Cloudflare Tunnel |
| **Dev PC** | This repository |

Mosquitto addon on HA is **not** the system bus. Clients use the broker on Wiren Board.

## High-level diagram

```text
┌────────────┐   Modbus/Zigbee    ┌─────────────────────────┐
│  Sensors / │ ─────────────────► │ Wiren Board             │
│  Relays    │                    │ MQTT broker :1883       │
└────────────┘                    │ (WIRENBOARD_HOST)       │
                                  └─────┬─────────────┬─────┘
                                        │             │ publish / subscribe
                     ┌──────────────────┘             └──────────────────┐
                     ▼                                                   ▼
            ┌────────────────┐                                  ┌────────────────┐
            │ Home Assistant │                                  │  Command API   │
            │ (ASP, Roborock,│                                  │ REST → MQTT/PG │
            │  Yandex TTS)   │                                  └───▲────────▲───┘
            └────────────────┘                                      │        │
                                                              /api  │        │ X-Companion-Token
                                                             ┌──────┴──────┐ │ (companion APIs +
                                                             │  Frontend   │ │  companion-allowed)
                                                             │  :8088      │ │
                                                             └─────────────┘ │
                                                                             │
┌────────────┐   long polling     ┌─────────────────────────┐                │
│  Telegram  │ ◄────────────────► │  Companion Bot (Python) │────────────────┘
│ Supergroup │                    │  + voice :8090 + .md    │
└────────────┘                    └────────────┬────────────┘
                                               │ (optional docker-compose.ai.yml:
                                               │  Ollama + faster-whisper, or external API)
                                               ▼
                                    ┌─────────────────────┐
                                    │   PostgreSQL 16     │ ◄─── Command API (Flyway + JDBC)
                                    └─────────────────────┘
```

## Components

| Component | Responsibility |
|-----------|----------------|
| **Wiren Board** | Polls Modbus/Zigbee; MQTT topics `/devices/...`; rules (`HomeState`, `SecurityAlerts`, `Light`, `Ventilation`, `RadiatorSensors`, `TrashReminder`, `NewYear`, `AirOut`) |
| **MQTT (on WB)** | Event bus for Command API, Companion Bot (door/trash & security alerts), and Home Assistant |
| **Home Assistant** | Container on sablab-srv: ASP-100, Xiaomi (пылесос), Yandex Pogoda, Yandex Stations TTS (гостиная Макс, кухня Мини) |
| **PostgreSQL 16** | Persistent storage for shopping lists/items/categories, tasks, trash reminder state/history, family users, and ideas/notes inbox |
| **Command API** | Spring Boot: MQTT snapshot & relay/sensor control, Flyway migrations, REST API for shopping/tasks/trash/notes/users, voice proxy (`/api/v1/voice`), login cookie & scoped bot token |
| **Companion Bot** | Python `aiogram` container: Telegram supergroup with Topics (Покупки/Дела с живыми закреплёнными досками, Мусор, Идеи, General, Notifications), internal voice server `:8090`, MQTT alert watcher, Obsidian-ready Markdown export |
| **SabLab Remote** | Control surface (iPad/mobile frontend); calls Command API via same-origin `/api` |

## Auth (this phase)

- Owner account from Command API env: `AUTH_BOOTSTRAP_LOGIN` + `AUTH_BOOTSTRAP_PASSWORD` (BCrypt in memory)
- Optional read-only guest account (`AUTH_GUEST_LOGIN` + `AUTH_GUEST_PASSWORD`): allowed only `GET` snapshot/relays/sensors and logout
- Session: HttpOnly cookie `sablab_session` (lost on API restart — acceptable here)
- Internal bot auth: `X-Companion-Token` scoped in `AuthFilter.java` to `/api/v1/{shopping,tasks,trash,notes,users}/**` and strictly whitelisted `companion-allowed: true` relays/sensors (lights, ASP-100, `vent-auto-*`, `new-year`, `air-out`); `water-valve`, `leakage-mode`, `leakage-reset`, `v-out` and gas are hardcoded as forbidden
- All `/api/v1/*` except `health` and `auth/login` require either the cookie or a scoped `X-Companion-Token`

## Data flows

### Control (Custom UI → Hardware)

1. User logs in on the frontend
2. Click → `POST /api/v1/relays/{id}/on`
3. Command API publishes to the WB topic
4. WB switches the relay; state returns over MQTT into the API cache / snapshot

## Parked / optional overlays (not in default compose)

- Local AI overlay (`docker-compose.ai.yml`) — optional CPU-only `ollama` + `faster-whisper` with strict RAM/CPU limits, invoked solely by `companion-bot` via OpenAI-compatible API (`LLM_BASE_URL`, `STT_BASE_URL`). If stopped or down, lights, climate, and safety stay unaffected.
- Media station & photo archive (Jellyfin, qBittorrent, TorrServer, Immich) — kept in a separate project so media workloads and storage stay isolated from home automation
- PostgREST, Ingestor, mqtt-ha-bridge — not needed for the custom panel
- Chat UI in the remote — Home stays 1–2 taps. Voice for kids/bedroom climate is Алиса via Hommyn; the remote sidebar mic button only records audio and proxies it through `command-api` to `companion-bot`. Alert thresholds stay deterministic (`frontend/src/alerts.ts`).

## Repository map

```text
AGENTS.md                 # Project rules for agents
ARCHITECTURE.md
AUTOMATION.md             # Readable automation algorithms
SCENARIOS.md              # Full switch, scene & WB rule reference
DEPLOY.md
HOST.md                   # LAN host specification & service layout
backend/command-api/      # Java Spring REST → MQTT + PostgreSQL (Flyway)
backend/companion-bot/    # Python Telegram companion bot + voice server + Markdown exporter
frontend/                 # Vite React UI (iPad wall panel & mobile)
homeassistant/            # asp100 + MQTT packages (Roborock, Weather, Trash TTS)
wirenboard/               # wb-rules (HomeState, SecurityAlerts, Light, Ventilation, RadiatorSensors, TrashReminder, NewYear, AirOut)
docker-compose.yml        # HA + postgres + command-api + companion-bot + frontend
docker-compose.ai.yml     # Optional local Ollama + faster-whisper overlay
deploy/debian/            # bootstrap, up, secrets & DB backup, Cloudflare tunnel units
```

## Non-goals (current phase)

- Telemetry history/charts in SQL
- HA MQTT Discovery helper
- Treating HA as the only lock for the custom UI
- Chat panel or Telegram/LLM API keys in Command API / Vite
- Model-driven or bot-driven actions on water (`water-valve`), `leakage-mode`, `leakage-reset`, `v-out`, or gas (hardcoded block in `AuthFilter.java`)
