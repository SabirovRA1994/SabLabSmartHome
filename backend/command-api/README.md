# Command API

Java 21 + Spring Boot. REST → MQTT (Wiren Board broker).

Локальный Vite (`npm run frontend:dev`) проксирует `/api` на `COMMAND_API_PROXY` (из `.env`, например `http://192.168.1.20:8081`). JAR на ПК для входа не нужен.

Чтобы поднять API на этой машине:

```bash
# из корня репозитория (Maven на этой машине может быть не в PATH)
npm.cmd run command-api
```

И в `.env`: `COMMAND_API_PROXY=http://127.0.0.1:8081`.

Сборка JAR: `mvn -f backend/command-api/pom.xml package` (нужен Maven).  
`docker compose up -d --build` собирает JAR в образе (Maven на хосте не нужен). Host: `HOST.md`.

- Health: `GET http://127.0.0.1:8081/api/v1/health`
- Login: `POST http://127.0.0.1:8081/api/v1/auth/login`
- Relays: `GET http://127.0.0.1:8081/api/v1/relays` (нужна сессия)
- On: `POST http://127.0.0.1:8081/api/v1/relays/relay1/on`

Login env: `AUTH_BOOTSTRAP_LOGIN` / `AUTH_BOOTSTRAP_PASSWORD` (min 8 chars). Session cookie, no database.

Broker: `MQTT_HOST` / `MQTT_PORT` (default `192.168.1.10:1883`, override via `WIRENBOARD_HOST` in `.env`).
Mapping of logical ids → topics: `src/main/resources/application.yml`.
