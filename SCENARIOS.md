# SabLab SmartHome — Справочник выключателей, сценариев и автоматизаций

Единый документ по всем правилам Wiren Board (`/etc/wb-rules/`, `/etc/wb-rules-modules/` и папка `wirenboard/` в репозитории): какая кнопка что делает, как устроены режимы дома и какие правила на что влияют.

---

## 1. Выключатели по комнатам (свет и управление)

Источник: [`wirenboard/wb-rules/Light.js`](wirenboard/wb-rules/Light.js), вытяжка — `Climate.js` на контроллере Wiren Board.

> Все правила имеют защиту `isReady()` (5 секунд после сохранения/перезапуска скрипта события игнорируются, чтобы реле не щёлкали при старте).

| Комната | Выключатель / вход | Одинарное нажатие (Single) | Двойное нажатие (Double) | Долгое нажатие (Long) |
| --- | --- | --- | --- | --- |
| **Коридор (у входа-выхода)** | `wb-mcm8_82 / Input 5` *(основной)* | Вкл / выкл свет коридора (`wb-mr6cu_74/K3`) | Если стоит охрана / `leaving` → **Я дома / Снять охрану** (`home`; при снятии `away` включает **свет коридора `K3`**). Если дома/ночь → **выкл весь свет** без охраны | **Уход из дома** → `HomeState/mode = "leaving"` (сразу гасит весь свет, через 20 с `away` + охрана + экономия) |
| **Коридор (проходной)** | `wb-mcm8_72 / Input 4` | Вкл / выкл свет коридора (`wb-mr6cu_74/K3`) | *Свободно* | Выключить **весь свет** в квартире *(статус дома не меняет)* |
| **Спальня (основной + у кровати)** | `wb-mcm8_72 / Input 5`, `Input 1` | Если горит основной (`K6`) или бра (`K4`) → гасит **оба**. Иначе включает **оба** (`K6` + `K4`) | Вкл / выкл **Бра (`K4`)** отдельно | Выключить **весь свет** в квартире *(удобно перед сном)* |
| **Гостиная** | `wb-mcm8_82 / Input 7` | Вкл / выкл свет гостиной (`wb-mr6cu_168/K6`) | *Свободно* | Выключить весь свет, **кроме гостиной** (`K6`) |
| **Детская** | `wb-mcm8_72 / Input 8` | Вкл / выкл свет детской (`wb-mr6cu_168/K5`) | *Свободно* | Выключить весь свет, **кроме детской** (`K5`) |
| **Кухня** | `wb-mcm8_82 / Input 8` | Если горит стол (`K1`) или РЗ (`K2`) → гасит **обе** и отключает **вытяжку кухни** (`KitchenHood/off`). Иначе включает **рабочую зону (`K2`)** | Если горит РЗ (`K2`) → включает **Стол (`K1`)** и гасит РЗ. Иначе переключает Стол (`K1`, при выключении последнего света также отключает вытяжку) | Выключить весь свет, **кроме кухни** (`K1`, `K2`) |
| **Ванная (проводной)** | `wb-mcm8_82 / Input 3` | Если зеркало (`K3`) включено → гасит и основной (`K2`), и зеркало (`K3`). Иначе включает зеркало (`K3`) | Вкл / выкл основной свет ванной (`wb-mr6cu_168/K2`) | Выключить весь свет, **кроме ванной** (`K2`, `K3`) |
| **Ванная (Zigbee-кнопка)** | `zigbee2mqtt/Button3` | Вкл / выкл зеркало (`wb-mr6cu_168/K3`) | Вкл / выкл основной свет ванной (`wb-mr6cu_168/K2`) | *Не используется* |
| **Ванная (вытяжка)** | `wb-mcm8_82 / Input 1` *(`Climate.js`)* | Вкл вытяжку (`wb-mwac-v2_33/Output K2`) на **5 минут** с автовыключением; повторное нажатие выключает сразу | *Не используется* | *Не используется* |

### Соответствие реле света (`sablab-lights.js`)

