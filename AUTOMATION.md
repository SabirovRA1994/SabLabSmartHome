# SabLab SmartHome — Автоматизация

Читаемые алгоритмы (не код). Полный справочник по всем выключателям, комнатам, нажатиям и зависимостям файлов `wirenboard/` — в [`SCENARIOS.md`](SCENARIOS.md).

Модули `/etc/wb-rules-modules/` в веб-редакторе WB **не видны**. Пороги и таблица скоростей живут в [`wirenboard/wb-rules-modules/sablab-ventilation.js`](wirenboard/wb-rules-modules/sablab-ventilation.js). Список скрытых файлов — правило `Info.js` на контроллере.

---

## Статус дома и охрана (`HomeState` / `Security`)

Управляется единым правилом [`wirenboard/wb-rules/HomeState.js`](wirenboard/wb-rules/HomeState.js) (заменило старые `Away.js` и `ArriveHome.js`). Состояния хранятся в `PersistentStorage` (`sablab-home-state`) и переживают рестарт `wb-rules` / перезагрузку контроллера.

### Виртуальные устройства MQTT

| Устройство / контрол | Топик MQTT | Значения |
| --- | --- | --- |
| `HomeState/mode` | `/devices/HomeState/controls/mode` (`.../on` для записи) | `home` · `night` · `leaving` · `away` |
| `HomeState/changed_at` | `/devices/HomeState/controls/changed_at` | timestamp (мс) |
| `Security/state` | `/devices/Security/controls/state` | `disarmed` · `arming` · `armed_away` *(резерв: `pending`, `triggered`)* |
| `Security/armed` | `/devices/Security/controls/armed` | `1` / `0` |

### Управление выключателем у входа (`wb-mcm8_82/Input 5` в `Light.js`)

| Нажатие | Действие |
| --- | --- |
| Одинарное (Single) | Вкл / выкл свет в коридоре (`wb-mr6cu_74/K3`) |
| Долгое (Long) | Перевод в `leaving` (задержка 20 с → `away` + охрана `armed_away`) |
| Двойное (Double) | Если охрана/`leaving` → перевод в `home`; если `home` или `night` → выкл весь свет без смены режима |

*(На проходном выключателе коридора `wb-mcm8_72/Input 4` двойное нажатие отключено.)*

### Матрица переходов

```mermaid
stateDiagram-v2
  [*] --> home
  home --> night: 00:00 (cron) / «Ночь» в пульте
  night --> home: 06:30 (cron) / «Ночь» в пульте
  home --> leaving: Long Input 5 / «Away» в пульте
  night --> leaving: Long Input 5 / «Away» в пульте
  leaving --> away: таймер 20 с
  leaving --> home: Double Input 5 / «Отменить»
  away --> home: Double Input 5 / «Я дома»
```

- **`night` (00:00–06:30 по расписанию или вручную в пульте):** без звука и без охраны; сохраняет снимок тёплых полов (`sablab-climate-night`) и выключает **пол в ванной** (`BathroomFloorHeating`) и **пол в коридоре** (`HallFloorHeating`), **стена в ванной** (`BathroomWallHeating`) остаётся включённой. Если вручную выключить `night` (перейти в `home`) после 00:00 — полы восстанавливаются и остаются включёнными до следующей полуночи. В 06:30 (чтобы разогрев полов попал в ночной тариф) режим `night` тихо завершается и возвращает полы по снимку.
- **`leaving` (20 с):** сразу гасится **весь свет (включая коридор)**; `Security/state = arming`.
- **`away`:** гасится свет коридора и выключается режим «С наступающим» (`NewYear/enabled = 0`); сохраняется снимок тёплых полов (`sablab-climate-away`, с учётом доночного снимка при уходе из `night`) и приточек (`sablab-vent-away`) в `PersistentStorage`; все 3 контура полов → `off`; приточки → политика CO₂ (`startAwayPolicy`); `Security/state = armed_away`.
- **`home`:** `Security/state = disarmed`; при выходе из `away` останавливаются таймеры приточек, тёплые полы и приточки восстанавливаются **строго по снимку**; при выходе из `night` тихо восстанавливаются пол в ванной и коридоре по ночному снимку.

---

## Приточка (Ballu ASP-100)

Две установки: **спальня** `Asp100Bedroom` (CO₂ MSW `wb-msw-v4_212`), **детская** `Asp100Kids` (CO₂ пока гостиная `wb-msw-v4_239`).

