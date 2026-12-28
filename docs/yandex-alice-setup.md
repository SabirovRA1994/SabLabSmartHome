# Интеграция Яндекс Алисы (Yandex Smart Home Direct)

Direct-подключение Home Assistant к платформе Яндекс Умный дом (`dmitry-k/yandex_smart_home`) без платных облачных посредников. Все устройства (свет, климат, пылесос, увлажнитель, сцены) приходят в «Дом с Алисой» **только через Home Assistant**; в самом Яндекс.Доме нативными остаются только две Яндекс Станции (гостиная Макс, кухня Мини).

## 1. Архитектура и маршруты

```text
Яндекс Станция / Приложение «Дом с Алисой»
        │  (голос распознаётся в облаке Яндекса)
        ▼
Облако Яндекса (iot.quasar.yandex.ru / dialogs.yandex.ru)
        │  HTTPS :443 (прямой запрос на белый статический IP)
        ▼
Caddy на LAN-сервере (alice.example.com, Let's Encrypt)
        │  Белый список путей → 127.0.0.1:8123; всё остальное → 404
        ▼
Home Assistant (:8123, yandex_smart_home + wb_mqtt_entities)
        ├──► Wiren Board MQTT (<WIRENBOARD_HOST>:1883) → свет, вытяжка, полы, радиаторы, сцены, датчики
        ├──► ASP-100 LAN (UDP 41122)                   → приточки в спальне и детской
        └──► Xiaomi Home                               → робот-пылесос Roborock, увлажнитель Smartmi
```

### Почему прямой Caddy (`DNS only`), а не Cloudflare Tunnel
На LAN-сервере уже работает нативный **Caddy** с автоматическим выпуском сертификатов Let's Encrypt (в том числе по `TLS-ALPN-01` на одном порту **`443/tcp`**, порт `80` можно не открывать). Для поддомена Алисы используется `A`-запись в Cloudflare в режиме **DNS only (серое облачко)** на белый статический IP сервера:
- облако Яндекса из РФ ходит напрямую без риска блокировок/DPI Cloudflare;
- основной пульт (`PUBLIC_URL`) и его cookie-авторизация никак не затрагиваются;
- наружу открыты только маршруты API/OAuth Яндекса, а админка HA (`/`), Lovelace, WebSocket, REST API (`/api/*`) и PostgreSQL закрыты (`404`).

### Открытые маршруты на `alice.example.com`
| Маршрут | Назначение | Режим |
| --- | --- | --- |
| `/api/yandex_smart_home`, `/api/yandex_smart_home/*` | Webhook/API Яндекс Умного дома (защищён OAuth Bearer-токеном) | Постоянно |
| `/auth/token` | Обновление OAuth-токенов (`POST` с `refresh_token`) | Постоянно |
| `/auth/authorize`, `/auth/providers`, `/auth/login_flow*`, `/frontend_latest/*`, `/static/*`, `/manifest.json` | Страница входа HA для связки аккаунтов | **Временно** — раскомментировать только на момент привязки/перепривязки, затем снова закомментировать (`404`) |
| Всё остальное (`/*`) | Админка HA, Lovelace, WebSocket, остальные API | **Закрыто (`404`)** |

## 2. Проброшенные устройства и ограничения безопасности

Конфигурация живёт в двух пакетах (без секретов, полностью в git):
- `homeassistant/packages/wb_mqtt_entities.yaml` — сущности Wiren Board MQTT в HA (формат HA `2026.11+` с `default_entity_id`).
- `homeassistant/packages/yandex_smart_home.yaml` — жёсткий белый список `filter.include_entities` и русские имена/комнаты `entity_config`.