| Реле Wiren Board | ID в Command API | Линия освещения |
| --- | --- | --- |
| `wb-mr6cu_74/K1` | `kitchen` | Кухня — основной свет (стол) |
| `wb-mr6cu_74/K2` | `kitchen-rz` | Кухня — рабочая зона (РЗ) |
| `wb-mr6cu_74/K3` | `corridor` | Коридор |
| `wb-mr6cu_74/K4` | `bedroom-sconce` | Спальня — бра |
| `wb-mr6cu_74/K6` | `bedroom` | Спальня — основной свет |
| `wb-mr6cu_168/K2` | `bathroom` | Ванная — основной свет |
| `wb-mr6cu_168/K3` | `bathroom-mirror` | Ванная — зеркало |
| `wb-mr6cu_168/K5` | `kids` | Детская |
| `wb-mr6cu_168/K6` | `living` | Гостиная |

---

## 2. Статус дома и контур охраны (`HomeState.js`)

Файл: [`wirenboard/wb-rules/HomeState.js`](wirenboard/wb-rules/HomeState.js)  
Хранилище: `PersistentStorage("sablab-home-state")` — **состояние переживает перезапуск `wb-rules` и ребут контроллера** без ложных переключений.

### Виртуальные устройства MQTT
- **`HomeState/mode`** (`/devices/HomeState/controls/mode`, запись в `.../on`): `home` · `night` · `leaving` · `away`
- **`HomeState/changed_at`** (`/devices/HomeState/controls/changed_at`): метка времени последней смены (мс)
- **`Security/state`** (`/devices/Security/controls/state`, запись в `.../on`): `disarmed` · `arming` · `armed_away` *(резерв под будущую охрану: `pending`, `triggered`)*
- **`Security/armed`** (`/devices/Security/controls/armed`): `1` (под охраной) / `0` (снята)

### Как работают переходы

```mermaid
stateDiagram-v2
  [*] --> home
  home --> night: 00:00 (cron) / «Ночь» в пульте
  night --> home: 06:30 (cron) / «Ночь» в пульте
  home --> leaving: Long Input 5 / «Away» в пульте
  night --> leaving: Long Input 5 / «Away» в пульте
  leaving --> away: Автоматически через 20 сек
  leaving --> home: Double Input 5 / «Отменить уход»
  away --> home: Double Input 5 / «Я дома» в пульте
```

| Режим | Что делает автоматически | Что НЕ трогает |
| --- | --- | --- |
| **`night`** *(ночь, 00:00–06:30)* | 1. Включается автоматически в `00:00` (если дом в `home`) или вручную кнопкой **«Ночь»** в пульте.<br>2. Сохраняет снимок (`sablab-climate-night`) и выключает **пол в ванной** (`BathroomFloorHeating`) и **пол в коридоре** (`HallFloorHeating`).<br>3. В `06:30` (ещё по ночному тарифу для разогрева полов) или при ручном выключении переходит в `home` и возвращает полы по снимку (без звука). | **Стену в ванной** (`BathroomWallHeating`), свет, охрану (`disarmed`), приточки, «С наступающим». |
| **`leaving`** *(20 секунд)* | 1. Ставит `Security/state = arming`.<br>2. Сразу гасит **весь свет в квартире, включая коридор** (чёткий визуальный сигнал, что уход запущен).<br>3. Запускает таймер 20 с до перехода в `away`. | Полы, приточки, звуковые оповещения о мусоре. |
| **`away`** *(никого нет)* | 1. Ставит `Security/state = armed_away` (`armed = 1`).<br>2. Гасит **весь свет** (включая коридор) и выключает режим **«С наступающим»** (`NewYear/enabled = 0`, ёлка + гирлянды).<br>3. Сохраняет снимок тёплых полов (`sablab-climate-away`, при уходе из `night` сохраняет доночное состояние полов) и выключает все 3 контура.<br>4. Сохраняет снимок приточек (`sablab-vent-away`), ставит уставку нагрева `0 °C`, выключает приточки сразу при `max CO₂ < 800 ppm` или раз в 15 мин / максимум через 2 ч. | Кран воды, газ, холодильник и силовые цепи. |
| **`home`** *(дома)* | 1. Ставит `Security/state = disarmed` (`armed = 0`), отменяет таймер `leaving`.<br>2. Если выход был из `away`: останавливает таймеры приточек, восстанавливает все тёплые полы и приточки **строго по сохранённому снимку**.<br>3. Если выход был из `night`: тихо восстанавливает пол в ванной и пол в коридоре по ночному снимку.<br>4. Если была отмена `leaving`: климат не трогает (если уход запускался из `night` — возвращает ночные полы). | Свет не включает (включается вручную выключателем). |

