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
Caddy на sablab-srv (alice.sablab.uk, Let's Encrypt)
        │  Белый список путей → 127.0.0.1:8123; всё остальное → 404
        ▼
Home Assistant (:8123, yandex_smart_home + wb_mqtt_entities)
        ├──► Wiren Board MQTT (192.168.1.200:1883) → свет, вытяжка, полы, радиаторы, сцены, датчики
        ├──► ASP-100 LAN (UDP 41122)               → приточки в спальне и детской
        └──► Xiaomi Home                           → робот-пылесос Roborock, увлажнитель Smartmi
```

### Почему прямой Caddy (`DNS only`), а не Cloudflare Tunnel
На `sablab-srv` уже работает нативный **Caddy** на портах `:80/:443` с автоматическим выпуском сертификатов Let's Encrypt. Для `alice.sablab.uk` используется `A`-запись в Cloudflare в режиме **DNS only (серое облачко)** на белый статический IP сервера:
- облако Яндекса из РФ ходит напрямую без риска блокировок/DPI Cloudflare;
- `home.sablab.uk` (веб-пульт) и его cookie-авторизация никак не затрагиваются;
- наружу открыты только маршруты API/OAuth Яндекса, а админка HA (`/`), REST API (`/api/*`) и PostgreSQL закрыты (`404`).

### Открытые маршруты на `alice.sablab.uk`
| Маршрут | Назначение | Режим |
| --- | --- | --- |
| `/api/yandex_smart_home`, `/api/yandex_smart_home/*` | Webhook/API Яндекс Умного дома | Постоянно |
| `/auth/token` | Выдача и обновление OAuth-токенов | Постоянно |
| `/auth/authorize`, `/auth/providers`, `/auth/login_flow*`, `/frontend_latest/*`, `/static/*`, `/manifest.json` | Страница входа HA для связки аккаунтов | Обязательно при первичной привязке; после привязки блок `@ha_oauth_login` можно закомментировать |
| Всё остальное (`/*`) | Админка HA, Lovelace, остальные API | **Закрыто (`404`)** |

## 2. Проброшенные устройства и ограничения безопасности

Конфигурация живёт в двух пакетах (без секретов, полностью в git):
- `homeassistant/packages/wb_mqtt_entities.yaml` — сущности Wiren Board MQTT в HA.
- `homeassistant/packages/yandex_smart_home.yaml` — белый список `filter.include_entities` и русские имена/комнаты `entity_config`.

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

> **Запрещено к пробросу (`AGENTS.md`):** кран подачи воды (`water-valve`), `leakage-mode`, `leakage-reset`, `v-out`, газосигнализатор (`wb-modbus-1-0`), охрана (`HomeState` / `Security`) и сигнализация шлюза `lumi_ru_*` **не включены** ни в `wb_mqtt_entities.yaml`, ни в `yandex_smart_home.yaml`.

## 3. Пошаговая настройка

### Шаг 1. DNS и Caddy на `sablab-srv`
1. В панели Cloudflare (домен `sablab.uk`) создай запись:
   - Тип: **`A`**
   - Имя: **`alice`** (`alice.sablab.uk`)
   - Значение: белый статический IP `sablab-srv`
   - Проксирование: **выключено (`DNS only` / серое облачко)**
2. Убедись, что на роутере порты `80/tcp` и `443/tcp` проброшены на `sablab-srv` (`192.168.1.202`) — для `home.sablab.uk` в Caddy они уже работают.
3. Добавь блок из `deploy/debian/caddy-alice.Caddyfile.example` в конец `/etc/caddy/Caddyfile` на `sablab-srv` и перезагрузи Caddy:
   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

### Шаг 2. Выкатка кода на `sablab-srv`
После мержа PR `dev` → `main` на сервере:
```bash
cd /opt/sablab
git fetch && git checkout main && git pull
sudo bash deploy/debian/up.sh
docker restart homeassistant
```
Скрипт `deploy/debian/install-ha-components.sh` автоматически:
- скачает `dmitry-k/yandex_smart_home` в `/opt/homeassistant/config/custom_components/yandex_smart_home`;
- скопирует `wb_mqtt_entities.yaml` и `yandex_smart_home.yaml` в `/opt/homeassistant/config/packages/`;
- добавит `http: use_x_forwarded_for: true` + `trusted_proxies` (`127.0.0.1`, `::1`) в `/opt/homeassistant/config/configuration.yaml`, если блока `http:` ещё нет.

### Шаг 3. Навык в Яндекс Диалогах (`dialogs.yandex.ru/developer`)
1. Открой [dialogs.yandex.ru/developer](https://dialogs.yandex.ru/developer/) → **Создать диалог → Умный дом**.
2. В разделе **Настройки → Backend**:
   - **Endpoint URL:** `https://alice.sablab.uk/api/yandex_smart_home`
   - Тип доступа: **Приватный** (достаточно для личного дома без модерации, работает сразу после сохранения черновика).
3. В разделе **Настройки → Связка аккаунтов (Account Linking)**:
   - **Идентификатор приложения (Client ID):** `https://social.yandex.net/` *(обязательно со слэшем в конце!)*
   - **Секрет приложения (Client Secret):** произвольная непустая строка (например `sablab-ha-oauth`)
   - **URL авторизации:** `https://alice.sablab.uk/auth/authorize`
   - **URL для получения токена:** `https://alice.sablab.uk/auth/token`
   - **URL для обновления токена:** `https://alice.sablab.uk/auth/token`
   - **Scope (права доступа):** оставить пустым
4. Сохрани навык, открой вкладку **Тестирование** (или сохрани в черновике) и скопируй **Skill ID** (UUID из адресной строки навыка `.../skills/<SKILL_ID>/...`).
5. Для **двусторонней синхронизации состояний (Callback)** получи OAuth-токен Яндекса по инструкции `dmitry-k/yandex_smart_home` (через `oauth.yandex.ru` для навыка Диалогов) — он понадобится на следующем шаге.

### Шаг 4. Добавление интеграции в Home Assistant (Config Flow)
1. Открой Home Assistant в LAN (`http://192.168.1.202:8123`).
2. **Настройки → Устройства и службы → Добавить интеграцию → Yandex Smart Home**.
3. Выбери тип подключения: **Прямое подключение (Direct)**.
4. Укажи **Skill ID** и **OAuth-токен** из Шага 3 (данные сохраняются в `/opt/homeassistant/config/.storage`, не в git; при бэкапе попадают в `/opt/sablab-secrets` через `backup-secrets.sh`).
5. В параметрах интеграции убедись, что используется фильтрация из YAML (`homeassistant/packages/yandex_smart_home.yaml`).

### Шаг 5. Привязка в «Доме с Алисой» и очистка дублей
1. В приложении **«Дом с Алисой»** отключи старые облачные связки, устройства которых теперь идут через HA (**Hommyn**, **Xiaomi Home**), оставив только две нативные Яндекс Станции.
2. Нажми **`+` → Устройство умного дома →** найди свой приватный навык (в списке производителей в самом низу или через поиск по названию навыка) → **Привязать к Яндексу**.
3. Авторизуйся своей учёткой Home Assistant на открывшейся форме `alice.sablab.uk/auth/authorize`.
4. Нажми **Обновить список устройств** — появятся 24 устройства, уже разложенные по комнатам.
5. *(Опционально)* После успешной привязки можно закомментировать блок `@ha_oauth_login` в `/etc/caddy/Caddyfile` и выполнить `sudo systemctl reload caddy` — снаружи останутся открытыми только `/api/yandex_smart_home/*` и `/auth/token`.

## 4. Чек-лист проверки работоспособности

1. **Админка HA закрыта снаружи (ожидается `404`):**
   ```bash
   curl -i https://alice.sablab.uk/
   curl -i https://alice.sablab.uk/api/states
   ```
2. **Healthcheck эндпоинта Yandex Smart Home (ожидается `200 OK`):**
   ```bash
   curl -i https://alice.sablab.uk/api/yandex_smart_home/v1.0
   ```
3. **OAuth-форма открывается (до закрытия `@ha_oauth_login`, ожидается `200` / `302`):**
   ```bash
   curl -I "https://alice.sablab.uk/auth/authorize?client_id=https://social.yandex.net/&redirect_uri=https://social.yandex.net/broker/redirect&response_type=code"
   ```
4. **Проверка сущностей WB в HA:** в `http://192.168.1.202:8123` → *Инструменты разработчика → Состояния* убедись, что `light.wb_kitchen`, `climate.wb_floor_bath`, `sensor.wb_bedroom_temperature` имеют реальные значения (не `unknown`/`unavailable`).
5. **Тест управления (живой дом!):** скажи Яндекс Станции *«Алиса, включи свет в коридоре»* и *«Алиса, какая температура в спальне?»* — свет должен щёлкнуть за ~1–2 с, а изменение статуса со стены (выключатель WB или пульт SabLab) должно отображаться в приложении «Дом с Алисой» через callback.
6. **Проверка запрета на критичные устройства:** убедись, что в «Доме с Алисой» **нет** крана воды, сброса протечки, `V_OUT`, датчика газа и режима охраны.
