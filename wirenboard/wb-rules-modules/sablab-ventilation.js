// =============================================================================
// Приточки Ballu ASP-100: общие функции для Ventilation.js, HomeState.js и AirOut.js
//
// Чтение состояния приточек идёт через trackMqtt("/devices/Asp100.../controls/+"),
// так как HA публикует топики без WB /meta/type (dev[...] там может вернуть null).
//
// После правки модуля сохраните правила, которые делают require()
// (Ventilation.js, HomeState.js, AirOut.js), иначе wb-rules продолжит старую копию в памяти.
// =============================================================================

// --- НАСТРОЙКИ ---------------------------------------------------------------

// Порог CO2 (ppm), ниже которого при Away приточку можно выключить.
var CO2_OFF_PPM = 800;

// Опрос CO2, пока дома никого нет, а ppm ещё высокий.
var AWAY_POLL_MS = 15 * 60 * 1000; // 15 минут

// Через столько мс после старта Away выключаем приточку в любом случае.
var AWAY_MAX_MS = 2 * 60 * 60 * 1000; // 2 часа

// Ночное окно: 22:00–07:30.
var NIGHT_START_MIN = 22 * 60;      // 22:00
var NIGHT_END_MIN = 7 * 60 + 30;    // 07:30

// Дневная карта скоростей (07:30–22:00) — пока совпадает с ночной для подбора.
// speed = 0 означает автовыключение приточки (выкл при <= 660 ppm с гистерезисом 40 ppm,
// автовключение обратно на скорость 1 при > 700 ppm; выключенную вручную приточку не трогает).
// Зоны уведомлений в UI (frontend/src/alerts.ts):
//   <= 950 ppm  -> норма (без уведомлений)
//   951..1100   -> жёлтое предупреждение + «!» (скорость 3)
//   > 1100      -> красная тревога + «!» (скорость 4–5)
var SPEED_DAY = [
  { maxPpm: 700, speed: 0 },
  { maxPpm: 800, speed: 1 },
  { maxPpm: 950, speed: 2 },
  { maxPpm: 1100, speed: 3 },
  { maxPpm: 1250, speed: 4 },
  { maxPpm: 99999, speed: 5 }
];

// Ночная карта скоростей (22:00–07:30).
var SPEED_NIGHT = [
  { maxPpm: 700, speed: 0 },
  { maxPpm: 800, speed: 1 },
  { maxPpm: 950, speed: 2 },
  { maxPpm: 1100, speed: 3 },
  { maxPpm: 1250, speed: 4 },
  { maxPpm: 99999, speed: 5 }
];

// Гистерезис на понижение скорости (ppm), чтобы скорость не скакала на границе.
var HYSTERESIS_PPM = 40;

// Минимальная пауза между авто-переключениями скорости одной приточки.
var MIN_STEP_INTERVAL_MS = 3 * 60 * 1000; // 3 минуты

// Пауза автоматики после ручной смены скорости (отдельно для каждой приточки).
var MANUAL_HOLD_MS = 60 * 60 * 1000; // 60 минут

// Окно распознавания эха собственной авто-команды из HA -> MQTT.
var SELF_ECHO_GRACE_MS = 25 * 1000; // 25 секунд

// Режим и скорость по умолчанию, если снимка перед Away нет.
var HOME_PRESET = "manual";
var HOME_SPEED = 1;
var HOME_HVAC = "heat"; // как в UI: heat = вкл, off = выкл

// Эти пресеты автотаблица не трогает (у turbo свой аппаратный таймер ~15 мин).
var AUTO_SKIP_PRESETS = ["turbo", "fan"];

// Уставка нагрева воздуха, пока нас нет. При возвращении пишем сохранённую (если была).
var AWAY_HEAT_SETPOINT = 0;

// Хранилища PersistentStorage (общие между sandbox'ами и переживают рестарт wb-rules).
var SNAPSHOT_STORE = "sablab-vent-away";
var HOLD_STORE = "sablab-vent-hold";

