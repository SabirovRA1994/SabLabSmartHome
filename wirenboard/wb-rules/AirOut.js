// =============================================================================
// Сценарий «Проветрить» (AirOut): 5 минут интенсивного проветривания.
//
// При запуске (AirOut/enabled -> 1):
//   1) Сохраняет текущее состояние обеих приточек (Asp100Bedroom, Asp100Kids)
//      в PersistentStorage("sablab-airout").
//   2) Включает обе приточки (если были выключены) и переводит в режим turbo.
//   3) Включает вытяжку в ванной (wb-mwac-v2_33/Output K2 = 1).
//   4) Запускает таймер на 5 минут (публикует AirOut/ends_at в мс для UI).
//
// По истечении 5 минут или при ручной остановке (AirOut/enabled -> 0):
//   1) Выключает вытяжку в ванной (wb-mwac-v2_33/Output K2 = 0).
//   2) Восстанавливает обе приточки по снимку (выключает те, что были off;
//      возвращает preset и скорость тем, что работали), если дом не в away.
//
// Виртуальное устройство MQTT:
//   /devices/AirOut/controls/enabled   (1/0, запись в .../on)
//   /devices/AirOut/controls/ends_at   (unix ms окончания таймера, 0 когда выкл)
// =============================================================================

var scriptStartTime = new Date();
var sablabVent = require("sablab-ventilation");
sablabVent.initMqttCache();

var DURATION_MS = 5 * 60 * 1000; // 5 минут
var HOOD_CONTROL = "wb-mwac-v2_33/Output K2";
var store = new PersistentStorage("sablab-airout", { global: true });
var holdStore = new PersistentStorage("sablab-vent-hold", { global: true });

var airOutTimer = null;
var isRunning = false;

function isReady() {
  return (new Date() - scriptStartTime) > 5000;
}

function clearAirOutTimer() {
  if (airOutTimer) {
    try { clearTimeout(airOutTimer); } catch (e) {}
    airOutTimer = null;
  }
}

function publishUnitPower(device, on) {
  if (typeof sablabVent.setUnitPower === "function") {
    sablabVent.setUnitPower(device, on);
    return;
  }
  publish("/devices/" + device + "/controls/hvac_mode/on", on ? "heat" : "off", 1, false);
}

function publishUnitPreset(device, preset) {
  if (typeof sablabVent.setUnitPreset === "function") {
    sablabVent.setUnitPreset(device, preset);
    return;
  }
  publish("/devices/" + device + "/controls/preset/on", String(preset), 1, false);
}

function publishUnitSpeed(device, speed) {
  if (typeof sablabVent.setUnitSpeed === "function") {
    sablabVent.setUnitSpeed(device, speed);
    return;
  }
  // Отметка для Ventilation.js, чтобы возврат скорости не вешал 60-мин ручную паузу
  holdStore["auto_" + device] = JSON.stringify({
    speed: parseInt(speed, 10) || 0,
    at: Date.now()
  });
  publish("/devices/" + device + "/controls/fan_speed/on", String(speed), 1, false);
}

function isAwayMode() {
  try {
    return String(dev["HomeState/mode"] || "").trim().toLowerCase() === "away";
  } catch (e) {
    return false;
  }
}

function snapshotUnits() {
  var snap = {};
  sablabVent.UNITS.forEach(function (unit) {
    var hvac = String(sablabVent.readUnitControl(unit.device, "hvac_mode") || "").toLowerCase();
    var preset = String(sablabVent.readUnitControl(unit.device, "preset") || "").toLowerCase();
    var speed = parseInt(sablabVent.readUnitControl(unit.device, "fan_speed"), 10);
    snap[unit.device] = {
      hvac_mode: hvac === "off" ? "off" : "heat",
      preset: preset && preset !== "turbo" ? preset : "manual",
      fan_speed: !isNaN(speed) && speed >= 1 && speed <= 7 ? speed : 1
    };
  });
  store["snapshot"] = JSON.stringify(snap);
  log.info("AirOut: snapshot " + store["snapshot"]);
}