| Категория | Сущность HA | Имя в Алисе | Комната |
| --- | --- | --- | --- |
| Свет | `light.wb_kitchen` | Свет на кухне | Кухня |
| Свет | `light.wb_kitchen_rz` | Подсветка рабочей зоны | Кухня |
| Свет | `light.wb_corridor` | Свет в коридоре | Коридор |
| Свет | `light.wb_bedroom` | Свет в спальне | Спальня |
| Свет | `light.wb_bedroom_sconce` | Бра в спальне | Спальня |
| Свет | `light.wb_bathroom` | Свет в ванной | Ванная |
| Свет | `light.wb_bathroom_mirror` | Зеркало в ванной | Ванная |
| Свет | `light.wb_kids` | Свет в детской | Детская |
| Свет | `light.wb_living` | Свет в гостиной | Гостиная |
| Вытяжка | `fan.wb_bath_hood` | Вытяжка | Ванная |
| Вытяжка | `switch.wb_kitchen_hood` | Вытяжка *(только выкл, сброс 5 с)* | Кухня |
| Сцены | `switch.wb_new_year` | С наступающим | Гостиная |
| Сцены | `switch.wb_air_out` | Проветрить | Гостиная |
| Приточки | `climate.spalnia_brizer_spalnia` | Приточка | Спальня |
| Приточки | `climate.detskaia_brizer_detskaia` | Приточка | Детская |
| Климат | `humidifier.zhimi_ru_334734798_ca4` | Увлажнитель (+ уровень воды, темп.) | Спальня |
| Пылесос | `vacuum.roborock_ru_321832275_s5e` | Пылесос | Гостиная |
| Тёплый пол | `climate.wb_floor_bath_wall` | Тёплая стена | Ванная |
| Тёплый пол | `climate.wb_floor_bath` | Тёплый пол | Ванная |
| Тёплый пол | `climate.wb_floor_hall` | Тёплый пол | Коридор |
| Радиаторы | `climate.wb_trv_bedroom` | Радиатор | Спальня |
| Радиаторы | `climate.wb_trv_kids` | Радиатор | Детская |
| Радиаторы | `climate.wb_trv_kitchen` | Радиатор | Кухня |
| Датчики | `sensor.wb_bedroom_temperature` (+ влажность, CO₂) | Климат | Спальня |
| Датчики | `sensor.wb_living_temperature` (+ влажность, CO₂) | Климат | Гостиная |
| Датчики | `sensor.wb_kitchen_temperature` (+ влажность) | Климат | Кухня |
| Датчики | `sensor.wb_bathroom_temperature` (+ влажность) | Климат | Ванная |

> **Запрещено к пробросу (`AGENTS.md`):** кран подачи воды (`water-valve`), `leakage-mode`, `leakage-reset`, `v-out`, газосигнализатор (`wb-modbus-1-0`), охрана (`HomeState` / `Security`) и сигнализация шлюза `lumi_ru_*` **не включены** ни в `wb_mqtt_entities.yaml`, ни в `yandex_smart_home.yaml`.

## 3. Пошаговая настройка (с нуля или перенос)

### Шаг 1. DNS, роутер и Caddy на сервере
1. В панели DNS (Cloudflare) создай запись:
   - Тип: **`A`**
   - Имя: **`alice`** (`alice.example.com`)
   - Значение: белый статический IP сервера
   - Проксирование: **выключено (`DNS only` / серое облачко)**
2. На роутере пробрось **только `443/tcp`** на LAN-IP сервера (`<SABLAB_HOST>`). **Не пробрасывай** наружу `22` (SSH), `8123` (HA), `8081` (Command API), `8088` (Frontend), `1883` (MQTT), `5432` (PostgreSQL).
3. Добавь блок из `deploy/debian/caddy-alice.Caddyfile.example` в `/etc/caddy/Caddyfile` (подставив свой домен и временно раскомментировав `@ha_oauth_login` для первичной привязки):
   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

### Шаг 2. Переменные `.env`, HA `trusted_proxies` и выкатка
1. В серверном `.env` (не в git, хранится в `/opt/sablab-secrets`) задай:
   ```dotenv
   ALICE_EXTERNAL_URL=https://alice.example.com
   HA_INTERNAL_URL=http://<SABLAB_HOST>:8123
   ```
2. Выкати `main` на сервер:
   ```bash
   cd /opt/sablab
   git fetch && git checkout main && git pull
   sudo bash deploy/debian/up.sh
   docker restart homeassistant
   ```
   Скрипт `deploy/debian/install-ha-components.sh` автоматически установит `dmitry-k/yandex_smart_home`, скопирует пакеты `wb_mqtt_entities.yaml` / `yandex_smart_home.yaml` и при необходимости пропишет `external_url` / `internal_url` в `configuration.yaml`.
3. **Важно для Home Assistant `2026.11+`:** параметры reverse proxy (`use_x_forwarded_for` и `trusted_proxies`) хранятся в `/opt/homeassistant/config/.storage/http` (при `yaml_migration_done: true` блок `http:` из `configuration.yaml` игнорируется). Убедись, что в `.storage/http` внутри `data.stable` заданы:
   ```json
   "use_x_forwarded_for": true,
   "trusted_proxies": ["127.0.0.1", "::1"]
   ```
   *(На рабочем сервере уже настроено и попадает в бэкап через `deploy/debian/backup-secrets.sh`.)*