// Две приточки и датчики CO2.
// Детская: отдельного MSW нет — пока гостиная wb-msw-v4_239.
var UNITS = [
  {
    key: "bed",
    title: "Спальня",
    device: "Asp100Bedroom",
    co2: "wb-msw-v4_212/CO2"
  },
  {
    key: "kids",
    title: "Детская",
    device: "Asp100Kids",
    co2: "wb-msw-v4_239/CO2"
  }
];

// --- ХРАНИЛИЩА И КЭШ MQTT ----------------------------------------------------

function snapshotStore() {
  return new PersistentStorage(SNAPSHOT_STORE, { global: true });
}

function holdStore() {
  return new PersistentStorage(HOLD_STORE, { global: true });
}

function ensureStatic() {
  if (!module.static.unitCache) {
    module.static.unitCache = {};
  }
  if (!module.static.lastStepAt) {
    module.static.lastStepAt = {};
  }
}

// Подписка на сырые MQTT-топики приточек (не зависит от /meta/type).
// onControlChanged(unit, control, newVal, prevVal) вызывается только при изменении значения.
function initMqttCache(onControlChanged) {
  ensureStatic();
  UNITS.forEach(function (unit) {
    if (!module.static.unitCache[unit.device]) {
      module.static.unitCache[unit.device] = {};
    }
    var prefix = "/devices/" + unit.device + "/controls/";
    trackMqtt(prefix + "+", function (message) {
      if (!message || !message.topic) return;
      var ctrl = message.topic.substring(prefix.length);
      if (!ctrl || ctrl.indexOf("/") !== -1) return;
      var val = message.value !== undefined && message.value !== null ? String(message.value).trim() : "";
      var cache = module.static.unitCache[unit.device];
      var prev = cache[ctrl];
      cache[ctrl] = val;
      if (onControlChanged && prev !== undefined && prev !== val) {
        onControlChanged(unit, ctrl, val, prev);
      }
    });
  });
}

function readUnitControl(device, ctrl) {
  ensureStatic();
  var cache = module.static.unitCache[device];
  if (cache && cache[ctrl] !== undefined && cache[ctrl] !== "") {
    return cache[ctrl];
  }
  try {
    var v = dev[device + "/" + ctrl];
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      return String(v).trim();
    }
  } catch (e) {}
  return "";
}

function markAutoCmd(device, speed) {
  var hs = holdStore();
  hs["auto_" + device] = JSON.stringify({
    speed: parseInt(speed, 10) || 0,
    at: Date.now()
  });
}

function isSelfAutoEcho(device, speed) {
  var hs = holdStore();
  var raw = hs["auto_" + device];
  if (!raw) return false;
  try {
    var rec = JSON.parse(raw);
    return rec && rec.speed === speed && (Date.now() - rec.at) < SELF_ECHO_GRACE_MS;
  } catch (e) {
    return false;
  }
}

function markAutoPower(device, on) {
  var hs = holdStore();
  hs["autopwr_" + device] = JSON.stringify({
    on: Boolean(on),
    at: Date.now()
  });
}

function isSelfAutoPowerEcho(device, on) {
  var hs = holdStore();
  var raw = hs["autopwr_" + device];
  if (!raw) return false;
  try {
    var rec = JSON.parse(raw);
    return rec && rec.on === Boolean(on) && (Date.now() - rec.at) < SELF_ECHO_GRACE_MS;
  } catch (e) {
    return false;
  }
}

function setAutoOff(device, flag) {
  var hs = holdStore();
  hs["auto_off_" + device] = flag ? "1" : "0";
}

function isAutoOff(device) {
  var hs = holdStore();
  return hs["auto_off_" + device] === "1";
}

function isNightTime() {
  var d = new Date();
  var mins = d.getHours() * 60 + d.getMinutes();
  if (NIGHT_START_MIN > NIGHT_END_MIN) {
    return mins >= NIGHT_START_MIN || mins < NIGHT_END_MIN;
  }
  return mins >= NIGHT_START_MIN && mins < NIGHT_END_MIN;
}

