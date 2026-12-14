/*
 =============================================================================
  Info.js — только комментарии, без правил и устройств.

  Файлы в этом редакторе (/etc/wb-rules/):
    Light.js           — выключатели света (Вариант А; Input 5 у входа: long=leaving, double=home или всё выкл)
    Climate.js         — вытяжка в ванной по кнопке wb-mcm8_82/Input 1 (таймер 5 мин)
    HomeState.js       — статусы дома (home / leaving 20с / away) и контур охраны Security
    SecurityAlerts.js  — все системные/охранные уведомления -> Telegram Notifications (движение, протечка, газ, дверь, приточки, батарейки, фильтры)
    Ventilation.js     — раздельная автоскорость приточек по CO2 (Ventilation_auto: bed/kids)
    AirOut.js          — сцена «Проветрить» (5 мин: обе приточки turbo + вытяжка ванной)
    RadiatorSensors.js — публикация внешней температуры раз в 5 мин на SONOFF TRVZB
    TrashReminder.js   — напоминание о мусоре по геркону двери (зуммер 30с / alert 10 мин)
    NewYear.js         — сцена «С наступающим» (Ёлка .64, XiaomiSmartSocket, Гирлянда №2 .218, jingle_bells)
    BuzzerTest.js      — тестовые кнопки мелодий зуммера (20 мелодий)
    Info.js            — этот файл

  Почему часть кода НЕ в редакторе:
    У каждого файла правил свой sandbox. global.foo из Light.js не виден в HomeState.js.
    Общие функции — только через require() из /etc/wb-rules-modules/
    (веб-морда эту папку не показывает).

  Скрытые модули (SSH / git, не этот список):

    /etc/wb-rules-modules/sablab-lights.js
      require("sablab-lights")
      turnOffAllExcept(exceptions) — гасит все линии света, кроме одной или списка
      LIGHTS                       — список 9 реле света

    /etc/wb-rules-modules/sablab-climate.js
      require("sablab-climate")
      setHeatingMode("heat"|"off")             — три контура Zigbee (пол/стена)
      snapshotAndTurnOff / restoreFromSnapshot — снимок полов в PersistentStorage

    /etc/wb-rules-modules/sablab-ventilation.js
      require("sablab-ventilation")
      НАСТРОЙКИ: CO2_OFF_PPM=800, опрос 15 мин, стоп через 2 ч, День/Ночь, гистерезис 40 ppm, пауза 60 мин
      initMqttCache / applySpeedForUnit / recordManualSpeedChange / clearManualHold / formatUnitStatus
      startAwayPolicy / resumeAwayPolicy / stopAwayPolicy / restoreHomeState / setUnitPower / setUnitPreset / setUnitSpeed

    /etc/wb-rules-modules/sablab-buzzer.js
      require("sablab-buzzer")
      play(name, volume, options) / stop() — мелодии зуммера WB (arm, disarm, imperial, jingle_bells и др.)

  После правки модуля сохраните каждое правило, которое делает его require()
  (Light.js / HomeState.js / Ventilation.js / AirOut.js / TrashReminder.js / NewYear.js / BuzzerTest.js),
  иначе движок продолжит держать старую копию в памяти.

  Основные MQTT-топики:
    /devices/HomeState/controls/mode           ("home" | "leaving" | "away")
    /devices/HomeState/controls/changed_at
    /devices/Security/controls/state           ("disarmed" | "arming" | "armed_away" | "pending" | "triggered")
    /devices/Security/controls/armed           (1/0)
    /devices/Ventilation_auto/controls/bed_enabled | bed_status | kids_enabled | kids_status
    /devices/AirOut/controls/enabled | ends_at
    /devices/NewYear/controls/enabled
    /devices/DoorSensor/controls/contact       (геркон входной двери: false/0 = открыта)
    /devices/SabLabTasks/controls/trash_needed | trash_alert | front_door_open
    /devices/SecurityAlerts/controls/last_alert
    sablab/notifications/alert                 (JSON-алерты для Telegram Notifications, non-retained)
 =============================================================================
*/