> **Важно:** если забыть снять `away` двойным кликом при возвращении, дом остаётся в режиме `away` (полы и приточки выключены). При нажатии Long Press на `Input 5` в уже активном `away` весь свет всё равно погаснет, а сохранённые снимки климата не перезапишутся.

### Системные и охранные уведомления ([`wirenboard/wb-rules/SecurityAlerts.js`](wirenboard/wb-rules/SecurityAlerts.js))

Все алерты собраны в **одном** правиле `SecurityAlerts.js`, хранят метки времени в одном компактном `PersistentStorage("sablab-alerts")` и публикуются не-retained JSON в общий MQTT-топик `sablab/notifications/alert` → `companion-bot` доставляет их в Telegram-топик **Notifications** (`TELEGRAM_TOPIC_NOTIFICATIONS_ID`):

| Событие | Источник | Условие и защита от спама |
| --- | --- | --- |
| **Движение в `away`** | `wb-msw-v4_212/Max Motion` (Спальня), `wb-msw-v4_239/Max Motion` (Гостиная) | `HomeState=away` / `armed_away`, `Max Motion ≥ 150`, пауза 15 с после входа в `away`, cooldown 3 мин на комнату |
| **Протечка воды** | `wb-mwac-v2_33` (`Leakage Mode`, `Input F4`, `Input F5`), `LeakSensorBathRoom`, `LeakSensorKitchen` | Мгновенно, без тихих часов, cooldown 5 мин + уведомление при сбросе `Leakage Mode` |
| **Газ** | `wb-modbus-1-0` (`Порог Превышен`, `Неисправность`) | Мгновенно, без тихих часов (игнорирует `-1`), прикладывает `CO` и `CH` |
| **Дверь не закрыта** | `DoorSensor/contact` (`false`/`0`) | Открыта **> 4 мин** → алерт + тихое подтверждение при закрытии |
| **Отвал приточки** | `Asp100Bedroom/online`, `Asp100Kids/online` (через `trackMqtt`) | `online = 0` дольше **5 мин** → алерт; при возвращении `online = 1` → «снова на связи» |
| **Батарейки Zigbee** | 10 датчиков (`DoorSensor`, `LeakSensor*`, 3×`TRVZB`, `Button1..3`, `Double switch`) | Проверка в `11:00` (`< 15%`), напоминание не чаще раза в **7 дней** на устройство |
| **Регламент фильтров** | `PersistentStorage("sablab-alerts")` | Проверка в `11:00`: раз в **60 дней** (2 месяца) — почистить фильтры приточек |
| **Ручной тест** | Кнопка `SecurityAlerts/test_motion_alert` на WB | Отправляет тестовое уведомление в Telegram без выхода из дома |

---

## 3. Климат, тёплые полы и приточки

### 3.1. Тёплые полы ([`wirenboard/wb-rules-modules/sablab-climate.js`](wirenboard/wb-rules-modules/sablab-climate.js))
Три контура Zigbee:
- `BathroomFloorHeating` (пол в ванной)
- `BathroomWallHeating` (стена в ванной)
- `HallFloorHeating` (пол в коридоре)

Функции модуля (вызываются из `HomeState.js`):
- `snapshotAndTurnOff()` — сохраняет текущее состояние (`heat` / `off`) каждого контура в `PersistentStorage("sablab-climate-away")` и отправляет `{"system_mode":"off"}` в `zigbee2mqtt/<name>/set`.
- `restoreFromSnapshot()` — возвращает `{"system_mode":"heat"}` только для тех контуров, которые были `heat` до ухода.
- `setHeatingMode(mode)` — принудительно выставляет `heat` или `off` на все 3 контура.

### 3.2. Приточки Ballu ASP-100 ([`wirenboard/wb-rules-modules/sablab-ventilation.js`](wirenboard/wb-rules-modules/sablab-ventilation.js) и [`Ventilation.js`](wirenboard/wb-rules/Ventilation.js))

Две установки (мост через Home Assistant `homeassistant/packages/asp100_mqtt.yaml`):
- **Спальня:** `Asp100Bedroom` ← датчик CO₂ `wb-msw-v4_212/CO2`
- **Детская:** `Asp100Kids` ← датчик CO₂ `wb-msw-v4_239/CO2` *(пока гостиная)*