function activeSpeedMap() {
  return isNightTime() ? SPEED_NIGHT : SPEED_DAY;
}

function readCo2(cell) {
  var n = parseInt(dev[cell], 10);
  return isNaN(n) ? 0 : n;
}

function maxCo2() {
  var max = 0;
  UNITS.forEach(function (unit) {
    var ppm = readCo2(unit.co2);
    if (ppm > max) {
      max = ppm;
    }
  });
  return max;
}

function rawSpeedForPpm(ppm, table) {
  var i;
  for (i = 0; i < table.length; i++) {
    if (ppm <= table[i].maxPpm) {
      return table[i].speed;
    }
  }
  return table[table.length - 1].speed;
}

// Расчёт целевой скорости с гистерезисом на понижение.
function targetSpeedForUnit(ppm, currentSpeed, table) {
  var desired = rawSpeedForPpm(ppm, table);
  if (!currentSpeed || desired >= currentSpeed) {
    return desired;
  }
  var i;
  for (i = 0; i < table.length; i++) {
    if (table[i].speed >= currentSpeed) {
      return currentSpeed;
    }
    if (ppm <= table[i].maxPpm - HYSTERESIS_PPM) {
      return table[i].speed;
    }
  }
  return currentSpeed;
}

function findUnitByKey(key) {
  var i;
  for (i = 0; i < UNITS.length; i++) {
    if (UNITS[i].key === key) {
      return UNITS[i];
    }
  }
  return null;
}

// --- ЗАПИСЬ В MQTT (напрямую в .../on без зависимости от meta/type) ----------

function setUnitPower(device, on) {
  markAutoPower(device, on);
  publish(
    "/devices/" + device + "/controls/hvac_mode/on",
    on ? HOME_HVAC : "off",
    1,
    false
  );
}

function setUnitTemperature(device, temp) {
  publish(
    "/devices/" + device + "/controls/temperature/on",
    String(temp),
    1,
    false
  );
}

function setUnitPreset(device, preset) {
  publish(
    "/devices/" + device + "/controls/preset/on",
    String(preset),
    1,
    false
  );
}

function setUnitSpeed(device, speed) {
  markAutoCmd(device, speed);
  publish(
    "/devices/" + device + "/controls/fan_speed/on",
    String(speed),
    1,
    false
  );
}

function setAllPower(on) {
  UNITS.forEach(function (unit) {
    setUnitPower(unit.device, on);
  });
}

// --- РУЧНАЯ ПАУЗА (60 мин отдельно для каждой приточки) ----------------------

function getHoldRemainingMin(device) {
  var hs = holdStore();
  var until = Number(hs[device]) || 0;
  var left = until - Date.now();
  if (left <= 0) {
    if (until > 0) {
      hs[device] = 0;
    }
    return 0;
  }
  return Math.ceil(left / 60000);
}

function clearManualHold(device) {
  var hs = holdStore();
  ensureStatic();
  hs[device] = 0;
  module.static.lastStepAt[device] = 0;
  log.info("Ventilation: ручная пауза сброшена для " + device);
}

function recordManualSpeedChange(unit, newSpeedRaw) {
  if (!unit) return false;

  var hvac = readUnitControl(unit.device, "hvac_mode").toLowerCase();
  if (hvac === "off") return false;

  var preset = readUnitControl(unit.device, "preset").toLowerCase();
  if (AUTO_SKIP_PRESETS.indexOf(preset) !== -1) {
    // В turbo приточка сама ставит высокую скорость на ~15 мин — паузу не вешаем
    return false;
  }

  var speed = parseInt(newSpeedRaw, 10);
  if (isNaN(speed) || speed <= 0) return false;

  if (isSelfAutoEcho(unit.device, speed) || isSelfAutoPowerEcho(unit.device, true)) {
    return false;
  }

  var hs = holdStore();
  hs[unit.device] = Date.now() + MANUAL_HOLD_MS;
  log.info(
    "Ventilation: " +
      unit.title +
      " ручная скорость " +
      speed +
      " -> пауза авто на " +
      Math.round(MANUAL_HOLD_MS / 60000) +
      " мин"
  );
  return true;
}

