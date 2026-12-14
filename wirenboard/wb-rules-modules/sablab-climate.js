var HEAT_CIRCUITS = [
  "BathroomFloorHeating",
  "BathroomWallHeating",
  "HallFloorHeating"
];

var SNAPSHOT_STORE = "sablab-climate-away";

function climateStore() {
  return new PersistentStorage(SNAPSHOT_STORE, { global: true });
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

function snapshotAndTurnOff() {
  var ps = climateStore();
  HEAT_CIRCUITS.forEach(function (name) {
    var cur = String(dev[name + "/system_mode"] || "").toLowerCase();
    var saved = cur === "heat" ? "heat" : "off";
    ps[name] = saved;
    log.info("Climate: snapshot " + name + " = " + saved);
  });
  setHeatingMode("off");
}

function restoreFromSnapshot() {
  var ps = climateStore();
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

exports.HEAT_CIRCUITS = HEAT_CIRCUITS;
exports.setHeatingMode = setHeatingMode;
exports.snapshotAndTurnOff = snapshotAndTurnOff;
exports.restoreFromSnapshot = restoreFromSnapshot;