Команды: `hvac_mode` = `heat` (вкл) / `off` (выкл); дома ещё `preset=manual` и `fan_speed` 1–7.

Два режима, они **не работают одновременно**:

| Режим | Кто решает | Что делает |
| --- | --- | --- |
| Дома | `Ventilation.js`, если включён тумблер комнаты (`Ventilation_auto/bed_enabled` или `kids_enabled`) и `HomeState/mode != "away"` | Скорость по CO₂ **каждой** комнаты, пока пресет **ручной**. При `CO₂ ≤ 700 ppm` (`≤ 660` с гистерезисом 40 ppm) **выключает** приточку (`0`), а при росте `> 700 ppm` включает обратно. Выключенную **вручную** приточку, **турбо** и **обдув** авто не трогает. Пауза 60 мин при ручной смене скорости или ручном включении. Выключатели: `/devices/Ventilation_auto/controls/bed_enabled/on` и `kids_enabled/on` (`1`/`0`), тумблеры на карточках приточек в пульте. |
| Никого нет | `HomeState.js` → `startAwayPolicy` | Снимок уставок → нагрев воздуха в 0 → выключить обе приточки, когда CO₂ позволяет |

### Пороги (править в модуле)

| Константа | Сейчас | Смысл |
| --- | --- | --- |
| `CO2_OFF_PPM` | 800 | Ниже — при Away можно выключить |
| `AWAY_POLL_MS` | 15 мин | Повторная проверка, пока ppm высокий |
| `AWAY_MAX_MS` | 2 ч | Выключить в любом случае, опрос стоп |
| `HOME_PRESET` / `HOME_SPEED` | manual / 1 | Запасной вариант, если снимка нет |
| `AWAY_HEAT_SETPOINT` | 0 | Нагрев приточки, пока нас нет |
| снимок | PersistentStorage `sablab-vent-away` | Уставка °C, скорость, пресет каждой ASP до Away |

Скорость дома и зоны уведомлений UI (`frontend/src/alerts.ts`) — День `07:30–22:00` и Ночь `22:00–07:30` сейчас одинаковые для обкатки; гистерезис 40 ppm на понижение (выключение происходит при `≤ 660 ppm`, обратное включение при `> 700 ppm`), мин. пауза 3 мин, ручная пауза 60 мин отдельно на каждую приточку, выключенные вручную и `turbo` не трогает:

| CO₂ (ppm) | День (`07:30–22:00`) | Ночь (`22:00–07:30`) | Уведомление в UI (`!`) |
| --- | --- | --- | --- |
| ≤ 700 | 0 (Выкл) | 0 (Выкл) | Норма (нет) |
| 701 – 800 | 1 | 1 | Норма (нет) |
| 801 – 950 | 2 | 2 | Норма (нет) |
| 951 – 1100 | 3 | 3 | Жёлтое (`warn` ≥ 951) + `!` |
| 1101 – 1250 | 4 | 4 | Красное (`alarm` ≥ 1101) + `!` |
| > 1250 | 5 | 5 | Красное (`alarm` ≥ 1101) + `!` |

### Общая картина

```mermaid
flowchart TD
  co2[CO2_датчики] --> split{Away_включён?}
  split -->|да| awayPol[политика_Away]
  split -->|нет| homeGate{Ventilation_auto?}
  homeGate -->|нет| idle[ничего]
  homeGate -->|да| speedTbl[скорость_по_таблице_на_каждую_приточку]
  awayPol --> offFans[обе_приточки_off]
  arrive[снятие_Away] --> restore[вернуть_снимок_уставки_и_скорости]
```

### Дома: скорость по CO₂

Триггер: изменился любой из двух датчиков. Первые 5 с после загрузки правила — игнор.

```mermaid
flowchart TD
  chg[изменился_CO2] --> ready{прошло_5с_после_загрузки?}
  ready -->|нет| skip1[выход]
  ready -->|да| autoSw{Ventilation_auto_вкл?}
  autoSw -->|нет| skip2[выход]
  autoSw -->|да| awaySw{Away_вкл?}
  awaySw -->|да| skip3[выход_Away_сам]
  awaySw -->|нет| loop[для_каждой_приточки]
  loop --> preset{пресет_turbo_или_fan?}
  preset -->|да| skip4[не_трогать]
  preset -->|нет| ppm[прочитать_свой_CO2]
  ppm --> tbl[speedForPpm]
  tbl --> set[preset_manual_и_fan_speed_и_heat]
```

