// =============================================================================
// Напоминание о выносе мусора при открытии входной двери.
//
// Геркон входной двери: Zigbee DoorSensor (/devices/DoorSensor/controls/contact),
// false / 0 = дверь открыта, true / 1 = закрыта.
//
// Топики MQTT (виртуальное устройство SabLabTasks):
//   /devices/SabLabTasks/controls/trash_needed     (1/0, хранится в PersistentStorage)
//   /devices/SabLabTasks/controls/trash_alert      (импульс 1 на 15с → HA Яндекс Станции + iPad + Telegram)
//   /devices/SabLabTasks/controls/front_door_open  (1/0, зеркало геркона входной двери)
//   /devices/SabLabTasks/controls/test_door_pulse  (кнопка ручного теста — обходит away/тихие часы/cooldown)
//
// Звук и антиспам (вне тихих часов 23:00–07:00 и не в режиме HomeState=away):
//   - Зуммер WB (мелодия imperial, громкость 15%): cooldown 30 с
//   - Импульс trash_alert (Telegram / Яндекс Станции / UI): cooldown 10 мин
// =============================================================================

var scriptStartTime = new Date();
var store = new PersistentStorage("sablab-tasks", { global: true });
var sablabBuzzer = require("sablab-buzzer");
var BUZZER_VOLUME = 15;

// --- Настройка герконового датчика входной двери ---
var DOOR_SENSOR_CONTROL = "DoorSensor/contact"; // Zigbee геркон на WB (/devices/DoorSensor/controls/contact)
var DOOR_OPEN_VALUE = false;      // для Zigbee contact: false / 0 = открыта; true / 1 = закрыта

function isDoorOpenValue(val) {
  if (val === null || val === undefined) {
    return false;
  }
  if (DOOR_OPEN_VALUE === false) {
    if (val === false || val === 0) return true;
    var s = String(val).trim().toLowerCase();
    return s === "false" || s === "0";
  }
  return (val === DOOR_OPEN_VALUE) || (String(val).trim().toLowerCase() === String(DOOR_OPEN_VALUE).trim().toLowerCase());
}

// --- Защита от спама и тихие часы ---
var ALERT_COOLDOWN_MS = 10 * 60 * 1000; // Telegram / Яндекс Станции / UI: не чаще раза в 10 минут
var BUZZER_COOLDOWN_MS = 30 * 1000;     // Зуммер WB: не чаще раза в 30 секунд
var ALERT_PULSE_MS = 15 * 1000;         // длительность импульса trash_alert
var QUIET_START_HOUR = 23;              // 23:00
var QUIET_END_HOUR = 7;                 // 07:00

var lastAlertMs = 0;
var lastBuzzerMs = 0;
var alertResetTimer = null;

function isReady() {
  return (new Date() - scriptStartTime) > 5000;
}

function isQuietHours() {
  var h = (new Date()).getHours();
  if (QUIET_START_HOUR > QUIET_END_HOUR) {
    return h >= QUIET_START_HOUR || h < QUIET_END_HOUR;
  }
  return h >= QUIET_START_HOUR && h < QUIET_END_HOUR;
}

var initialDoorOpen = false;
if (DOOR_SENSOR_CONTROL && DOOR_SENSOR_CONTROL.length > 0) {
  try {
    initialDoorOpen = isDoorOpenValue(dev[DOOR_SENSOR_CONTROL]);
  } catch (e) {}
}

defineVirtualDevice("SabLabTasks", {
  title: "Задачи дома (SabLab)",
  cells: {
    trash_needed: {
      title: "Надо вынести мусор",
      type: "switch",
      value: Boolean(store["trash_needed"])
    },
    trash_alert: {
      title: "Сигнал: вынести мусор",
      type: "switch",
      value: false
    },
    front_door_open: {
      title: "Входная дверь открыта",
      type: "switch",
      value: initialDoorOpen
    },
    test_door_pulse: {
      title: "Тест срабатывания двери",
      type: "pushbutton"
    }
  }
});

function pulseTrashAlert(isTest) {
  if (!dev["SabLabTasks/trash_needed"]) {
    log.info("TrashReminder: trash_needed=0, игнор");
    return;
  }

  var allowAlert = true;
  var allowBuzzer = true;

  if (!isTest) {
    if (dev["HomeState/mode"] === "away") {
      log.info("TrashReminder: режим HomeState=away (возвращение домой), не напоминаем");
      return;
    }
    if (isQuietHours()) {
      log.info("TrashReminder: тихие часы, сигнал пропущен");
      return;
    }
    var now = Date.now();
    allowAlert = !lastAlertMs || (now - lastAlertMs) >= ALERT_COOLDOWN_MS;
    allowBuzzer = !lastBuzzerMs || (now - lastBuzzerMs) >= BUZZER_COOLDOWN_MS;
    if (!allowAlert && !allowBuzzer) {
      log.info("TrashReminder: cooldown активен (alert и buzzer), пропуск");
      return;
    }
    if (allowAlert) {
      lastAlertMs = now;
    }
    if (allowBuzzer) {
      lastBuzzerMs = now;
    }
  }

  if (allowBuzzer) {
    sablabBuzzer.play("imperial", BUZZER_VOLUME);
  }

  if (allowAlert) {
    log.info("TrashReminder: тревога! Напоминаем про мусор (test=" + Boolean(isTest) + ")");
    dev["SabLabTasks/trash_alert"] = true;

    if (alertResetTimer) {
      clearTimeout(alertResetTimer);
    }
    alertResetTimer = setTimeout(function () {
      dev["SabLabTasks/trash_alert"] = false;
      alertResetTimer = null;
    }, ALERT_PULSE_MS);
  } else {
    log.info("TrashReminder: повторный сигнал зуммера (alert в cooldown 10 мин)");
  }
}

// Сохраняем состояние trash_needed в PersistentStorage
defineRule("TrashReminder_persist", {
  whenChanged: "SabLabTasks/trash_needed",
  then: function (newValue) {
    store["trash_needed"] = Boolean(newValue);
    if (!newValue) {
      dev["SabLabTasks/trash_alert"] = false;
      lastAlertMs = 0;
      lastBuzzerMs = 0;
    }
  }
});

// Триггер по виртуальному зеркалу двери
defineRule("TrashReminder_door_mirror", {
  whenChanged: "SabLabTasks/front_door_open",
  then: function (newValue) {
    if (!isReady()) return;
    if (!newValue) return;
    pulseTrashAlert(false);
  }
});

// Тестовая кнопка (ручная проверка зуммера, iPad, Яндекс Станций и Telegram)
defineRule("TrashReminder_test_pulse", {
  whenChanged: "SabLabTasks/test_door_pulse",
  then: function () {
    if (!isReady()) return;
    if (!dev["SabLabTasks/trash_needed"]) {
      dev["SabLabTasks/trash_needed"] = true;
    }
    pulseTrashAlert(true);
  }
});

// Прямая привязка физического геркона на Wiren Board / Zigbee2MQTT (если задан DOOR_SENSOR_CONTROL)
if (DOOR_SENSOR_CONTROL && DOOR_SENSOR_CONTROL.length > 0) {
  defineRule("TrashReminder_physical_reed", {
    whenChanged: DOOR_SENSOR_CONTROL,
    then: function (newValue) {
      var opened = isDoorOpenValue(newValue);
      if (Boolean(dev["SabLabTasks/front_door_open"]) !== opened) {
        dev["SabLabTasks/front_door_open"] = opened;
      }
    }
  });
}
