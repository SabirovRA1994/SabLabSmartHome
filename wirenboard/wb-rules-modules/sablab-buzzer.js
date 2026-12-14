// =============================================================================
// Плеер коротких мелодий для встроенного зуммера Wiren Board (/devices/buzzer).
//
// Использование из любого правила:
//   var buzzer = require("sablab-buzzer");
//   buzzer.play("jingle_bells", 15);
//   buzzer.play("arm", 15, { quietRespect: true });
//   buzzer.stop();
//
// Формат мелодии: массив шагов [freqHz, durationMs, gapMs]
//   freqHz = 0 -> пауза (зуммер выкл на durationMs)
//   gapMs      -> короткая тишина после ноты, чтобы одинаковые ноты не сливались
// =============================================================================

var DEFAULT_VOLUME = 15;
var QUIET_START_MIN = 23 * 60;      // 23:00
var QUIET_END_MIN = 7 * 60 + 30;    // 07:30

var MELODIES = {
  // --- Системные сигналы ---
  arm: [
    [1319, 90, 30],
    [1760, 90, 30],
    [2093, 180, 0]
  ],
  disarm: [
    [2093, 90, 30],
    [1568, 90, 30],
    [1319, 180, 0]
  ],
  tick: [
    [2800, 45, 200],
    [2800, 45, 200],
    [2800, 45, 200],
    [3200, 220, 0]
  ],
  ding_dong: [
    [1319, 180, 50],
    [1047, 340, 0]
  ],
  error: [
    [800, 120, 80],
    [600, 240, 0]
  ],
  alarm: [
    [2500, 180, 20],
    [3500, 180, 20],
    [2500, 180, 20],
    [3500, 180, 20],
    [2500, 180, 20],
    [3500, 220, 0]
  ],

  // --- Узнаваемые короткие джинглы ---
  coin: [
    [1976, 75, 15],
    [2637, 260, 0]
  ],
  one_up: [
    [1319, 95, 25],
    [1568, 95, 25],
    [2637, 95, 25],
    [2093, 95, 25],
    [2349, 95, 25],
    [3136, 220, 0]
  ],
  zelda: [
    [1568, 95, 25],
    [1480, 95, 25],
    [1245, 95, 25],
    [880, 95, 25],
    [831, 95, 25],
    [1319, 95, 25],
    [1661, 95, 25],
    [2093, 300, 0]
  ],
  jingle_bells: [
    [1319, 120, 45],
    [1319, 120, 45],
    [1319, 250, 75],
    [1319, 120, 45],
    [1319, 120, 45],
    [1319, 250, 75],
    [1319, 120, 45],
    [1568, 120, 45],
    [1047, 170, 45],
    [1175, 95, 45],
    [1319, 340, 0]
  ],
  imperial: [
    [1760, 240, 60],
    [1760, 240, 60],
    [1760, 240, 60],
    [1397, 180, 45],
    [2093, 75, 35],
    [1760, 240, 60],
    [1397, 180, 45],
    [2093, 75, 35],
    [1760, 380, 0]
  ],
  nokia: [
    [2637, 110, 30],
    [2349, 110, 30],
    [1480, 220, 30],
    [1661, 260, 0]
  ],
  tetris: [
    [1319, 200, 40],
    [988, 100, 30],
    [1047, 100, 30],
    [1175, 200, 40],
    [1047, 100, 30],
    [988, 100, 30],
    [880, 200, 40],
    [880, 100, 30],
    [1047, 100, 30],
    [1319, 260, 0]
  ],
  mission_impossible: [
    [1568, 180, 70],
    [1568, 180, 70],
    [1865, 130, 50],
    [2093, 130, 50],
    [1568, 180, 70],
    [1568, 180, 70],
    [1397, 130, 50],
    [1480, 240, 0]
  ],
  pacman: [
    [988, 95, 25],
    [1976, 95, 25],
    [1480, 95, 25],
    [1245, 95, 25],
    [1976, 65, 20],
    [1480, 140, 25],
    [1245, 240, 0]
  ],
  mario_theme: [
    [1319, 110, 35],
    [1319, 110, 130],
    [1319, 110, 130],
    [1047, 110, 35],
    [1319, 110, 130],
    [1568, 220, 180],
    [784, 240, 0]
  ],
  harry_potter: [
    [988, 170, 35],
    [1319, 240, 35],
    [1568, 110, 30],
    [1480, 170, 35],
    [1319, 300, 40],
    [1976, 170, 35],
    [1760, 360, 40],
    [1480, 380, 0]
  ],
  pirates: [
    [880, 105, 25],
    [1047, 105, 25],
    [1175, 210, 35],
    [1175, 105, 25],
    [1175, 105, 25],
    [1319, 105, 25],
    [1397, 210, 35],
    [1397, 105, 25],
    [1397, 105, 25],
    [1568, 105, 25],
    [1319, 210, 35],
    [1319, 105, 25],
    [1175, 105, 25],
    [1047, 105, 25],
    [1175, 280, 0]
  ],
  pink_panther: [
    [1245, 110, 30],
    [1319, 240, 160],
    [1480, 110, 30],
    [1568, 240, 160],
    [1245, 110, 30],
    [1319, 160, 35],
    [1480, 110, 30],
    [1568, 160, 35],
    [2093, 120, 30],
    [1976, 300, 0]
  ],
  victory: [
    [1047, 90, 30],
    [1047, 90, 30],
    [1047, 90, 30],
    [1047, 240, 45],
    [831, 240, 45],
    [932, 240, 45],
    [1047, 150, 70],
    [932, 95, 30],
    [1047, 380, 0]
  ]
};