### Away: экономия

Старт: `HomeState/mode = "away"` (через 20 с после `leaving`). Сначала снимок `hvac_mode` / `temperature` / `fan_speed` / `preset` в PersistentStorage (живёт после рестарта wb-rules). Потом уставка нагрева → 0. Для полного выключения вентилятора берётся **максимум** двух датчиков.

```mermaid
flowchart TD
  startAway[старт_Away] --> snap[снимок_уставок_в_PersistentStorage]
  snap --> heat0[temperature_0_на_обеих]
  heat0 --> clearT[сбросить_таймеры]
  clearT --> check0[max_CO2]
  check0 --> low0{ppm_меньше_800?}
  low0 -->|да| offNow[выкл_обе_приточки]
  offNow --> done1[таймеров_нет]
  low0 -->|нет| poll[каждые_15_мин]
  low0 -->|нет| hard[таймер_2_часа]
  poll --> checkP[max_CO2]
  checkP --> lowP{ppm_меньше_800?}
  lowP -->|да| offPoll[выкл_обе]
  offPoll --> stopT[стоп_опрос_и_2ч]
  lowP -->|нет| waitMore[ждём_следующий_опрос]
  hard --> offHard[выкл_обе_даже_если_CO2_высокий]
  offHard --> stopT2[стоп_опрос]
```

Возвращение (`HomeState/mode = "home"` — двойной клик по выключателю коридора `Input 5` или кнопка «Я дома» в пульте): остановить опрос → охрана `disarmed` → тёплые полы и приточки восстанавливаются строго по снимку из `PersistentStorage`.

---

## Напоминание о мусоре (входная дверь + Яндекс Станции + iPad + Telegram)

Состояние «надо вынести мусор» хранится в PostgreSQL (`trash_state`) и зеркалируется в MQTT-топик Wiren Board `/devices/SabLabTasks/controls/trash_needed` (`1`/`0`).

- **Включение/сброс**: в 1 касание на iPad-панели или кнопкой в Telegram-топике «Мусор».
- **Триггер**: открытие герконового датчика входной двери (`/devices/DoorSensor/controls/contact` = `false`/`0` → зеркалируется в `/devices/SabLabTasks/controls/front_door_open` = `1`), пока `trash_needed=1` и `HomeState/mode != "away"` (чтобы не напоминать при возвращении домой).
- **Защита от шума**: cooldown 10 минут; тихие часы 23:00–07:00 (голосовое оповещение не включается).
- **Реакция** (`SabLabTasks/trash_alert` = `1`):
  1. **Home Assistant** (`homeassistant/packages/trash_reminder_mqtt.yaml`) проговаривает напоминание на Яндекс Станциях (кухня Мини + гостиная Макс).
  2. **Настенный iPad** показывает яркий баннер «Захвати мусор!» + короткий звуковой сигнал и кнопки «Вынес ✓» / «Позже».
  3. **Companion Bot** через 90 секунд шлёт в Telegram вопрос «Выходил из дома — мусор захватил?» с кнопками `[Да, вынес]` / `[Нет, ещё стоит]`.

---

## Файлы

| Где смотреть | Что |
| --- | --- |
| Редактор WB: `HomeState.js`, `SecurityAlerts.js`, `Light.js`, `Ventilation.js`, `RadiatorSensors.js`, `TrashReminder.js`, `NewYear.js`, `AirOut.js` | Статусы дома/охраны, алерты, выключатели, климат, мусор, сцены |
| Редактор WB: `Info.js` | Оглавление скрытых модулей |
| Этот репозиторий: `wirenboard/wb-rules-modules/sablab-climate.js` | Снимок и управление тёплыми полами |
| Этот репозиторий: `wirenboard/wb-rules-modules/sablab-ventilation.js` | Пороги, таблица, таймеры приточек |
| Этот репозиторий: `wirenboard/wb-rules/TrashReminder.js` | Логика напоминания о мусоре и входной двери |
| Этот репозиторий: `homeassistant/packages/trash_reminder_mqtt.yaml` | Оповещение на Яндекс Станции (кухня Мини, гостиная Макс) + мост геркона |