function recordManualPowerChange(unit, newHvacRaw) {
  if (!unit) return false;

  var hvac = String(newHvacRaw || "").trim().toLowerCase();
  if (!hvac) return false;

  if (hvac === "off") {
    if (isSelfAutoPowerEcho(unit.device, false)) {
      return false;
    }
    setAutoOff(unit.device, false);
    log.info("Ventilation: " + unit.title + " выключена вручную -> авто не будет включать");
    return false;
  }

  // Включение (например heat)
  if (isSelfAutoPowerEcho(unit.device, true)) {
    return false;
  }
  setAutoOff(unit.device, false);
  var hs = holdStore();
  hs[unit.device] = Date.now() + MANUAL_HOLD_MS;
  log.info(
    "Ventilation: " +
      unit.title +
      " включена вручную -> пауза авто на " +
      Math.round(MANUAL_HOLD_MS / 60000) +
      " мин"
  );
  return true;
}

function formatUnitStatus(unit, autoEnabled, awayActive) {
  if (awayActive) {
    return "Away";
  }
  if (!autoEnabled) {
    return "Выкл";
  }
  var online = readUnitControl(unit.device, "online");
  if (online === "0") {
    return "Нет связи";
  }
  var hvac = readUnitControl(unit.device, "hvac_mode").toLowerCase();
  if (hvac === "off") {
    return isAutoOff(unit.device) ? "Авто · пауза CO₂" : "Выключена";
  }
  var preset = readUnitControl(unit.device, "preset").toLowerCase();
  if (preset === "turbo") {
    return "Турбо";
  }
  if (preset === "fan") {
    return "Обдув";
  }
  var modeLabel = isNightTime() ? "Ночь" : "День";
  var holdMin = getHoldRemainingMin(unit.device);
  if (holdMin > 0) {
    return "Пауза " + holdMin + "м";
  }
  return modeLabel + " · авто";
}

// --- АВТОСКОРОСТЬ ДОМА (по одной приточке) -----------------------------------

function applySpeedForUnit(unit, force) {
  ensureStatic();
  var online = readUnitControl(unit.device, "online");
  if (online === "0") {
    return;
  }
  var hvac = readUnitControl(unit.device, "hvac_mode").toLowerCase();
  if (hvac === "") {
    return;
  }

  var wasAutoOff = hvac === "off" && isAutoOff(unit.device);
  if (hvac === "off" && !wasAutoOff) {
    // Выключенную руками приточку не включаем
    return;
  }

  var preset = readUnitControl(unit.device, "preset").toLowerCase();
  if (hvac !== "off" && AUTO_SKIP_PRESETS.indexOf(preset) !== -1) {
    // turbo (таймер ~15 мин) и fan не трогаем
    return;
  }
  if (!force && getHoldRemainingMin(unit.device) > 0) {
    return;
  }

  var ppm = readCo2(unit.co2);
  if (ppm <= 0) {
    return;
  }

  var table = activeSpeedMap();
  var mapName = isNightTime() ? "Ночь" : "День";
  var currentSpeed = hvac === "off"
    ? 0
    : (parseInt(readUnitControl(unit.device, "fan_speed"), 10) || 1);
  var targetSpeed = force
    ? rawSpeedForPpm(ppm, table)
    : targetSpeedForUnit(ppm, currentSpeed, table);

  if (targetSpeed === 0) {
    if (hvac === "off") {
      return;
    }
    var nowOff = Date.now();
    var lastStepOff = module.static.lastStepAt[unit.device] || 0;
    if (!force && lastStepOff && (nowOff - lastStepOff) < MIN_STEP_INTERVAL_MS) {
      return;
    }
    log.info(
      "Ventilation [" +
        mapName +
        "]: " +
        unit.title +
        " CO2=" +
        ppm +
        " speed " +
        currentSpeed +
        " -> ВЫКЛ (авто)"
    );
    module.static.lastStepAt[unit.device] = nowOff;
    setAutoOff(unit.device, true);
    setUnitPower(unit.device, false);
    return;
  }

  // targetSpeed >= 1
  if (hvac === "off") {
    var nowOn = Date.now();
    var lastStepOn = module.static.lastStepAt[unit.device] || 0;
    if (!force && lastStepOn && (nowOn - lastStepOn) < MIN_STEP_INTERVAL_MS) {
      return;
    }
    log.info(
      "Ventilation [" +
        mapName +
        "]: " +
        unit.title +
        " CO2=" +
        ppm +
        " ВЫКЛ -> вкл speed " +
        targetSpeed
    );
    module.static.lastStepAt[unit.device] = nowOn;
    setAutoOff(unit.device, false);
    setUnitPower(unit.device, true);
    setUnitPreset(unit.device, HOME_PRESET);
    setUnitSpeed(unit.device, targetSpeed);
    return;
  }

  if (isAutoOff(unit.device)) {
    setAutoOff(unit.device, false);
  }
  if (targetSpeed === currentSpeed && preset === HOME_PRESET) {
    return;
  }

  var now = Date.now();
  var lastStep = module.static.lastStepAt[unit.device] || 0;
  if (!force && lastStep && (now - lastStep) < MIN_STEP_INTERVAL_MS) {
    return;
  }

  log.info(
    "Ventilation [" +
      mapName +
      "]: " +
      unit.title +
      " CO2=" +
      ppm +
      " speed " +
      currentSpeed +
      " -> " +
      targetSpeed
  );
  module.static.lastStepAt[unit.device] = now;
  if (preset !== HOME_PRESET) {
    setUnitPreset(unit.device, HOME_PRESET);
  }
  setUnitSpeed(unit.device, targetSpeed);
}

