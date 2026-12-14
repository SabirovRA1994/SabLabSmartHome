// =============================================================================
// Единый центр уведомлений (SecurityAlerts.js) -> MQTT -> Telegram Notifications.
//
// Все системные и охранные алерты собраны в ОДНОМ файле правил, с ОДНИМ
// компактным PersistentStorage("sablab-alerts") и ОДНИМ общим не-retained
// MQTT-топиком "sablab/notifications/alert" (без раздувания виртуальных устройств).
//
// Что отслеживается:
//   1) Охрана: движение в away (wb-msw-v4_212 / 239 Max Motion >= 150)
//   2) Протечка: wb-mwac-v2_33 (Leakage Mode, F4, F5) + LeakSensorBathRoom/Kitchen
//   3) Газ: wb-modbus-1-0 (Порог Превышен / Неисправность, игнор -1)
//   4) Входная дверь открыта > 4 мин (DoorSensor/contact) + закрытие после алерта
//   5) Отвал приточки: Спальня > 5 мин (кулдаун 1 ч), Детская > 30 мин (кулдаун 4 ч, слабый Wi-Fi);
//      возврат в сеть после 3 мин стабильного онлайна (без звука); ночью 23:00–08:00 без звука
//   6) Низкий заряд батареек Zigbee (< 15%, проверка в 11:00, не чаще раза в 7 дней)
//   7) Регламент: чистка фильтров приточки раз в 60 дней (проверка в 11:00)
// =============================================================================

var scriptStartTime = new Date();
var store = new PersistentStorage("sablab-alerts", { global: true });

var NOTIFICATIONS_TOPIC = "sablab/notifications/alert";

// --- ПОРОГИ И ТАЙМИНГИ -------------------------------------------------------

var MOTION_THRESHOLD = 150;                    // фон wb-msw-v4 ~10–25, человек 150+
var AWAY_GRACE_MS = 15 * 1000;                 // 15 с после входа в away
var MOTION_COOLDOWN_MS = 3 * 60 * 1000;        // 3 мин на комнату

var SAFETY_COOLDOWN_MS = 5 * 60 * 1000;          // 5 мин на повтор протечки/газа
var DOOR_OPEN_ALERT_MS = 4 * 60 * 1000;          // 4 мин (дверь не закрыта)
var BREEZER_ONLINE_CONFIRM_MS = 3 * 60 * 1000;   // 3 мин стабильного онлайна для подтверждения возврата
var QUIET_HOURS_START = 23;                      // тихие часы для некритичных уведомлений: 23:00–08:00
var QUIET_HOURS_END = 8;

var BATTERY_LOW_PCT = 15;                      // < 15%
var BATTERY_REMIND_MS = 7 * 24 * 3600 * 1000;  // не чаще раза в 7 дней на устройство
var FILTER_MAINT_DAYS = 60;                    // раз в 2 месяца (60 дней)
var FILTER_MAINT_MS = FILTER_MAINT_DAYS * 24 * 3600 * 1000;

var MOTION_SENSORS = [
  { key: "bedroom", room: "Спальня", device: "wb-msw-v4_212", cell: "wb-msw-v4_212/Max Motion" },
  { key: "living", room: "Гостиная", device: "wb-msw-v4_239", cell: "wb-msw-v4_239/Max Motion" }
];

var LEAK_SOURCES = [
  { key: "mwac_mode", title: "Контроллер воды (Leakage Mode)", cell: "wb-mwac-v2_33/Leakage Mode" },
  { key: "wired_bath", title: "Ванная (проводной F4)", cell: "wb-mwac-v2_33/Input F4" },
  { key: "wired_kitchen", title: "Кухня (проводной F5)", cell: "wb-mwac-v2_33/Input F5" },
  { key: "zigbee_bath", title: "Ванная (беспроводной)", cell: "LeakSensorBathRoom/water_leak" },
  { key: "zigbee_kitchen", title: "Кухня (беспроводной)", cell: "LeakSensorKitchen/water_leak" }
];

var BREEZER_UNITS = [
  {
    key: "bed",
    title: "Спальня",
    device: "Asp100Bedroom",
    offlineDelayMs: 5 * 60 * 1000,             // 5 мин непрерывного оффлайна
    cooldownMs: 60 * 60 * 1000                 // не чаще раза в 1 час
  },
  {
    key: "kids",
    title: "Детская",
    device: "Asp100Kids",
    offlineDelayMs: 30 * 60 * 1000,            // 30 мин непрерывного оффлайна (слабый Wi-Fi)
    cooldownMs: 4 * 60 * 60 * 1000             // не чаще раза в 4 часа
  }
];