| Параметр | Значение | Смысл |
| --- | --- | --- |
| `CO2_OFF_PPM` | `800` | Порог, ниже которого в `away` обе приточки выключаются |
| `AWAY_POLL_MS` | `15 мин` | Интервал проверки CO₂, пока в `away` ppm ≥ 800 |
| `AWAY_MAX_MS` | `2 ч` | Жёсткий таймаут: выключить приточки в `away` в любом случае |
| `AWAY_HEAT_SETPOINT` | `0 °C` | Уставка нагрева воздуха, пока проветривается в `away` |
| `SNAPSHOT_STORE` | `sablab-vent-away` | Снимок `hvac_mode`, `temperature`, `fan_speed`, `preset` в `PersistentStorage` |

**Автоскорость дома (`Ventilation.js`):**
- **Статус на контроллере:** **Активен** — раздельные тумблеры прямо на карточках приточек в UI:
  - Спальня: `/devices/Ventilation_auto/controls/bed_enabled` и `bed_status`
  - Детская: `/devices/Ventilation_auto/controls/kids_enabled` и `kids_status`
- **Карты скоростей и зоны уведомлений UI (`frontend/src/alerts.ts`):**
  *(Две карты оставлены для дальнейшей тонкой настройки; сейчас дневная `07:30–22:00` совпадает с ночной `22:00–07:30`.)*

  | CO₂ (ppm) | День (`07:30–22:00`) | Ночь (`22:00–07:30`) | Уведомление в UI (значок `!` и подсветка CO₂) |
  | --- | --- | --- | --- |
  | `≤ 800` | **1** | **1** | Норма (уведомлений нет) |
  | `801 – 950` | **2** | **2** | Норма (уведомлений нет) |
  | `951 – 1100` | **3** | **3** | Жёлтое предупреждение (`warn` ≥ 951 ppm) + `!` |
  | `1101 – 1250` | **4** | **4** | Красная тревога (`alarm` ≥ 1101 ppm) + `!` |
  | `> 1250` | **5** | **5** | Красная тревога (`alarm` ≥ 1101 ppm) + `!` |

- **Анти-дребезг:** гистерезис **40 ppm** на понижение + минимум **3 минуты** между переключениями одной приточки; если скорость уже нужная, команды не шлются.
- **Уважает ручное управление:**
  - Выключенную приточку (`hvac_mode = off`) автоматика **не включает**.
  - Пресеты **`turbo`** (встроенный таймер приточки ~15 мин) и **`fan`** автоматика **не трогает**.
  - Ручная смена скорости ставит именно **эту** приточку на паузу на **60 минут** (хранится в `PersistentStorage("sablab-vent-hold")`), после чего автоуправление возвращается само.
  - Повторное включение «Авто по CO₂» на карточке приточки сбрасывает паузу этой приточки и немедленно применяет нужную скорость.
  - В режиме `HomeState/mode = "away"` правило молчит (работает политика Away; снимок читается напрямую из MQTT через `trackMqtt`, без подстановки `20 °C`).

### 3.3. Термоголовки радиаторов SONOFF TRVZB ([`wirenboard/wb-rules/RadiatorSensors.js`](wirenboard/wb-rules/RadiatorSensors.js))

Каждые **5 минут** правило читает внешние комнатные датчики температуры (`5..45 °C`, округление до `0.1 °C`) и отправляет `{"external_temperature_input": <°C>}` в `zigbee2mqtt/<Valve>/set`. Режим `temperature_sensor_select` (`internal` / `external`) скрипт не меняет — переключается вручную в Zigbee2MQTT.

| Термоголовка (SONOFF TRVZB) | Источник температуры | Примечание |
| --- | --- | --- |
| `BedroomThermostaticValve` (Спальня) | `wb-msw-v4_212/Temperature` (Спальня) | Публикуется раз в 5 мин |
| `ChildroomThermostaticValve` (Детская) | `wb-msw-v4_239/Temperature` (Гостиная) | Публикуется раз в 5 мин |
| `KitchenThermostaticValve` (Кухня) | Встроенный датчик (`internal`) | Правилом не затрагивается |

### 3.4. Вытяжка ванной (`Climate.js`)
Файл: [`wirenboard/wb-rules/Climate.js`](wirenboard/wb-rules/Climate.js)
- Проводная кнопка `wb-mcm8_82 / Input 1 Single Press` включает реле `wb-mwac-v2_33/Output K2` на 5 минут с автоотключением (повторное нажатие выключает досрочно и сбрасывает таймер).

---

