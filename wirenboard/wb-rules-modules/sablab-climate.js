// =============================================================================
// Тёплые полы (Zigbee Tuya TS0601 _TZE204_aoclfnxz): общие функции для HomeState.js.
//
// Надёжная доставка команд в Zigbee2MQTT:
//   - Контуры переключаются не залпом, а по очереди с паузой STAGGER_MS (2 с).
//   - Через VERIFY_DELAY_MS (20 с) проверяется фактический dev[<name>/system_mode];
//     если термостат проглотил команду, выполняется до MAX_RETRIES (3) повторов.
//   - При новой команде на тот же контур старые таймеры повторов отменяются.
// =============================================================================

var HEAT_CIRCUITS = [
  "BathroomFloorHeating",
  "BathroomWallHeating",
  "HallFloorHeating"
];

var NIGHT_FLOOR_CIRCUITS = [
  "BathroomFloorHeating",
  "HallFloorHeating"
];

var AWAY_SNAPSHOT_STORE = "sablab-climate-away";
var NIGHT_SNAPSHOT_STORE = "sablab-climate-night";

var STAGGER_MS = 2000;        // пауза между контурами, чтобы не бить в Zigbee залпом
var VERIFY_DELAY_MS = 20000;  // ждём подтверждения (у термостатов debounce=5с, ответ ~14-16с)
var MAX_RETRIES = 3;          // до 3 повторов после первой отправки

function awayStore() {
  return new PersistentStorage(AWAY_SNAPSHOT_STORE, { global: true });
}

function nightStore() {
  return new PersistentStorage(NIGHT_SNAPSHOT_STORE, { global: true });
}

function ensureStatic() {
  if (!module.static.circuitTimers) {
    module.static.circuitTimers = {};
  }
  if (!module.static.circuitGen) {
    module.static.circuitGen = {};
  }
}

function isNightFloor(name) {
  return NIGHT_FLOOR_CIRCUITS.indexOf(name) !== -1;
}

function readCircuitMode(name) {
  var cur = String(dev[name + "/system_mode"] || "").toLowerCase();
  return cur === "heat" ? "heat" : "off";
}

function cancelCircuitTimer(name) {
  ensureStatic();
  var t = module.static.circuitTimers[name];
  if (t) {
    try {
      clearTimeout(t);
    } catch (e) {}
    module.static.circuitTimers[name] = null;
  }
}

function publishCircuitMode(name, mode) {
  publish(
    "zigbee2mqtt/" + name + "/set",
    JSON.stringify({ system_mode: mode }),
    1,
    false
  );
}

// Отправляет режим на один контур с optional начальной задержкой,
// затем проверяет system_mode и при несовпадении повторяет до MAX_RETRIES раз.
function setCircuitMode(name, mode, initialDelayMs) {
  ensureStatic();
  cancelCircuitTimer(name);

  var nextGen = (module.static.circuitGen[name] || 0) + 1;
  module.static.circuitGen[name] = nextGen;

  function sendAttempt(attempt) {
    if (module.static.circuitGen[name] !== nextGen) {
      return;
    }
    if (attempt > 0 && readCircuitMode(name) === mode) {
      log.info("Climate: " + name + " уже в " + mode + " (подтверждено)");
      module.static.circuitTimers[name] = null;
      return;
    }

    if (attempt > 0) {
      log.info("Climate: retry " + attempt + "/" + MAX_RETRIES + " " + name + " -> " + mode);
    }
    publishCircuitMode(name, mode);

    module.static.circuitTimers[name] = setTimeout(function () {
      if (module.static.circuitGen[name] !== nextGen) {
        return;
      }
      if (readCircuitMode(name) === mode) {
        log.info("Climate: " + name + " -> " + mode + " подтверждено");
        module.static.circuitTimers[name] = null;
        return;
      }
      if (attempt < MAX_RETRIES) {
        sendAttempt(attempt + 1);
      } else {
        log.warning("Climate: " + name + " НЕ переключился в " + mode + " после " + (MAX_RETRIES + 1) + " попыток (сейчас " + readCircuitMode(name) + ")");
        module.static.circuitTimers[name] = null;
      }
    }, VERIFY_DELAY_MS);
  }

  var delay = Number(initialDelayMs) || 0;
  if (delay > 0) {
    module.static.circuitTimers[name] = setTimeout(function () {
      sendAttempt(0);
    }, delay);
  } else {
    sendAttempt(0);
  }
}