var ZIGBEE_BATTERY_DEVICES = [
  { device: "DoorSensor", title: "Геркон входной двери" },
  { device: "LeakSensorBathRoom", title: "Датчик протечки (Ванная)" },
  { device: "LeakSensorKitchen", title: "Датчик протечки (Кухня)" },
  { device: "BedroomThermostaticValve", title: "Термоголовка (Спальня)" },
  { device: "ChildroomThermostaticValve", title: "Термоголовка (Детская)" },
  { device: "KitchenThermostaticValve", title: "Термоголовка (Кухня)" },
  { device: "Button1", title: "Кнопка Button1" },
  { device: "Button2", title: "Кнопка Button2" },
  { device: "Button3", title: "Кнопка зеркала (Ванная)" },
  { device: "Double switch", title: "Двойная кнопка" }
];

var DOOR_CONTACT_CELL = "DoorSensor/contact";

// --- СОСТОЯНИЕ В ПАМЯТИ ------------------------------------------------------

var lastMotionAlert = {};
var lastSafetyAlert = {};
var doorOpenTimer = null;
var doorAlertSent = false;
var breezerOfflineTimers = {};
var breezerOnlineTimers = {};
var breezerCurrentState = {};
var breezerReportedOffline = {};

// Инициализируем дату последнего регламента фильтра при первом запуске (без мгновенного спама)
if (!Number(store["maint_breezer_filter_ms"])) {
  store["maint_breezer_filter_ms"] = Date.now();
}

function isReady() {
  return (new Date() - scriptStartTime) > 5000;
}

function isQuietHours() {
  var hour = new Date().getHours();
  return hour >= QUIET_HOURS_START || hour < QUIET_HOURS_END;
}

// Строгая проверка активного флага (игнорирует -1, 0, false, пустую строку)
function isActiveFlag(val) {
  if (val === true || val === 1) return true;
  if (val === false || val === 0 || val === -1 || val === null || val === undefined) return false;
  var s = String(val).trim().toLowerCase();
  return s === "1" || s === "true" || s === "on";
}

function isDoorOpen(val) {
  if (val === false || val === 0) return true;
  if (val === null || val === undefined) return false;
  var s = String(val).trim().toLowerCase();
  return s === "false" || s === "0";
}

function isSecurityArmed() {
  return (
    dev["HomeState/mode"] === "away" ||
    dev["Security/state"] === "armed_away"
  );
}

defineVirtualDevice("SecurityAlerts", {
  title: "Уведомления дома",
  cells: {
    last_alert: {
      title: "Последнее уведомление",
      type: "text",
      readonly: true,
      value: ""
    },
    test_motion_alert: {
      title: "Тест уведомления (Telegram)",
      type: "pushbutton"
    }
  }
});

function sendAlert(payload) {
  // retain = false — чтобы при рестарте companion-bot старые алерты не дублировались
  publish(NOTIFICATIONS_TOPIC, JSON.stringify(payload), 1, false);
  var msg = String(payload.message || payload.type || "");
  dev["SecurityAlerts/last_alert"] = msg;
  log.info("SecurityAlerts [" + payload.type + "]: " + msg);
}

// --- 1. ДВИЖЕНИЕ В РЕЖИМЕ ОХРАНЫ (AWAY) --------------------------------------

MOTION_SENSORS.forEach(function (sensor) {
  defineRule("SecurityAlerts_motion_" + sensor.key, {
    whenChanged: sensor.cell,
    then: function (newValue) {
      if (!isReady()) return;
      if (!isSecurityArmed()) return;

      var val = parseFloat(newValue);
      if (isNaN(val) || val < MOTION_THRESHOLD) return;

      var now = Date.now();
      var changedAt = Number(dev["HomeState/changed_at"]) || 0;
      if (changedAt && (now - changedAt) < AWAY_GRACE_MS) {
        log.info("SecurityAlerts: движение сразу после входа в away, пропуск (" + sensor.room + "=" + val + ")");
        return;
      }

      var prev = lastMotionAlert[sensor.key] || 0;
      if (prev && (now - prev) < MOTION_COOLDOWN_MS) return;

      lastMotionAlert[sensor.key] = now;
      var rounded = Math.round(val);
      sendAlert({
        type: "security_motion",
        room: sensor.room,
        sensor: sensor.device,
        value: rounded,
        message: "Дом в режиме охраны, но есть движение: " + sensor.room + " (уровень " + rounded + ")"
      });
    }
  });
});

defineRule("SecurityAlerts_reset_on_home", {
  whenChanged: "HomeState/mode",
  then: function (newValue) {
    if (String(newValue) === "home") {
      lastMotionAlert = {};
    }
  }
});

// --- 2. ПРОТЕЧКА ВОДЫ (без тихих часов) --------------------------------------