function ensureTimers() {
  if (!module.static.timers) {
    module.static.timers = [];
  }
}

function isQuietHours() {
  var d = new Date();
  var mins = d.getHours() * 60 + d.getMinutes();
  if (QUIET_START_MIN > QUIET_END_MIN) {
    return mins >= QUIET_START_MIN || mins < QUIET_END_MIN;
  }
  return mins >= QUIET_START_MIN && mins < QUIET_END_MIN;
}

function stop() {
  ensureTimers();
  module.static.timers.forEach(function (id) {
    try {
      clearTimeout(id);
    } catch (e) {}
  });
  module.static.timers = [];
  try {
    dev["buzzer/enabled"] = false;
  } catch (e) {}
}

function clampVolume(vol) {
  var v = parseInt(vol, 10);
  if (isNaN(v)) return DEFAULT_VOLUME;
  if (v < 1) return 1;
  if (v > 100) return 100;
  return v;
}

function play(name, volume, options) {
  var steps = MELODIES[name];
  if (!steps || !steps.length) {
    log.info("Buzzer: неизвестная мелодия '" + name + "'");
    return false;
  }
  if (options && options.quietRespect && isQuietHours()) {
    log.info("Buzzer: тихие часы, пропуск мелодии '" + name + "'");
    return false;
  }

  stop();
  var vol = clampVolume(volume);
  dev["buzzer/volume"] = vol;
  log.info("Buzzer: play '" + name + "' (volume=" + vol + ")");

  var offset = 0;
  steps.forEach(function (step) {
    var freq = step[0];
    var dur = step[1];
    var gap = step[2] || 0;

    (function (startAt, f, d, g) {
      var idOn = setTimeout(function () {
        if (f > 0) {
          dev["buzzer/frequency"] = f;
          dev["buzzer/enabled"] = true;
        } else {
          dev["buzzer/enabled"] = false;
        }
      }, startAt);
      module.static.timers.push(idOn);

      if (g > 0) {
        var idGap = setTimeout(function () {
          dev["buzzer/enabled"] = false;
        }, startAt + d);
        module.static.timers.push(idGap);
      }
    })(offset, freq, dur, gap);

    offset += dur + gap;
  });

  var idEnd = setTimeout(function () {
    dev["buzzer/enabled"] = false;
    module.static.timers = [];
  }, offset + 10);
  module.static.timers.push(idEnd);
  return true;
}

exports.MELODIES = MELODIES;
exports.play = play;
exports.stop = stop;
exports.isQuietHours = isQuietHours;
