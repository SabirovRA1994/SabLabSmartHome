// =============================================================================
// Управление светом — единая схема (Вариант А):
//   1 клик (Single)  — основной свет комнаты (при включённой любой линии гасит комнату целиком)
//   2 клика (Double) — альтернативный свет комнаты (для комнат с 2 линиями);
//                      у входа (Input 5): снять охрану (если в away/leaving) или выкл весь свет (если дома/ночь)
//   Долгое (Long)    — действие на всю квартиру (выкл всё / выкл всё кроме комнаты / уход у входа)
//
// Полный справочник: SCENARIOS.md
// =============================================================================

var scriptStartTime = new Date();
var sablabLights = require("sablab-lights");
var KITCHEN_HOOD_OFF_TOPIC = "/devices/KitchenHood/controls/off/on";

function isReady() {
  return (new Date() - scriptStartTime) > 5000;
}

function turnOffKitchenHood(reason) {
  log.info("Light: отключаем вытяжку кухни (" + reason + ")");
  publish(KITCHEN_HOOD_OFF_TOPIC, "1", 1, false);
}

function turnOffAllExcept(exceptions) {
  var keep = [];
  if (Array.isArray(exceptions)) {
    keep = exceptions;
  } else if (exceptions) {
    keep = [exceptions];
  }
  var kitchenHadLight = Boolean(dev["wb-mr6cu_74/K1"] || dev["wb-mr6cu_74/K2"]);
  var kitchenKept =
    keep.indexOf("wb-mr6cu_74/K1") !== -1 || keep.indexOf("wb-mr6cu_74/K2") !== -1;

  sablabLights.turnOffAllExcept(exceptions);

  if (kitchenHadLight && !kitchenKept) {
    turnOffKitchenHood("выкл весь свет");
  }
}

//----------------- СПАЛЬНЯ (основной: wb-mcm8_72 / Input 5 + у кровати: Input 1) ---
// 1 клик: если горит основной (K6) или бра (K4) -> гасит оба; иначе включает оба (основной K6 + бра K4)
defineRule("Light_BedRoom_Main_Toggle", {
  whenChanged: [
    "wb-mcm8_72/Input 5 Single Press Counter",
    "wb-mcm8_72/Input 1 Single Press Counter"
  ],
  then: function () {
    if (!isReady()) return;
    if (dev["wb-mr6cu_74/K6"] || dev["wb-mr6cu_74/K4"]) {
      dev["wb-mr6cu_74/K6"] = false;
      dev["wb-mr6cu_74/K4"] = false;
    } else {
      dev["wb-mr6cu_74/K6"] = true;
      dev["wb-mr6cu_74/K4"] = true;
    }
  }
});

// 2 клика: альтернативный свет — Бра (K4) отдельно от верхнего света
defineRule("Light_BedRoom_Main_Double", {
  whenChanged: [
    "wb-mcm8_72/Input 5 Double Press Counter",
    "wb-mcm8_72/Input 1 Double Press Counter"
  ],
  then: function () {
    if (!isReady()) return;
    dev["wb-mr6cu_74/K4"] = !dev["wb-mr6cu_74/K4"];
  }
});

// Долгое: выключить весь свет в квартире (удобно перед сном)
defineRule("Light_BedRoom_Main_Long", {
  whenChanged: [
    "wb-mcm8_72/Input 5 Long Press Counter",
    "wb-mcm8_72/Input 1 Long Press Counter"
  ],
  then: function () {
    if (!isReady()) return;
    turnOffAllExcept();
  }
});

//----------------- ГОСТИНАЯ (wb-mcm8_82 / Input 7) ---------------------------
// 1 клик: свет гостиной (K6)
defineRule("Light_GestRoom_Toggle", {
  whenChanged: "wb-mcm8_82/Input 7 Single Press Counter",
  then: function () {
    if (!isReady()) return;
    dev["wb-mr6cu_168/K6"] = !dev["wb-mr6cu_168/K6"];
  }
});

// 2 клика: свободно (1 линия света в комнате)