LEAK_SOURCES.forEach(function (src) {
  defineRule("SecurityAlerts_leak_" + src.key, {
    whenChanged: src.cell,
    then: function (newValue) {
      if (!isReady()) return;
      if (isActiveFlag(newValue)) {
        var now = Date.now();
        var prev = lastSafetyAlert["leak_" + src.key] || 0;
        if (prev && (now - prev) < SAFETY_COOLDOWN_MS) return;
        lastSafetyAlert["leak_" + src.key] = now;
        sendAlert({
          type: "leak",
          source: src.title,
          message: "Протечка воды! Датчик: " + src.title
        });
      } else {
        if (lastSafetyAlert["leak_" + src.key]) {
          lastSafetyAlert["leak_" + src.key] = 0;
          if (src.key === "mwac_mode") {
            sendAlert({
              type: "leak_cleared",
              source: src.title,
              message: "Режим протечки сброшен (вода в норме)"
            });
          }
        }
      }
    }
  });
});

// --- 3. ГАЗ (превышение порога и неисправность, игнорируем -1) ---------------

defineRule("SecurityAlerts_gas_threshold", {
  whenChanged: "wb-modbus-1-0/Состояние: Порог Превышен",
  then: function (newValue) {
    if (!isReady()) return;
    if (isActiveFlag(newValue)) {
      var now = Date.now();
      var prev = lastSafetyAlert["gas_threshold"] || 0;
      if (prev && (now - prev) < SAFETY_COOLDOWN_MS) return;
      lastSafetyAlert["gas_threshold"] = now;
      var co = dev["wb-modbus-1-0/CO (угарный газ)"];
      var ch = dev["wb-modbus-1-0/CH (метан)"];
      sendAlert({
        type: "gas_alarm",
        co: co,
        ch: ch,
        message: "ТРЕВОГА ГАЗ! Превышен порог (CO=" + co + ", CH=" + ch + ")"
      });
    } else {
      lastSafetyAlert["gas_threshold"] = 0;
    }
  }
});

defineRule("SecurityAlerts_gas_fault", {
  whenChanged: "wb-modbus-1-0/Состояние: Неисправность",
  then: function (newValue) {
    if (!isReady()) return;
    if (isActiveFlag(newValue)) {
      var now = Date.now();
      var prev = lastSafetyAlert["gas_fault"] || 0;
      if (prev && (now - prev) < SAFETY_COOLDOWN_MS) return;
      lastSafetyAlert["gas_fault"] = now;
      sendAlert({
        type: "gas_fault",
        message: "Неисправность датчика газа (wb-modbus-1-0)"
      });
    } else {
      lastSafetyAlert["gas_fault"] = 0;
    }
  }
});

// --- 4. ВХОДНАЯ ДВЕРЬ НЕ ЗАКРЫТА > 4 МИНУТ -----------------------------------

function cancelDoorTimer() {
  if (doorOpenTimer) {
    try { clearTimeout(doorOpenTimer); } catch (e) {}
    doorOpenTimer = null;
  }
}

defineRule("SecurityAlerts_door_left_open", {
  whenChanged: DOOR_CONTACT_CELL,
  then: function (newValue) {
    if (!isReady()) return;
    if (isDoorOpen(newValue)) {
      cancelDoorTimer();
      doorOpenTimer = setTimeout(function () {
        doorOpenTimer = null;
        if (isDoorOpen(dev[DOOR_CONTACT_CELL])) {
          doorAlertSent = true;
          sendAlert({
            type: "door_left_open",
            minutes: Math.round(DOOR_OPEN_ALERT_MS / 60000),
            message: "Входная дверь открыта уже " + Math.round(DOOR_OPEN_ALERT_MS / 60000) + " мин — проверьте, закрыта ли она"
          });
        }
      }, DOOR_OPEN_ALERT_MS);
    } else {
      cancelDoorTimer();
      if (doorAlertSent) {
        doorAlertSent = false;
        sendAlert({
          type: "door_closed",
          message: "Входная дверь закрыта"
        });
      }
    }
  }
});

// --- 5. ОТВАЛ ПРИТОЧКИ (С АНТИФЛАПОМ И КУЛДАУНОМ) И ВОЗВРАТ В СЕТЬ -----------
// Слушаем через trackMqtt, т.к. HA публикует online без WB /meta/type.

function cancelBreezerTimer(map, key) {
  if (map[key]) {
    try { clearTimeout(map[key]); } catch (e) {}
    map[key] = null;
  }
}

