# Deploy — LAN Host (Debian + Docker)

Контур: **SabLab Remote `:8088` + Command API `:8081` + PostgreSQL 16 (внутри Docker) + Companion Bot (Telegram) + Home Assistant `:8123`** на LAN-сервере (`SABLAB_HOST` в `.env`, например `192.168.1.20`). MQTT — Wiren Board (`WIRENBOARD_HOST:1883`, например `192.168.1.10:1883`). Публичный вход: Cloudflare Tunnel (`PUBLIC_URL`, например `https://home.example.com`) → локальный `:8088`.

## Ландшафты

| | Тест | Прод |
| --- | --- | --- |
| Где | ПК (локальный workspace) | LAN-сервер `/opt/sablab` |
| Код | ветка → Pull Request | только смерженный `main` |
| MQTT | тот же Wiren Board (`WIRENBOARD_HOST`) — живые реле и сенсоры | то же железо |

Разработка и проверка — на ПК, в том числе с реальным MQTT. На сервер **не** заливать файлы в обход git. После merge PR: `git pull` на `main`, затем `up.sh` (см. ниже). Секреты по-прежнему не в git.

Секреты и токены **не в git**. Они лежат в `/opt/sablab-secrets` на сервере (и копия на флешке).

## С нуля после `git pull`

На чистом Debian 13 (тот же хост или новый сервер):

```bash
sudo mkdir -p /opt/sablab
sudo chown "$USER:$USER" /opt/sablab
git clone https://github.com/SabirovRA1994/SabLabSmartHome.git /opt/sablab
cd /opt/sablab
```

- **Новый сервер:** скопируйте `.env.example` → `.env` и заполните свои адреса/пароли/токены (`WIRENBOARD_HOST`, `AUTH_BOOTSTRAP_PASSWORD`, `POSTGRES_PASSWORD`, `COMPANION_API_TOKEN`, `FAMILY_USERS`, `CORS_ALLOWED_ORIGIN_PATTERNS`, `PUBLIC_URL`).
- **Восстановление своей копии 1-в-1:** скопируйте бэкап секретов в `/opt/sablab-secrets` (флешка / второй диск) и запустите `restore-secrets.sh` (он восстановит `.env`, `HA .storage`, конфиги `cloudflared` и кастомный фон `ui/bg-home.jpg`).

Затем:

```bash
sudo bash deploy/debian/bootstrap.sh
sudo bash deploy/debian/restore-secrets.sh   # только при восстановлении из бэкапа
sudo bash deploy/debian/up.sh
```

Проверка:

- UI `http://<SABLAB_HOST>:8088`
- API `http://<SABLAB_HOST>:8081/api/v1/health`
- HA `http://<SABLAB_HOST>:8123`
- туннель `PUBLIC_URL` (например `https://home.example.com`, нужны файлы Cloudflare из секретов)

Автозапуск compose: `sablab-compose.service`. Туннель: `cloudflared.service` + `sablab-tunnel-watch.service`.

## Что в git, что нет

| В git | Не в git (`/opt/sablab-secrets`) |
| --- | --- |
| frontend, command-api, companion-bot, compose | `.env` (логин пульта, пароль PostgreSQL, `FAMILY_USERS`, `PUBLIC_URL`, токены Telegram/Companion) |
| `homeassistant/custom_components/asp100` | HA `.storage` (токены ASP-100, Xiaomi, Яндекс, MQTT) |
| `homeassistant/packages/*.yaml` | `cert.pem` и JSON туннеля Cloudflare |
| юниты systemd, скрипты bootstrap/up/backup-db | дампы PostgreSQL (`postgres/*.sql.gz`) и кастомный фон (`ui/bg-home.jpg`) |

Xiaomi Home и Yandex Pogoda качаются с GitHub при `up.sh`, если папок ещё нет. Учётки устройств без `.storage` придётся добавлять руками.

## Обновить уже стоящий сервер

```bash
cd /opt/sablab
git pull
sudo bash deploy/debian/up.sh
sudo bash deploy/debian/backup-secrets.sh
```

## Туннель

Ingress: `home.example.com` → `http://127.0.0.1:8088`. Шаблон: `deploy/debian/cloudflared.config.yml.example`.

Если диск умер: восстановить `/opt/sablab-secrets/cloudflared/` в `/root/.cloudflared` и `/etc/cloudflared/config.yml`, затем `sudo bash deploy/debian/install-tunnel.sh`. Новый `cloudflared tunnel login` не нужен, пока живы `cert.pem` и JSON туннеля.

Watchdog (`sablab-tunnel-watch`) читает `PUBLIC_URL` из `/opt/sablab/.env` и перезапускает cloudflared, если LAN `:8088` жив, а публичный URL не отвечает.

## Бэкап на флешку

```bash
sudo bash deploy/debian/backup-secrets.sh
sudo tar -C /opt -czf /mnt/usb/sablab-secrets.tgz sablab-secrets
```

Не класть этот tar в GitHub.

## SSH на сервер

Пользователь и пароль/ключ — `SABLAB_SSH_*` в `.env` (только локально).

Wiren Board не заменяется. PostgreSQL 16 крутится в compose (бэкап: `sudo bash deploy/debian/backup-db.sh`, также вызывается из `backup-secrets.sh`).
