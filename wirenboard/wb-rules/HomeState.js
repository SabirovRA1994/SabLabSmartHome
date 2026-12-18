// =============================================================================
// Статус дома (HomeState) и контур охраны (Security).
//
// Состояния сохраняются в PersistentStorage ("sablab-home-state") и переживают
// перезапуск wb-rules / ребут контроллера.
//
// Режимы HomeState/mode:
//   - "home"    — дома (обычная работа; зуммер: disarm 15% при выходе из away/leaving)
//   - "night"   — ночь (00:00–06:30 по расписанию или вручную; тихо выключает тёплые полы
//                 в ванной и коридоре со снимком, стена в ванной остаётся включённой,
//                 охрана не включается; при выходе в home полы возвращаются по снимку)
//   - "leaving" — уходим: сразу гасит весь свет (включая коридор), зуммер arm (15%), задержка 20 с до away
//   - "away"    — никого нет (охрана armed_away, свет/NewYear/AirOut выкл, все полы off со снимком, приточка по CO2)
//
// Состояния Security/state (задел под полноценную охрану):
//   - "disarmed"   — охрана снята
//   - "arming"     — задержка постановки (20 с)
//   - "armed_away" — полная охрана активна
//   - "pending"    — задержка на вход (резерв)
//   - "triggered"  — тревога (резерв)
//
// Управление:
//   - Выключатель у входа (wb-mcm8_82/Input 5 в Light.js):
//       Long Press   -> HomeState/mode = "leaving"
//       Double Press -> снять охрану / отменить уход (home), а если дома/ночь -> выкл весь свет без охраны
//   - Пульт / MQTT:
//       /devices/HomeState/controls/mode/on  = "home" | "night" | "leaving" | "away"
// =============================================================================

var scriptStartTime = new Date();
var sablabLights = require("sablab-lights");
var sablabClimate = require("sablab-climate");
var sablabVent = require("sablab-ventilation");
var sablabBuzzer = require("sablab-buzzer");

var BUZZER_VOLUME = 15;

// Подписываемся на сырые MQTT-топики приточек, чтобы снимок видел реальные temperature/hvac_mode
sablabVent.initMqttCache();

var LEAVING_DELAY_MS = 20 * 1000;

var VALID_MODES = ["home", "night", "leaving", "away"];
var VALID_SECURITY = ["disarmed", "arming", "armed_away", "pending", "triggered"];

var store = new PersistentStorage("sablab-home-state", { global: true });

function isReady() {
  return (new Date() - scriptStartTime) > 5000;
}

function isValidMode(mode) {
  return VALID_MODES.indexOf(mode) !== -1;
}

function isValidSecurity(state) {
  return VALID_SECURITY.indexOf(state) !== -1;
}

var initialMode = String(store["mode"] || "home");
if (!isValidMode(initialMode)) {
  initialMode = "home";
}

var initialSecurity = String(store["security"] || "");
if (!isValidSecurity(initialSecurity)) {
  if (initialMode === "away") {
    initialSecurity = "armed_away";
  } else if (initialMode === "leaving") {
    initialSecurity = "arming";
  } else {
    initialSecurity = "disarmed";
  }
}

var currentMode = initialMode;
var currentSecurity = initialSecurity;
var leavingTimer = null;

defineVirtualDevice("HomeState", {
  title: "Статус дома",
  cells: {
    mode: {
      title: "Режим",
      type: "text",
      readonly: false,
      value: initialMode
    },
    changed_at: {
      title: "Изменён (ms)",
      type: "value",
      readonly: true,
      value: Number(store["changed_at"]) || 0
    }
  }
});

defineVirtualDevice("Security", {
  title: "Режим охраны",
  cells: {
    state: {
      title: "Состояние охраны",
      type: "text",
      readonly: false,
      value: initialSecurity
    },
    armed: {
      title: "Под охраной",
      type: "switch",
      readonly: true,
      value: initialSecurity === "armed_away"
    }
  }
});

function cancelLeavingTimer() {
  if (leavingTimer) {
    clearTimeout(leavingTimer);
    leavingTimer = null;
  }
}

