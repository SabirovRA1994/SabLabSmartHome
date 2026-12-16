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

function awayStore() {
  return new PersistentStorage(AWAY_SNAPSHOT_STORE, { global: true });
}

function nightStore() {
  return new PersistentStorage(NIGHT_SNAPSHOT_STORE, { global: true });
}

function isNightFloor(name) {
  return NIGHT_FLOOR_CIRCUITS.indexOf(name) !== -1;
}

function readCircuitMode(name) {
  var cur = String(dev[name + "/system_mode"] || "").toLowerCase();
  return cur === "heat" ? "heat" : "off";
}

function setCircuitMode(name, mode) {
  publish(
    "zigbee2mqtt/" + name + "/set",
    JSON.stringify({ system_mode: mode }),
    2,
    false
  );
}

function setHeatingMode(mode) {
  log.info("Climate: setHeatingMode " + mode);
  HEAT_CIRCUITS.forEach(function (name) {
    setCircuitMode(name, mode);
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
  HEAT_CIRCUITS.forEach(function (name) {
    var saved = String(ps[name] || "").toLowerCase();
    if (saved === "heat") {
      log.info("Climate: restore " + name + " -> heat");
      setCircuitMode(name, "heat");
    } else {
      log.info("Climate: restore " + name + " skip (was " + (saved || "unknown") + ")");
    }
  });
}

function snapshotNightAndTurnOffFloors() {
  var nps = nightStore();
  NIGHT_FLOOR_CIRCUITS.forEach(function (name) {
    var saved = readCircuitMode(name);
    nps[name] = saved;
    log.info("Climate: night snapshot " + name + " = " + saved);
    setCircuitMode(name, "off");
  });
  log.info("Climate: night mode keeps BathroomWallHeating untouched");
}

function transitionAwayToNight() {
  var ps = awayStore();
  var nps = nightStore();
  HEAT_CIRCUITS.forEach(function (name) {
    var saved = String(ps[name] || "").toLowerCase();
    if (isNightFloor(name)) {
      nps[name] = saved === "heat" ? "heat" : "off";
      setCircuitMode(name, "off");
    } else if (saved === "heat") {
      log.info("Climate: away->night restore " + name + " -> heat");
      setCircuitMode(name, "heat");
    }
  });
}

function restoreNightFloors() {
  var nps = nightStore();
  NIGHT_FLOOR_CIRCUITS.forEach(function (name) {
    var saved = String(nps[name] || "").toLowerCase();
    if (saved === "heat") {
      log.info("Climate: night restore " + name + " -> heat");
      setCircuitMode(name, "heat");
    } else {
      log.info("Climate: night restore " + name + " skip (was " + (saved || "unknown") + ")");
    }
  });
}

exports.HEAT_CIRCUITS = HEAT_CIRCUITS;
exports.NIGHT_FLOOR_CIRCUITS = NIGHT_FLOOR_CIRCUITS;
exports.setHeatingMode = setHeatingMode;
exports.snapshotAndTurnOff = snapshotAndTurnOff;
exports.restoreFromSnapshot = restoreFromSnapshot;
exports.snapshotNightAndTurnOffFloors = snapshotNightAndTurnOffFloors;
exports.transitionAwayToNight = transitionAwayToNight;
exports.restoreNightFloors = restoreNightFloors;