## 4. Входная дверь и напоминание о мусоре (`TrashReminder.js`)

Файл: [`wirenboard/wb-rules/TrashReminder.js`](wirenboard/wb-rules/TrashReminder.js)  
Хранилище: `PersistentStorage("sablab-tasks")`

- **Физический датчик:** Zigbee-геркон `DoorSensor` (`lumi.sensor_magnet`), топик `/devices/DoorSensor/controls/contact` (`false` / `0` = дверь открыта, `true` / `1` = закрыта).
- **Зеркало:** правило `TrashReminder_physical_reed` транслирует геркон в `/devices/SabLabTasks/controls/front_door_open` (`1` = открыта, `0` = закрыта).
- **Условия срабатывания при открытии двери (`front_door_open` → `1`):**
  1. Включён флаг `SabLabTasks/trash_needed = 1` (ставится в SabLab Remote или Telegram-топике «Мусор»).
  2. `HomeState/mode != "away"` (при возвращении домой не срабатывает).
  3. Не тихие часы (`23:00–07:00`).
  4. Раздельный cooldown (оба сбрасываются при `trash_needed = 0`):
     - **Зуммер WB (`imperial`, 15%):** не чаще раза в **30 секунд**.
     - **Импульс `SabLabTasks/trash_alert` (`1` на 15 сек):** не чаще раза в **10 минут**.
- **Подписчики на `trash_alert = 1`:**
  - Home Assistant (`homeassistant/packages/trash_reminder_mqtt.yaml`) → TTS на Яндекс Станции (кухня Мини + гостиная Макс).
  - SabLab Remote (iPad) → всплывающий баннер + сигнал.
  - Companion Bot (`backend/companion-bot/app/mqtt_watcher.py`) → через 90 сек вопрос в Telegram «Мусор захватил?».

---

## 5. Сцены: «С наступающим» (`NewYear.js`) и «Проветрить» (`AirOut.js`)

### 5.1. «С наступающим» (`NewYear.js`)

Файл: [`wirenboard/wb-rules/NewYear.js`](wirenboard/wb-rules/NewYear.js)  
Виртуальное устройство MQTT: `/devices/NewYear/controls/enabled` (`1` / `0`, хранится в `PersistentStorage("sablab-newyear")`).  
Управление: модалка **«Сценарии»** в блоке «Статус дома» на главном экране пульта (`new-year` в `command-api`). При переходе дома в `away` (`HomeState.js`) автоматически выключается (обратно при `home` не включается).

| Устройство | Протокол / адрес | Действие при Вкл / Выкл |
| --- | --- | --- |
| **Ёлка** | Tasmota HTTP `http://192.168.1.61/` *(пример, задаётся в `sablab-local.js`)* | `cm?cmnd=Power%20On` / `Power%20Off` |
| **Гирлянда на кухне** | Zigbee `XiaomiSmartSocket` (`lumi.plug`) | `zigbee2mqtt/XiaomiSmartSocket/set` → `{"state":"ON"|"OFF"}` |
| **Гирлянда №2** | Tasmota HTTP `http://192.168.1.62/` *(пример)* | `cm?cmnd=Power%20On` / `Power%20Off` *(если не в сети — тихий таймаут 2 с)* |

### 5.2. «Проветрить» (`AirOut.js`)

Файл: [`wirenboard/wb-rules/AirOut.js`](wirenboard/wb-rules/AirOut.js)  
Виртуальное устройство MQTT: `/devices/AirOut/controls/enabled` (`1` / `0`, запись в `.../on`) и `/devices/AirOut/controls/ends_at` (unix ms окончания таймера, `0` когда выкл).  
Хранилище: `PersistentStorage("sablab-airout")` — таймер и снимок переживают рестарт `wb-rules`.  
Управление: модалка **«Сценарии»** в блоке «Статус дома» (`air-out` в `command-api`).

- **Старт (`enabled = 1`):** сохраняет текущее состояние `Asp100Bedroom` и `Asp100Kids` (`hvac_mode`, `preset`, `fan_speed`), переводит обе приточки в **`turbo`** (предварительно включив, если какая-то была выключена), включает вытяжку в ванной (`wb-mwac-v2_33/Output K2 = 1`) и запускает таймер на **5 минут**.
- **Завершение (через 5 минут или досрочно `enabled = 0`):** выключает вытяжку в ванной (`Output K2 = 0`) и возвращает обе приточки к сохранённому снимку (выключенные — обратно в `off`, работавшие — к прежнему режиму/скорости без постановки ручной паузы `Ventilation.js`). При переходе дома в `away` сценарий автоматически отменяется и выключает вытяжку ванной.