function setSecurityState(nextState) {
  if (!isValidSecurity(nextState)) {
    return;
  }
  currentSecurity = nextState;
  store["security"] = nextState;
  if (dev["Security/state"] !== nextState) {
    dev["Security/state"] = nextState;
  }
  var isArmed = nextState === "armed_away";
  if (Boolean(dev["Security/armed"]) !== isArmed) {
    dev["Security/armed"] = isArmed;
  }
}

function persistMode(nextMode) {
  var now = Date.now();
  currentMode = nextMode;
  store["mode"] = nextMode;
  store["changed_at"] = now;
  if (dev["HomeState/mode"] !== nextMode) {
    dev["HomeState/mode"] = nextMode;
  }
  try {
    dev["HomeState/changed_at"] = now;
  } catch (e) {}
}

function turnOffNewYearIfOn() {
  try {
    if (dev["NewYear/enabled"]) {
      log.info("HomeState: выключаем режим «С наступающим» (NewYear)");
      dev["NewYear/enabled"] = false;
    }
  } catch (e) {
    log.info("HomeState: NewYear skip " + e);
  }
}

function enterLeaving() {
  if (currentMode === "leaving") {
    log.info("HomeState: leaving skip (уже идёт отсчёт leaving)");
    return;
  }
  if (currentMode === "away") {
    log.info("HomeState: уже в режиме away — просто гасим весь свет без перезаписи снимков климата");
    sablabLights.turnOffAllExcept();
    turnOffNewYearIfOn();
    if (dev["HomeState/mode"] !== "away") {
      dev["HomeState/mode"] = "away";
    }
    return;
  }

  var prevMode = currentMode;
  store["pre_leaving_mode"] = prevMode;

  log.info("HomeState: leaving из " + prevMode + " (гасим весь свет включая коридор, задержка " + (LEAVING_DELAY_MS / 1000) + " с)");
  cancelLeavingTimer();
  persistMode("leaving");
  setSecurityState("arming");

  // Гасим весь свет сразу (включая коридор), чтобы было чётко видно срабатывание
  sablabLights.turnOffAllExcept();
  sablabBuzzer.play("arm", BUZZER_VOLUME);

  leavingTimer = setTimeout(function () {
    leavingTimer = null;
    if (currentMode === "leaving") {
      enterAway();
    }
  }, LEAVING_DELAY_MS);
}

function enterAway() {
  var prevMode = currentMode;
  if (prevMode === "away") {
    return;
  }

  var fromNight = prevMode === "night" || (prevMode === "leaving" && String(store["pre_leaving_mode"] || "") === "night");
  store["pre_leaving_mode"] = "";

  log.info("HomeState: away (охрана вкл, весь свет и NewYear выкл, полы off со снимком, приточка по CO2)");
  cancelLeavingTimer();
  persistMode("away");
  setSecurityState("armed_away");

  sablabLights.turnOffAllExcept();
  turnOffNewYearIfOn();
  if (prevMode !== "leaving") {
    sablabBuzzer.play("arm", BUZZER_VOLUME);
  }
  sablabClimate.snapshotAndTurnOff(fromNight);
  sablabVent.startAwayPolicy();
}

function enterNight() {
  var prevMode = currentMode;
  if (prevMode === "night") {
    return;
  }

  var wasLeavingFromNight = prevMode === "leaving" && String(store["pre_leaving_mode"] || "") === "night";
  store["pre_leaving_mode"] = "";

  log.info("HomeState: night из " + prevMode + " (выключаем тёплый пол в ванной и коридоре, стену в ванной оставляем)");
  cancelLeavingTimer();
  persistMode("night");
  setSecurityState("disarmed");

  if (prevMode === "away") {
    sablabVent.stopAwayPolicy();
    sablabClimate.transitionAwayToNight();
    sablabVent.restoreHomeState();
  } else if (!wasLeavingFromNight) {
    sablabClimate.snapshotNightAndTurnOffFloors();
  }
}