### Шаг 3. Навык в Яндекс Диалогах (`dialogs.yandex.ru/developer`)
1. Открой [dialogs.yandex.ru/developer](https://dialogs.yandex.ru/developer/) → навык типа **Умный дом** (доступ **Приватный**).
2. В разделе **Настройки → Общие / Backend**:
   - **Язык:** `Русский` (плюс заполни обязательные поля описания подключения и списка устройств).
   - **Endpoint URL:** `https://alice.example.com/api/yandex_smart_home`
3. В разделе **Связка аккаунтов (Account Linking)**:
   - **Идентификатор приложения (Client ID):** `https://social.yandex.net/` *(обязательно со слэшем в конце!)*
   - **Секрет приложения (Client Secret):** произвольная непустая строка (`<случайная-строка>`)
   - **URL авторизации:** `https://alice.example.com/auth/authorize`
   - **URL для получения токена:** `https://alice.example.com/auth/token`
   - **URL для обновления токена:** `https://alice.example.com/auth/token`
   - **Scope:** оставить пустым
4. Сохрани черновик и нажми **Опубликовать** (для приватного навыка публикация мгновенная). Скопируй **Skill ID** (UUID из адресной строки навыка).

### Шаг 4. Добавление интеграции в Home Assistant
1. Открой Home Assistant в LAN (`http://<SABLAB_HOST>:8123/config/integrations`).
2. **+ Добавить интеграцию → Yandex Smart Home → Прямое подключение (Direct)**.
3. Выбор объектов для передачи в УДЯ: **«Через YAML конфигурацию»** *(подхватит `yandex_smart_home.yaml` на 24 устройства)*.
4. Укажи **Skill ID** и **OAuth-токен Яндекса** для двустороннего callback (получается по ссылке прямо в мастере HA). Секреты сохраняются только в `/opt/homeassistant/config/.storage`.

### Шаг 5. Привязка в «Доме с Алисой» и финальное закрытие логина
1. В приложении **«Дом с Алисой»** отключи старые облачные связки (**Hommyn**, **Xiaomi Home**), оставив только две нативные Яндекс Станции.
2. Нажми **`+` → Устройство умного дома →** найди свой приватный навык → **Привязать к Яндексу** → авторизуйся своей учёткой HA → **Обновить список устройств** (подтянутся 24 устройства по комнатам).
3. **Обязательно для безопасности:** после успешной привязки закомментируй блок `@ha_oauth_login` в `/etc/caddy/Caddyfile` и перезагрузи Caddy:
   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```
   Снаружи останутся доступны только `/api/yandex_smart_home/*` (под OAuth Bearer-токеном) и `/auth/token` (`POST`).

## 4. Чек-лист проверки работоспособности и безопасности

1. **Всё лишнее закрыто снаружи (ожидается `404`):**
   ```bash
   for p in / /lovelace /api/states /api/websocket /auth/authorize /auth/providers; do
     printf "%s -> %s\n" "$p" "$(curl -sS -o /dev/null -w '%{http_code}' "https://alice.example.com${p}")"
   done
   ```
2. **API Яндекса жив, но без токена закрыт:**
   - `GET https://alice.example.com/api/yandex_smart_home/v1.0` → **`200`** (healthcheck)
   - `GET https://alice.example.com/api/yandex_smart_home/v1.0/user/devices` → **`401`** (без OAuth-токена список устройств не отдаётся)
   - `GET https://alice.example.com/auth/token` → **`405`** (разрешён только `POST`)
3. **Прямой IP не светит сервисы:** `https://<PUBLIC_IP>/` отклоняется на TLS handshake (нет совпадения SNI).
4. **Проверка портов:** на внешнем IP открыт только `443/tcp` (порты `22`, `80`, `1883`, `5432`, `8081`, `8088`, `8123` закрыты).
5. **Тест управления (живой дом):** скажи Яндекс Станции *«Алиса, включи свет в коридоре»* и *«Алиса, какая температура в спальне?»*, затем выключи свет с настенного выключателя/пульта — статус в приложении «Дом с Алисой» должен обновиться автоматически через callback.
6. **Проверка запрета на критичные устройства:** убедись, что в «Доме с Алисой» **нет** крана воды, сброса протечки, `V_OUT`, датчика газа и режима охраны.