BREEZER_UNITS.forEach(function (unit) {
  var topic = "/devices/" + unit.device + "/controls/online";
  var storeKey = "breezer_offline_alert_ms_" + unit.key;
  var delayMin = Math.round(unit.offlineDelayMs / 60000);

  trackMqtt(topic, function (message) {
    if (!isReady() || !message) return;
    var val = String(message.value || "").trim();
    if (val !== "0" && val !== "1") return;
    breezerCurrentState[unit.key] = val;

    if (val === "0") {
      // Отменяем ожидание подтверждения стабильного онлайна — связь снова пропала
      cancelBreezerTimer(breezerOnlineTimers, unit.key);

      if (breezerReportedOffline[unit.key] || breezerOfflineTimers[unit.key]) {
        return;
      }
      breezerOfflineTimers[unit.key] = setTimeout(function () {
        breezerOfflineTimers[unit.key] = null;
        if (breezerCurrentState[unit.key] !== "0") {
          return;
        }
        var now = Date.now();
        var lastSent = Number(store[storeKey]) || 0;
        if (lastSent && (now - lastSent) < unit.cooldownMs) {
          log.info("SecurityAlerts: пропуск отвала приточки «" + unit.title + "» (кулдаун)");
          return;
        }
        store[storeKey] = now;
        breezerReportedOffline[unit.key] = true;
        sendAlert({
          type: "breezer_offline",
          room: unit.title,
          device: unit.device,
          minutes: delayMin,
          silent: isQuietHours(),
          message: "Приточка («" + unit.title + "») не на связи с HA уже " + delayMin + " мин"
        });
      }, unit.offlineDelayMs);
    } else if (val === "1") {
      if (breezerOnlineTimers[unit.key]) {
        return;
      }
      // Ждём 3 мин стабильного онлайна, чтобы краткий пинг при слабом Wi-Fi не вызывал спам
      breezerOnlineTimers[unit.key] = setTimeout(function () {
        breezerOnlineTimers[unit.key] = null;
        if (breezerCurrentState[unit.key] !== "1") {
          return;
        }
        cancelBreezerTimer(breezerOfflineTimers, unit.key);
        if (breezerReportedOffline[unit.key]) {
          breezerReportedOffline[unit.key] = false;
          sendAlert({
            type: "breezer_online",
            room: unit.title,
            device: unit.device,
            silent: true,
            message: "Приточка («" + unit.title + "») снова на связи"
          });
        }
      }, BREEZER_ONLINE_CONFIRM_MS);
    }
  });
});

// --- 6 & 7. ЕЖЕДНЕВНАЯ ПРОВЕРКА В 11:00 (БАТАРЕЙКИ < 15% + ФИЛЬТРЫ 60 ДНЕЙ) --

function checkZigbeeBatteries() {
  var now = Date.now();
  ZIGBEE_BATTERY_DEVICES.forEach(function (item) {
    var raw = dev[item.device + "/battery"];
    var pct = parseFloat(raw);
    if (isNaN(pct) || pct <= 0 || pct >= BATTERY_LOW_PCT) {
      return;
    }
    var storeKey = "bat_" + item.device;
    var lastSent = Number(store[storeKey]) || 0;
    if (lastSent && (now - lastSent) < BATTERY_REMIND_MS) {
      return;
    }
    store[storeKey] = now;
    sendAlert({
      type: "battery_low",
      device: item.device,
      title: item.title,
      battery: Math.round(pct),
      message: "Низкий заряд батарейки (" + Math.round(pct) + "%): " + item.title
    });
  });
}

function checkMaintenanceSchedule() {
  var now = Date.now();
  var lastFilterMs = Number(store["maint_breezer_filter_ms"]) || 0;
  if (!lastFilterMs) {
    store["maint_breezer_filter_ms"] = now;
    return;
  }
  if ((now - lastFilterMs) >= FILTER_MAINT_MS) {
    store["maint_breezer_filter_ms"] = now;
    sendAlert({
      type: "maintenance",
      task: "breezer_filter",
      days: FILTER_MAINT_DAYS,
      message: "Регламент (раз в 2 месяца): пора почистить фильтры приточек (Спальня и Детская)"
    });
  }
}

defineRule("SecurityAlerts_daily_11am", {
  when: cron("0 0 11 * *"),
  then: function () {
    checkZigbeeBatteries();
    checkMaintenanceSchedule();
  }
});

// --- КНОПКА РУЧНОГО ТЕСТА ----------------------------------------------------

defineRule("SecurityAlerts_test_btn", {
  whenChanged: "SecurityAlerts/test_motion_alert",
  then: function () {
    if (!isReady()) return;
    sendAlert({
      type: "security_motion",
      test: true,
      room: MOTION_SENSORS[0].room,
      sensor: MOTION_SENSORS[0].device,
      value: MOTION_THRESHOLD + 50,
      message: "[ТЕСТ] Дом в режиме охраны, но есть движение: " + MOTION_SENSORS[0].room
    });
  }
});
