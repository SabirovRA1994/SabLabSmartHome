// =============================================================================
// Автоматизация приточек по CO2 — раздельно для Спальни и Детской.
//
// Виртуальное устройство Ventilation_auto:
//   - bed_enabled / bed_status   (Спальня: Asp100Bedroom ← CO2 спальни)
//   - kids_enabled / kids_status (Детская: Asp100Kids ← CO2 гостиной)
//
// Логика:
//   - Две карты (День 07:30–22:00 / Ночь 22:00–07:30, сейчас одинаковые для обкатки).
//   - При CO2 <= 700 ppm (<= 660 с гистерезисом 40 ppm) автоматика выключает приточку (0),
//     а при росте > 700 ppm включает обратно на скорость 1.
//   - Гистерезис 40 ppm на понижение + мин. интервал 3 мин (без дребезга).
//   - Выключенные РУКАМИ приточки (off) автоматика НЕ включает.
//   - Пресеты turbo (встроенный таймер ~15 мин) и fan не трогает.
//   - Ручная смена скорости или ручное включение ставит именно эту приточку на паузу 60 минут.
//   - Включение тумблера авто сбрасывает паузу для этой приточки и сразу применяет скорость.
//   - При HomeState/mode === "away" правило молчит (работает политика Away).
//
// Настройки порогов и часов: /etc/wb-rules-modules/sablab-ventilation.js
// =============================================================================

var scriptStartTime = new Date();
var sablabVent = require("sablab-ventilation");
var autoStore = new PersistentStorage("sablab-vent-auto", { global: true });

function isReady() {
  return (new Date() - scriptStartTime) > 5000;
}

var initialBed = autoStore["bed_enabled"] === "1";
var initialKids = autoStore["kids_enabled"] === "1";

defineVirtualDevice("Ventilation_auto", {
  title: "Авто приточка по CO2",
  cells: {
    bed_enabled: {
      title: "Спальня: авто",
      type: "switch",
      value: initialBed
    },
    bed_status: {
      title: "Спальня: статус",
      type: "text",
      readonly: true,
      value: initialBed ? "Запуск..." : "Выкл"
    },
    kids_enabled: {
      title: "Детская: авто",
      type: "switch",
      value: initialKids
    },
    kids_status: {
      title: "Детская: статус",
      type: "text",
      readonly: true,
      value: initialKids ? "Запуск..." : "Выкл"
    }
  }
});

function isUnitAutoEnabled(unit) {
  return Boolean(dev["Ventilation_auto/" + unit.key + "_enabled"]);
}

function refreshUnitStatus(unit) {
  var enabled = isUnitAutoEnabled(unit);
  var away = dev["HomeState/mode"] === "away";
  var text = sablabVent.formatUnitStatus(unit, enabled, away);
  var cell = "Ventilation_auto/" + unit.key + "_status";
  if (dev[cell] !== text) {
    dev[cell] = text;
  }
}

function refreshAllStatuses() {
  sablabVent.UNITS.forEach(refreshUnitStatus);
}

// Инициализируем MQTT-кэш приточек (работает без /meta/type) и перехват ручной скорости/питания
sablabVent.initMqttCache(function (unit, ctrl, newVal) {
  if (!isReady()) return;
  if (ctrl === "fan_speed") {
    if (isUnitAutoEnabled(unit) && dev["HomeState/mode"] !== "away") {
      sablabVent.recordManualSpeedChange(unit, newVal);
    }
    refreshUnitStatus(unit);
  } else if (ctrl === "hvac_mode") {
    if (isUnitAutoEnabled(unit) && dev["HomeState/mode"] !== "away") {
      sablabVent.recordManualPowerChange(unit, newVal);
    }
    refreshUnitStatus(unit);
  } else if (ctrl === "preset" || ctrl === "online") {
    refreshUnitStatus(unit);
  }
});

// Раздельные переключатели Спальня / Детская
sablabVent.UNITS.forEach(function (unit) {
  var enabledCell = "Ventilation_auto/" + unit.key + "_enabled";

  defineRule("Ventilation_auto_toggle_" + unit.key, {
    whenChanged: enabledCell,
    then: function (newValue) {
      autoStore[unit.key + "_enabled"] = newValue ? "1" : "0";
      log.info("Ventilation_auto [" + unit.title + "]: " + (newValue ? "on" : "off"));
      if (!isReady()) {
        refreshUnitStatus(unit);
        return;
      }
      if (newValue) {
        // Принудительное включение сбрасывает паузу этой приточки и сразу выставляет скорость
        sablabVent.clearManualHold(unit.device);
        if (dev["HomeState/mode"] !== "away") {
          sablabVent.applySpeedForUnit(unit, true);
        }
      } else {
        sablabVent.setAutoOff(unit.device, false);
      }
      refreshUnitStatus(unit);
    }
  });

  defineRule("Ventilation_co2_" + unit.key, {
    whenChanged: unit.co2,
    then: function () {
      if (!isReady()) return;
      if (!isUnitAutoEnabled(unit)) return;
      if (dev["HomeState/mode"] === "away") return;
      sablabVent.applySpeedForUnit(unit, false);
      refreshUnitStatus(unit);
    }
  });
});

defineRule("Ventilation_homestate_watch", {
  whenChanged: "HomeState/mode",
  then: function () {
    if (!isReady()) return;
    refreshAllStatuses();
  }
});

// Минутный тик: смена День/Ночь (22:00 / 07:30), истечение 60-мин паузы, обновление статуса
setInterval(function () {
  if (!isReady()) return;
  var away = dev["HomeState/mode"] === "away";
  sablabVent.UNITS.forEach(function (unit) {
    if (!away && isUnitAutoEnabled(unit)) {
      sablabVent.applySpeedForUnit(unit, false);
    }
    refreshUnitStatus(unit);
  });
}, 60 * 1000);

setTimeout(function () {
  refreshAllStatuses();
}, 6000);