function enterHome() {
  var prevMode = currentMode;
  if (prevMode === "home" && currentSecurity === "disarmed") {
    return;
  }

  var wasLeavingFromNight = prevMode === "leaving" && String(store["pre_leaving_mode"] || "") === "night";
  store["pre_leaving_mode"] = "";

  log.info("HomeState: home (из " + prevMode + ", охрана снята)");
  cancelLeavingTimer();
  persistMode("home");
  setSecurityState("disarmed");

  if (prevMode === "away") {
    sablabBuzzer.play("disarm", BUZZER_VOLUME);
    sablabVent.stopAwayPolicy();
    sablabClimate.restoreFromSnapshot();
    sablabVent.restoreHomeState();
  } else if (prevMode === "leaving") {
    sablabBuzzer.play("disarm", BUZZER_VOLUME);
    if (wasLeavingFromNight) {
      sablabClimate.restoreNightFloors();
    }
  } else if (prevMode === "night") {
    // Тихий выход из ночного режима — без зуммера, возвращаем тёплые полы по снимку
    sablabClimate.restoreNightFloors();
  }
}

defineRule("HomeState_mode_changed", {
  whenChanged: "HomeState/mode",
  then: function (newValue) {
    if (!isReady()) return;
    var next = String(newValue || "").trim().toLowerCase();
    if (!isValidMode(next)) {
      log.info("HomeState: неизвестный режим '" + next + "', откат к " + currentMode);
      dev["HomeState/mode"] = currentMode;
      return;
    }
    if (next === currentMode) {
      return;
    }
    if (next === "leaving") {
      enterLeaving();
    } else if (next === "away") {
      enterAway();
    } else if (next === "night") {
      enterNight();
    } else if (next === "home") {
      enterHome();
    }
  }
});

defineRule("Security_state_changed", {
  whenChanged: "Security/state",
  then: function (newValue) {
    if (!isReady()) return;
    var next = String(newValue || "").trim().toLowerCase();
    if (!isValidSecurity(next)) {
      log.info("Security: неизвестное состояние '" + next + "', откат к " + currentSecurity);
      dev["Security/state"] = currentSecurity;
      return;
    }
    if (next === currentSecurity) {
      return;
    }
    if (next === "disarmed" && (currentMode === "away" || currentMode === "leaving")) {
      // Снятие охраны переводит дом обратно в home
      enterHome();
      return;
    }
    setSecurityState(next);
  }
});

// Автоматическое расписание ночного режима: 00:00 -> night, 06:30 -> home
// (полы включаются в 06:30, чтобы основной разогрев попал в ночной тариф).
// Если пользователь вручную выключил night в 00:30, до следующей полуночи правило не вмешивается.
defineRule("HomeState_night_start_cron", {
  when: cron("0 0 0 * * *"),
  then: function () {
    if (!isReady()) return;
    if (currentMode === "home") {
      log.info("HomeState: расписание 00:00 -> night");
      enterNight();
    } else {
      log.info("HomeState: расписание 00:00 пропущено (текущий режим " + currentMode + ")");
    }
  }
});

defineRule("HomeState_night_end_cron", {
  when: cron("0 30 6 * * *"),
  then: function () {
    if (!isReady()) return;
    if (currentMode === "night") {
      log.info("HomeState: расписание 06:30 -> home");
      enterHome();
    }
  }
});

// Восстановление таймеров после перезапуска wb-rules / ребута WB
if (initialMode === "leaving") {
  log.info("HomeState: восстановление после рестарта из leaving — доводим до away через " + (LEAVING_DELAY_MS / 1000) + " с");
  leavingTimer = setTimeout(function () {
    leavingTimer = null;
    if (currentMode === "leaving") {
      enterAway();
    }
  }, LEAVING_DELAY_MS);
} else if (initialMode === "away") {
  log.info("HomeState: восстановление после рестарта в режиме away — проверяем политику приточек");
  setTimeout(function () {
    if (currentMode === "away") {
      sablabVent.resumeAwayPolicy();
    }
  }, 6000);
}
