// =============================================================================
// Сценарий «С наступающим»: ёлка и гирлянды одной кнопкой.
//
// Устройства (примеры IP — переопределяются через /etc/wb-rules-modules/sablab-local.js):
//   1) Ёлка               — Tasmota HTTP http://192.168.1.61/
//   2) Гирлянда на кухне  — Zigbee XiaomiSmartSocket (zigbee2mqtt/XiaomiSmartSocket/set)
//   3) Гирлянда №2        — Tasmota HTTP http://192.168.1.62/ (если в сети)
//
// Поведение:
//   - При включении проигрывает на зуммере WB мелодию jingle_bells (громкость 15%),
//     кроме режима дома «Ночь» (HomeState/mode === "night") — ночью включается тихо.
//   - При переходе дома в away (HomeState.js) автоматически выключается.
//
// Виртуальное устройство MQTT:
//   /devices/NewYear/controls/enabled   (1/0, запись в .../on)
// =============================================================================

var scriptStartTime = new Date();
var store = new PersistentStorage("sablab-newyear", { global: true });
var sablabBuzzer = require("sablab-buzzer");
var BUZZER_VOLUME = 15;

var localConfig = {};
try {
  localConfig = require("sablab-local") || {};
} catch (e) {}

var TASMOTA_HOSTS = localConfig.newYearTasmotaHosts || [
  { title: "Ёлка", ip: "192.168.1.61" },
  { title: "Гирлянда №2", ip: "192.168.1.62" }
];

var ZIGBEE_PLUG = "XiaomiSmartSocket";

function isReady() {
  return (new Date() - scriptStartTime) > 5000;
}

var initialEnabled = false;
if (store["enabled"] !== undefined && store["enabled"] !== null) {
  initialEnabled = store["enabled"] === "1";
} else {
  try {
    initialEnabled = String(dev[ZIGBEE_PLUG + "/state"] || "").toUpperCase() === "ON";
  } catch (e) {}
}

defineVirtualDevice("NewYear", {
  title: "С наступающим",
  cells: {
    enabled: {
      title: "Ёлка и гирлянды",
      type: "switch",
      value: initialEnabled
    }
  }
});

function setTasmotaPower(item, on) {
  var cmnd = on ? "Power%20On" : "Power%20Off";
  var url = "http://" + item.ip + "/cm?cmnd=" + cmnd;
  runShellCommand(
    "curl -sS --connect-timeout 2 --max-time 4 '" + url + "'",
    {
      captureOutput: true,
      captureErrorOutput: true,
      exitCallback: function (exitCode) {
        if (exitCode === 0) {
          log.info("NewYear: " + item.title + " (" + item.ip + ") -> " + (on ? "ON" : "OFF") + " ok");
        } else {
          log.info("NewYear: " + item.title + " (" + item.ip + ") недоступна (code=" + exitCode + ")");
        }
      }
    }
  );
}

function setZigbeePlug(on) {
  var state = on ? "ON" : "OFF";
  publish(
    "zigbee2mqtt/" + ZIGBEE_PLUG + "/set",
    JSON.stringify({ state: state }),
    2,
    false
  );
  log.info("NewYear: " + ZIGBEE_PLUG + " -> " + state);
}

function isNightMode() {
  try {
    return String(dev["HomeState/mode"] || "").trim().toLowerCase() === "night";
  } catch (e) {
    return false;
  }
}

function applyNewYear(on) {
  log.info("NewYear: " + (on ? "включаем" : "выключаем") + " ёлку и гирлянды");
  if (on) {
    if (isNightMode()) {
      log.info("NewYear: режим Ночь — зуммер пропущен");
    } else {
      sablabBuzzer.play("jingle_bells", BUZZER_VOLUME);
    }
  }
  setZigbeePlug(on);
  TASMOTA_HOSTS.forEach(function (item) {
    setTasmotaPower(item, on);
  });
}

defineRule("NewYear_toggle", {
  whenChanged: "NewYear/enabled",
  then: function (newValue) {
    store["enabled"] = newValue ? "1" : "0";
    if (!isReady()) return;
    applyNewYear(Boolean(newValue));
  }
});