// Долгое: выключить весь свет, кроме гостиной (K6)
defineRule("Light_GestRoom_Long", {
  whenChanged: "wb-mcm8_82/Input 7 Long Press Counter",
  then: function () {
    if (!isReady()) return;
    turnOffAllExcept("wb-mr6cu_168/K6");
  }
});

//----------------- ДЕТСКАЯ (wb-mcm8_72 / Input 8) ----------------------------
// 1 клик: свет детской (K5)
defineRule("Light_ChildRoom_Toggle", {
  whenChanged: "wb-mcm8_72/Input 8 Single Press Counter",
  then: function () {
    if (!isReady()) return;
    dev["wb-mr6cu_168/K5"] = !dev["wb-mr6cu_168/K5"];
  }
});

// 2 клика: свободно (1 линия света в комнате)

// Долгое: выключить весь свет, кроме детской (K5)
defineRule("Light_ChildRoom_Long", {
  whenChanged: "wb-mcm8_72/Input 8 Long Press Counter",
  then: function () {
    if (!isReady()) return;
    turnOffAllExcept("wb-mr6cu_168/K5");
  }
});

//----------------- КУХНЯ (wb-mcm8_82 / Input 8) ------------------------------
// 1 клик: если горит любая линия (K1 стол или K2 РЗ) -> гасит обе и отключает вытяжку кухни; иначе включает РЗ (K2)
defineRule("Light_Kitchen_Toggle", {
  whenChanged: "wb-mcm8_82/Input 8 Single Press Counter",
  then: function () {
    if (!isReady()) return;
    if (dev["wb-mr6cu_74/K1"] || dev["wb-mr6cu_74/K2"]) {
      dev["wb-mr6cu_74/K1"] = false;
      dev["wb-mr6cu_74/K2"] = false;
      turnOffKitchenHood("кухня 1 клик");
    } else {
      dev["wb-mr6cu_74/K2"] = true;
    }
  }
});

// 2 клика: альтернативный свет — если горит РЗ (K2), включает Стол (K1) и гасит РЗ;
//          иначе переключает Стол (K1) (при выключении последнего света отключает вытяжку кухни)
defineRule("Light_Kitchen_Double", {
  whenChanged: "wb-mcm8_82/Input 8 Double Press Counter",
  then: function () {
    if (!isReady()) return;
    if (dev["wb-mr6cu_74/K2"] == true) {
      dev["wb-mr6cu_74/K1"] = true;
      dev["wb-mr6cu_74/K2"] = false;
    } else {
      var nextK1 = !dev["wb-mr6cu_74/K1"];
      dev["wb-mr6cu_74/K1"] = nextK1;
      if (!nextK1) {
        turnOffKitchenHood("кухня 2 клика");
      }
    }
  }
});

// Долгое: выключить весь свет, кроме кухни (оставляет текущие линии K1/K2)
defineRule("Light_Kitchen_Long", {
  whenChanged: "wb-mcm8_82/Input 8 Long Press Counter",
  then: function () {
    if (!isReady()) return;
    turnOffAllExcept(["wb-mr6cu_74/K1", "wb-mr6cu_74/K2"]);
  }
});

//----------------- ВАННАЯ (wb-mcm8_82 / Input 3 + Button3) -------------------
// 1 клик: если зеркало (K3) включено -> гасит и основной (K2), и зеркало (K3); иначе включает зеркало (K3)
defineRule("Light_BathRoom_Toggle", {
  whenChanged: "wb-mcm8_82/Input 3 Single Press Counter",
  then: function () {
    if (!isReady()) return;
    if (dev["wb-mr6cu_168/K3"] == true) {
      dev["wb-mr6cu_168/K2"] = false;
      dev["wb-mr6cu_168/K3"] = false;
    } else {
      dev["wb-mr6cu_168/K3"] = !dev["wb-mr6cu_168/K3"];
    }
  }
});