function setHeatingMode(mode) {
  log.info("Climate: setHeatingMode " + mode);
  HEAT_CIRCUITS.forEach(function (name, idx) {
    setCircuitMode(name, mode, idx * STAGGER_MS);
  });
}

function snapshotAndTurnOff(fromNight) {
  var ps = awayStore();
  var nps = nightStore();
  HEAT_CIRCUITS.forEach(function (name) {
    var live = readCircuitMode(name);
    var saved = live;
    if (fromNight && isNightFloor(name) && live !== "heat") {
      var preNight = String(nps[name] || "").toLowerCase();
      if (preNight === "heat" || preNight === "off") {
        saved = preNight;
      }
    }
    ps[name] = saved;
    log.info("Climate: away snapshot " + name + " = " + saved + (fromNight ? " (from night)" : ""));
  });
  setHeatingMode("off");
}

function restoreFromSnapshot() {
  var ps = awayStore();
  var delayIdx = 0;
  HEAT_CIRCUITS.forEach(function (name) {
    var saved = String(ps[name] || "").toLowerCase();
    if (saved === "heat") {
      log.info("Climate: restore " + name + " -> heat");
      setCircuitMode(name, "heat", delayIdx * STAGGER_MS);
      delayIdx += 1;
    } else {
      log.info("Climate: restore " + name + " skip (was " + (saved || "unknown") + ")");
    }
  });
}

function snapshotNightAndTurnOffFloors() {
  var nps = nightStore();
  NIGHT_FLOOR_CIRCUITS.forEach(function (name, idx) {
    var saved = readCircuitMode(name);
    nps[name] = saved;
    log.info("Climate: night snapshot " + name + " = " + saved);
    setCircuitMode(name, "off", idx * STAGGER_MS);
  });
  log.info("Climate: night mode keeps BathroomWallHeating untouched");
}

function transitionAwayToNight() {
  var ps = awayStore();
  var nps = nightStore();
  var delayIdx = 0;
  HEAT_CIRCUITS.forEach(function (name) {
    var saved = String(ps[name] || "").toLowerCase();
    if (isNightFloor(name)) {
      nps[name] = saved === "heat" ? "heat" : "off";
      setCircuitMode(name, "off", delayIdx * STAGGER_MS);
      delayIdx += 1;
    } else if (saved === "heat") {
      log.info("Climate: away->night restore " + name + " -> heat");
      setCircuitMode(name, "heat", delayIdx * STAGGER_MS);
      delayIdx += 1;
    }
  });
}

function restoreNightFloors() {
  var nps = nightStore();
  var delayIdx = 0;
  NIGHT_FLOOR_CIRCUITS.forEach(function (name) {
    var saved = String(nps[name] || "").toLowerCase();
    if (saved === "heat") {
      log.info("Climate: night restore " + name + " -> heat");
      setCircuitMode(name, "heat", delayIdx * STAGGER_MS);
      delayIdx += 1;
    } else {
      log.info("Climate: night restore " + name + " skip (was " + (saved || "unknown") + ")");
    }
  });
}

exports.HEAT_CIRCUITS = HEAT_CIRCUITS;
exports.NIGHT_FLOOR_CIRCUITS = NIGHT_FLOOR_CIRCUITS;
exports.setCircuitMode = setCircuitMode;
exports.setHeatingMode = setHeatingMode;
exports.snapshotAndTurnOff = snapshotAndTurnOff;
exports.restoreFromSnapshot = restoreFromSnapshot;
exports.snapshotNightAndTurnOffFloors = snapshotNightAndTurnOffFloors;
exports.transitionAwayToNight = transitionAwayToNight;
exports.restoreNightFloors = restoreNightFloors;