// --- ПОЛИТИКА AWAY (вызывается из HomeState.js) ------------------------------

function snapshotHomeState() {
  var ps = snapshotStore();
  UNITS.forEach(function (unit) {
    var tempRaw = readUnitControl(unit.device, "temperature");
    var temp = parseFloat(tempRaw);
    var speed = parseInt(readUnitControl(unit.device, "fan_speed"), 10);
    var hvac = readUnitControl(unit.device, "hvac_mode").toLowerCase();
    var preset = readUnitControl(unit.device, "preset").toLowerCase();
    var rec = {
      hvac_mode: hvac === "off" ? "off" : HOME_HVAC,
      // Если температуру не удалось прочитать — НЕ придумываем 20 °C, пишем null
      temperature: isNaN(temp) ? null : temp,
      fan_speed: isNaN(speed) ? HOME_SPEED : speed,
      preset: preset || HOME_PRESET
    };
    ps[unit.device] = JSON.stringify(rec);
    log.info("Ventilation: snapshot " + unit.device + " " + ps[unit.device]);
  });
}

function applyAwayHeatOff() {
  UNITS.forEach(function (unit) {
    var hvac = readUnitControl(unit.device, "hvac_mode").toLowerCase();
    if (hvac === "off") return;
    log.info("Ventilation: Away heat " + unit.device + " -> " + AWAY_HEAT_SETPOINT);
    setUnitTemperature(unit.device, AWAY_HEAT_SETPOINT);
  });
}

function restoreHomeState() {
  var ps = snapshotStore();
  UNITS.forEach(function (unit) {
    var rec = { hvac_mode: HOME_HVAC, temperature: null, fan_speed: HOME_SPEED, preset: HOME_PRESET };
    try {
      if (ps[unit.device]) {
        rec = JSON.parse(ps[unit.device]);
      }
    } catch (e) {
      log.info("Ventilation: snapshot parse skip " + unit.device);
    }
    if (rec.hvac_mode === "off") {
      log.info("Ventilation: restore " + unit.device + " skip (was off)");
      return;
    }
    log.info(
      "Ventilation: restore " +
        unit.device +
        " temp=" +
        rec.temperature +
        " speed=" +
        rec.fan_speed
    );
    setAutoOff(unit.device, false);
    setUnitPreset(unit.device, rec.preset || HOME_PRESET);
    setUnitSpeed(unit.device, rec.fan_speed || HOME_SPEED);
    if (rec.temperature !== undefined && rec.temperature !== null && !isNaN(Number(rec.temperature))) {
      setUnitTemperature(unit.device, rec.temperature);
    }
    setUnitPower(unit.device, true);
  });
}