function restoreUnits() {
  if (isAwayMode()) {
    log.info("AirOut: дом в away — приточки оставляем политике HomeState");
    return;
  }
  var snap = {};
  try {
    if (store["snapshot"]) {
      snap = JSON.parse(store["snapshot"]);
    }
  } catch (e) {
    log.info("AirOut: ошибка чтения снимка, возвращаем manual/1");
  }

  sablabVent.UNITS.forEach(function (unit) {
    var rec = snap[unit.device] || { hvac_mode: "heat", preset: "manual", fan_speed: 1 };
    if (rec.hvac_mode === "off") {
      log.info("AirOut: restore " + unit.device + " -> off");
      publishUnitPower(unit.device, false);
      return;
    }
    var targetPreset = rec.preset && rec.preset !== "turbo" ? rec.preset : "manual";
    var targetSpeed = rec.fan_speed >= 1 && rec.fan_speed <= 7 ? rec.fan_speed : 1;
    log.info("AirOut: restore " + unit.device + " -> preset=" + targetPreset + " speed=" + targetSpeed);
    publishUnitPreset(unit.device, targetPreset);
    if (targetPreset === "manual") {
      setTimeout(function () {
        if (!isRunning && !isAwayMode()) {
          publishUnitSpeed(unit.device, targetSpeed);
        }
      }, 400);
    }
  });
}

function startAirOut() {
  if (isRunning) {
    return;
  }
  isRunning = true;
  clearAirOutTimer();
  snapshotUnits();

  var endsAt = Date.now() + DURATION_MS;
  store["active"] = "1";
  store["ends_at"] = String(endsAt);
  dev["AirOut/ends_at"] = endsAt;

  log.info("AirOut: старт на 5 минут (две приточки turbo + вытяжка ванной)");

  sablabVent.UNITS.forEach(function (unit) {
    var wasOff = String(sablabVent.readUnitControl(unit.device, "hvac_mode") || "").toLowerCase() === "off";
    if (wasOff) {
      publishUnitPower(unit.device, true);
      setTimeout(function () {
        if (isRunning) {
          publishUnitPreset(unit.device, "turbo");
        }
      }, 400);
    } else {
      publishUnitPreset(unit.device, "turbo");
    }
  });

  try {
    dev[HOOD_CONTROL] = true;
  } catch (e) {
    log.info("AirOut: не удалось включить вытяжку ванной: " + e);
  }

  airOutTimer = setTimeout(function () {
    stopAirOut("timer", true);
  }, DURATION_MS);
}

function stopAirOut(reason, restoreBreezers) {
  clearAirOutTimer();
  var wasActive = isRunning || store["active"] === "1";
  isRunning = false;
  store["active"] = "0";
  store["ends_at"] = "0";

  if (dev["AirOut/ends_at"] !== 0) {
    dev["AirOut/ends_at"] = 0;
  }
  if (dev["AirOut/enabled"]) {
    dev["AirOut/enabled"] = false;
  }

  if (!wasActive) {
    return;
  }

  log.info("AirOut: стоп (" + reason + ")");

  try {
    dev[HOOD_CONTROL] = false;
  } catch (e) {
    log.info("AirOut: не удалось выключить вытяжку ванной: " + e);
  }

  if (restoreBreezers) {
    restoreUnits();
  }
}

// Восстановление состояния после рестарта wb-rules
var savedActive = store["active"] === "1";
var savedEndsAt = Number(store["ends_at"]) || 0;
var initialEnabled = savedActive && savedEndsAt > Date.now();
if (initialEnabled) {
  isRunning = true;
}

defineVirtualDevice("AirOut", {
  title: "Проветривание",
  cells: {
    enabled: {
      title: "Проветрить (5 мин)",
      type: "switch",
      value: initialEnabled
    },
    ends_at: {
      title: "Окончание (ms)",
      type: "value",
      readonly: true,
      value: initialEnabled ? savedEndsAt : 0
    }
  }
});

if (savedActive) {
  var remainingMs = savedEndsAt - Date.now();
  if (remainingMs > 1000) {
    log.info("AirOut: продолжаем таймер после рестарта, осталось " + Math.round(remainingMs / 1000) + " с");
    airOutTimer = setTimeout(function () {
      stopAirOut("timer", true);
    }, remainingMs);
  } else {
    setTimeout(function () {
      stopAirOut("expired_after_restart", true);
    }, 6000);
  }
}

defineRule("AirOut_toggle", {
  whenChanged: "AirOut/enabled",
  then: function (newValue) {
    if (!isReady()) return;
    if (newValue) {
      startAirOut();
    } else if (isRunning || store["active"] === "1") {
      stopAirOut("manual", true);
    }
  }
});

defineRule("AirOut_cancel_on_away", {
  whenChanged: "HomeState/mode",
  then: function (newValue) {
    if (!isReady()) return;
    if (String(newValue || "").trim().toLowerCase() === "away" && (isRunning || store["active"] === "1")) {
      stopAirOut("away", false);
    }
  }
});
