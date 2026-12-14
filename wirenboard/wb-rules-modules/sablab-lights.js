var LIGHTS = [
  "wb-mr6cu_74/K6",
  "wb-mr6cu_168/K6",
  "wb-mr6cu_168/K5",
  "wb-mr6cu_74/K1",
  "wb-mr6cu_74/K2",
  "wb-mr6cu_168/K2",
  "wb-mr6cu_168/K3",
  "wb-mr6cu_74/K3",
  "wb-mr6cu_74/K4"
];

// Гасит все линии света, кроме одной (строка) или списка (массив).
function turnOffAllExcept(exceptions) {
  var keep = [];
  if (Array.isArray(exceptions)) {
    keep = exceptions;
  } else if (exceptions) {
    keep = [exceptions];
  }
  log.info("Master Switch: Выборочное выключение. Исключения: " + (keep.length ? keep.join(", ") : "нет"));

  LIGHTS.forEach(function (light) {
    if (keep.indexOf(light) === -1) {
      dev[light] = false;
    }
  });
}

exports.LIGHTS = LIGHTS;
exports.turnOffAllExcept = turnOffAllExcept;