function clearAwayTimers() {
  if (module.static.pollId) {
    try { clearInterval(module.static.pollId); } catch (e) {}
    module.static.pollId = null;
  }
  if (module.static.deadlineId) {
    try { clearTimeout(module.static.deadlineId); } catch (e) {}
    module.static.deadlineId = null;
  }
}

function maybeStopByCo2(reason) {
  var ppm = maxCo2();
  log.info("Ventilation Away [" + reason + "]: max CO2=" + ppm + " (порог " + CO2_OFF_PPM + ")");
  if (ppm < CO2_OFF_PPM) {
    setAllPower(false);
    clearAwayTimers();
    return true;
  }
  return false;
}

function startAwayPolicy() {
  snapshotHomeState();
  applyAwayHeatOff();
  clearAwayTimers();
  module.static.awayStartedAt = Date.now();

  if (maybeStopByCo2("start")) {
    return;
  }

  module.static.pollId = setInterval(function () {
    maybeStopByCo2("poll");
  }, AWAY_POLL_MS);

  module.static.deadlineId = setTimeout(function () {
    log.info("Ventilation Away: прошло " + AWAY_MAX_MS + " мс, выключаем без дальнейшего опроса");
    setAllPower(false);
    clearAwayTimers();
  }, AWAY_MAX_MS);
}

function allUnitsOff() {
  var i;
  for (i = 0; i < UNITS.length; i++) {
    var mode = readUnitControl(UNITS[i].device, "hvac_mode").toLowerCase();
    if (mode !== "off") {
      return false;
    }
  }
  return true;
}

function resumeAwayPolicy() {
  clearAwayTimers();
  if (allUnitsOff()) {
    log.info("Ventilation Away [resume]: все приточки уже off, ничего не делаем");
    return;
  }
  if (maybeStopByCo2("resume")) {
    return;
  }

  module.static.pollId = setInterval(function () {
    maybeStopByCo2("poll");
  }, AWAY_POLL_MS);

  module.static.deadlineId = setTimeout(function () {
    log.info("Ventilation Away [resume]: прошло " + AWAY_MAX_MS + " мс, выключаем");
    setAllPower(false);
    clearAwayTimers();
  }, AWAY_MAX_MS);
}

function stopAwayPolicy() {
  clearAwayTimers();
}

exports.UNITS = UNITS;
exports.CO2_OFF_PPM = CO2_OFF_PPM;
exports.initMqttCache = initMqttCache;
exports.readUnitControl = readUnitControl;
exports.readCo2 = readCo2;
exports.maxCo2 = maxCo2;
exports.isNightTime = isNightTime;
exports.findUnitByKey = findUnitByKey;
exports.applySpeedForUnit = applySpeedForUnit;
exports.recordManualSpeedChange = recordManualSpeedChange;
exports.recordManualPowerChange = recordManualPowerChange;
exports.isAutoOff = isAutoOff;
exports.setAutoOff = setAutoOff;
exports.clearManualHold = clearManualHold;
exports.getHoldRemainingMin = getHoldRemainingMin;
exports.formatUnitStatus = formatUnitStatus;
exports.startAwayPolicy = startAwayPolicy;
exports.resumeAwayPolicy = resumeAwayPolicy;
exports.stopAwayPolicy = stopAwayPolicy;
exports.restoreHomeState = restoreHomeState;
exports.setAllPower = setAllPower;
exports.setUnitPower = setUnitPower;
exports.setUnitPreset = setUnitPreset;
exports.setUnitSpeed = setUnitSpeed;