---

## 6. Звуковые сигналы зуммера Wiren Board ([`sablab-buzzer.js`](wirenboard/wb-rules-modules/sablab-buzzer.js))

Громкость для всех сценариев: **`15%`**.

| Сценарий | Когда звучит | Мелодия |
| --- | --- | --- |
| **Установка охраны (`leaving` / `away`)** | Запуск ухода (`HomeState.js`) | `arm` (№1 — восходящий) |
| **Снятие охраны (`home`)** | Возврат домой или отмена ухода (`HomeState.js`) | `disarm` (№2 — нисходящий) |
| **Напоминание о мусоре** | Открытие двери при `trash_needed=1` (`TrashReminder.js`, вне тихих часов 23:00–07:00) | `imperial` (№11 — Имперский марш) |
| **Режим «С наступающим»** | Включение (`NewYear/enabled = 1`, `NewYear.js`; в режиме «Ночь» и при выключении — тишина) | `jingle_bells` (№10 — Jingle Bells) |

*(Для проверки и подбора мелодий в WB есть тестовое устройство `BuzzerTest` из `BuzzerTest.js`.)*

---

## 7. Сводная карта файлов `wirenboard/` и зависимостей

```mermaid
flowchart LR
  IN5["Выключатель у входа<br/>wb-mcm8_82/Input 5"] --> LIGHT["Light.js"]
  DOOR["Геркон двери<br/>DoorSensor/contact"] --> TRASH["TrashReminder.js"]
  UI["SabLab Remote / Command API"] --> HS["HomeState.js<br/>(HomeState + Security)"]
  LIGHT -->|"Long: leaving<br/>Double: home"| HS
  HS -->|"Свет комнат / всё"| MLIGHTS["mod: sablab-lights.js"]
  HS -->|"Снимок + полы off/heat"| MCLIMATE["mod: sablab-climate.js"]
  HS -->|"Снимок + CO2 политика"| MVENT["mod: sablab-ventilation.js"]
  HS -.->|"mode != away"| TRASH
  HS -.->|"mode != away"| VENT["Ventilation.js"]
  VENT --> MVENT
  TRASH -->|"trash_alert=1"| HA["HA: Яндекс TTS"]
  TRASH -->|"trash_alert=1"| BOT["Telegram Companion Bot"]
  TRASH -->|"trash_alert=1"| UI
```