// 2 клика: альтернативный свет — основной свет ванной (K2)
defineRule("Light_BathRoom_Double", {
  whenChanged: "wb-mcm8_82/Input 3 Double Press Counter",
  then: function () {
    if (!isReady()) return;
    dev["wb-mr6cu_168/K2"] = !dev["wb-mr6cu_168/K2"];
  }
});

// Долгое: выключить весь свет, кроме ванной (оставляет текущие линии K2/K3)
defineRule("Light_BathRoom_Long", {
  whenChanged: "wb-mcm8_82/Input 3 Long Press Counter",
  then: function () {
    if (!isReady()) return;
    turnOffAllExcept(["wb-mr6cu_168/K2", "wb-mr6cu_168/K3"]);
  }
});

// Button3 (зеркало / свет в ванной) — напрямую из zigbee2mqtt/Button3 без зависимости от last_seen
trackMqtt("zigbee2mqtt/Button3", function (message) {
  if (!isReady()) return;
  if (!message || !message.value) return;

  var payload;
  try {
    payload = JSON.parse(message.value);
  } catch (e) {
    return;
  }

  var action = payload.action;
  if (!action) return;

  log.info("--- Button3 (mqtt): " + action + " ---");

  if (action === "single") {
    dev["wb-mr6cu_168/K3"] = !dev["wb-mr6cu_168/K3"];
  } else if (action === "double") {
    dev["wb-mr6cu_168/K2"] = !dev["wb-mr6cu_168/K2"];
  }
});

//----------------- КОРИДОР (основной у входа: wb-mcm8_82 / Input 5) ----------
// 1 клик: свет коридора (K3)
defineRule("Light_Hall_Main_Toggle", {
  whenChanged: "wb-mcm8_82/Input 5 Single Press Counter",
  then: function () {
    if (!isReady()) return;
    dev["wb-mr6cu_74/K3"] = !dev["wb-mr6cu_74/K3"];
  }
});

// Долгое: уход из дома (leaving -> сразу весь свет выкл, через 20 с away + охрана + экономия)
defineRule("Light_Hall_Main_Long", {
  whenChanged: "wb-mcm8_82/Input 5 Long Press Counter",
  then: function () {
    if (!isReady()) return;
    log.info("Hall Input 5 Long: HomeState -> leaving");
    dev["HomeState/mode"] = "leaving";
  }
});

// 2 клика: если стоит охрана/уход -> снять охрану (home; при снятии away включает свет коридора K3);
//          если дома/ночь -> выкл весь свет без охраны
defineRule("Light_Hall_Main_Double", {
  whenChanged: "wb-mcm8_82/Input 5 Double Press Counter",
  then: function () {
    if (!isReady()) return;
    var mode = String(dev["HomeState/mode"] || "home");
    var sec = String(dev["Security/state"] || "disarmed");
    if (mode === "away" || mode === "leaving" || sec !== "disarmed") {
      var wasAway = mode === "away" || sec === "armed_away";
      log.info("Hall Input 5 Double: HomeState -> home (снятие охраны" + (wasAway ? " + свет коридора" : "") + ")");
      dev["HomeState/mode"] = "home";
      if (wasAway) {
        dev["wb-mr6cu_74/K3"] = true;
      }
    } else {
      log.info("Hall Input 5 Double: дома/ночь -> выкл весь свет без охраны");
      turnOffAllExcept();
    }
  }
});

//----------------- КОРИДОР (проходной: wb-mcm8_72 / Input 4) -----------------
// 1 клик: свет коридора (K3)
defineRule("Light_Hall_Pass_Toggle", {
  whenChanged: "wb-mcm8_72/Input 4 Single Press Counter",
  then: function () {
    if (!isReady()) return;
    dev["wb-mr6cu_74/K3"] = !dev["wb-mr6cu_74/K3"];
  }
});

// 2 клика: свободно

// Долгое: выключить весь свет в квартире (статус дома не меняет)
defineRule("Light_Hall_Pass_Long", {
  whenChanged: "wb-mcm8_72/Input 4 Long Press Counter",
  then: function () {
    if (!isReady()) return;
    turnOffAllExcept();
  }
});