| Файл | Где лежит на WB | Статус на WB | Зависит от | Чем управляет |
| --- | --- | --- | --- | --- |
| [`HomeState.js`](wirenboard/wb-rules/HomeState.js) | `/etc/wb-rules/` | **Активен** | `sablab-lights`, `sablab-climate`, `sablab-ventilation`, MQTT | `HomeState`, `Security`, свет, полы, приточки, `NewYear` |
| [`SecurityAlerts.js`](wirenboard/wb-rules/SecurityAlerts.js) | `/etc/wb-rules/` | **Активен** | `HomeState/mode`, `Security/state`, `wb-msw-v4_212/239` | `SecurityAlerts`, MQTT `sablab/notifications/alert` → Telegram Notifications |
| [`Light.js`](wirenboard/wb-rules/Light.js) | `/etc/wb-rules/` | **Активен** | `sablab-lights`, `wb-mcm8_72/82`, `Button3` | 9 реле света (`wb-mr6cu_74/168`), `HomeState/mode` |
| [`TrashReminder.js`](wirenboard/wb-rules/TrashReminder.js) | `/etc/wb-rules/` | **Активен** | `DoorSensor/contact`, `HomeState/mode` | `SabLabTasks` (`front_door_open`, `trash_alert`, `trash_needed`) |
| [`Ventilation.js`](wirenboard/wb-rules/Ventilation.js) | `/etc/wb-rules/` | **Активен** | `sablab-ventilation`, CO₂ MSW, `HomeState/mode` | `Ventilation_auto` (`bed`/`kids`), скорость `Asp100Bedroom`/`Asp100Kids` |
| [`RadiatorSensors.js`](wirenboard/wb-rules/RadiatorSensors.js) | `/etc/wb-rules/` | **Активен** | `wb-msw-v4_212/Temperature`, `wb-msw-v4_239/Temperature` | `external_temperature_input` для `BedroomThermostaticValve` и `ChildroomThermostaticValve` |
| [`NewYear.js`](wirenboard/wb-rules/NewYear.js) | `/etc/wb-rules/` | **Активен** | `HomeState/mode`, UI `new-year` | Ёлка (Tasmota), `XiaomiSmartSocket`, Гирлянда №2 (Tasmota) |
| [`AirOut.js`](wirenboard/wb-rules/AirOut.js) | `/etc/wb-rules/` | **Активен** | `sablab-ventilation`, `HomeState/mode`, UI `air-out` | `AirOut` (`enabled`, `ends_at`), обе ASP-100 (`turbo`), вытяжка ванной (`Output K2`, 5 мин) |
| [`Climate.js`](wirenboard/wb-rules/Climate.js) | `/etc/wb-rules/` | **Активен** | `wb-mcm8_82/Input 1` | Вытяжка ванной (`wb-mwac-v2_33/Output K2`, таймер 5 мин) |
| [`BuzzerTest.js`](wirenboard/wb-rules/BuzzerTest.js) | `/etc/wb-rules/` | Тест | `sablab-buzzer` | Кнопки проверки 20 мелодий зуммера WB (`BuzzerTest`) |
| [`Info.js`](wirenboard/wb-rules/Info.js) | `/etc/wb-rules/` | Справка | — | Только комментарии |
| [`sablab-lights.js`](wirenboard/wb-rules-modules/sablab-lights.js) | `/etc/wb-rules-modules/` | Модуль | — | Список 9 ламп и `turnOffAllExcept()` |
| [`sablab-climate.js`](wirenboard/wb-rules-modules/sablab-climate.js) | `/etc/wb-rules-modules/` | Модуль | `PersistentStorage` | 3 контура тёплых полов (снимок / выкл / восстановление с паузой 2 с и до 3 повторов) |
| [`sablab-ventilation.js`](wirenboard/wb-rules-modules/sablab-ventilation.js) | `/etc/wb-rules-modules/` | Модуль | `PersistentStorage`, CO₂ MSW | 2 приточки ASP-100 (снимок, экономия `away`, автоскорость) |
| [`sablab-buzzer.js`](wirenboard/wb-rules-modules/sablab-buzzer.js) | `/etc/wb-rules-modules/` | Модуль | — | Плеер 20 коротких мелодий встроенного зуммера WB |

---

## 8. Расписание и таймер робота-пылесоса (Roborock S5 Max)

Собственный планировщик в **Command API** (`VacuumScheduleService`) с хранением расписаний в **PostgreSQL** (`vacuum_schedules`, миграция `V7__vacuum_schedules.sql`):

- **Два типа записей:** регулярные расписания (время по МСК + дни недели `Пн..Вс`) и одноразовые таймеры (на конкретное время/дату или «через N минут», которые автоматически выключаются после срабатывания).
- **Условия безопасности перед стартом:** автозапуск отправляет `start` в `/devices/RoborockS5Max/controls/command/on` **только** если пылесос находится на базе (`docked` / `charging`) и заряд батареи `≥ 20%`. При невыполнении условий запуск пропускается без отправки команды, а причина (`skipped_not_docked`, `skipped_low_battery`, `skipped_offline`) сохраняется в `last_run_detail` и видна в интерфейсе.
- **Защита от дублей и опозданий:** слот `YYYY-MM-DDTHH:MM` гарантирует не более одного запуска в минуту даже при рестарте контейнера; одноразовые таймеры, просроченные более чем на 2 минуты (например, при выключенном сервере), помечаются `missed` и не стартуют внезапно позже.
- **Управление:**
  - Пульт **SabLab Remote** → карточка «Пылесос» (быстрые кнопки `+30 мин`, `+1 ч`, `+2 ч`, форма расписания, вкл/выкл и удаление).
  - **Telegram Companion Bot** → команда `/vacuum` (инлайн-кнопки) или естественные текстовые/голосовые команды: *«запусти пылесос через 30 минут»*, *«запусти пылесос завтра в 11:00»*, *«запускай пылесос по будням в 10:00»*, *«покажи расписание пылесоса»*, *«отмени таймер пылесоса»*.
  - Голосовая кнопка на пульте также поддерживает эти фразы через `/api/v1/voice`.
