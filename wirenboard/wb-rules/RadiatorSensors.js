// =============================================================================
// Публикация температуры с внешних датчиков на термоголовки SONOFF TRVZB.
//
// Каждые 5 минут отправляет {"external_temperature_input": <°C>} в
// zigbee2mqtt/<Valve>/set (округление до 0.1 °C, защита диапазона 5..45 °C).
//
// Режим temperature_sensor_select ("internal" / "external") это правило
// НЕ переключает — режим выставляется вручную в Zigbee2MQTT.
//
// Текущие привязки:
//   - BedroomThermostaticValve   <- wb-msw-v4_212/Temperature (Спальня)
//   - ChildroomThermostaticValve <- wb-msw-v4_239/Temperature (Гостиная)
//   - KitchenThermostaticValve   — на встроенном датчике (не в списке)
// =============================================================================

var PUBLISH_INTERVAL_MS = 5 * 60 * 1000; // 5 минут
var FIRST_SYNC_DELAY_MS = 10 * 1000;     // первый прогон через 10 с после загрузки правила
var MIN_VALID_TEMP = 5.0;
var MAX_VALID_TEMP = 45.0;

var BINDINGS = [
  {
    title: "Спальня",
    valve: "BedroomThermostaticValve",
    sensor: "wb-msw-v4_212/Temperature"
  },
  {
    title: "Детская (от гостиной)",
    valve: "ChildroomThermostaticValve",
    sensor: "wb-msw-v4_239/Temperature"
  }
  // Кухня (KitchenThermostaticValve) пока работает на встроенном датчике (internal).
];

function publishExternalTemperatures() {
  BINDINGS.forEach(function (item) {
    var raw = parseFloat(dev[item.sensor]);
    if (isNaN(raw) || raw < MIN_VALID_TEMP || raw > MAX_VALID_TEMP) {
      log.info(
        "RadiatorSensors: " +
          item.valve +
          " пропуск — некорректное значение " +
          item.sensor +
          "=" +
          dev[item.sensor]
      );
      return;
    }

    var temp = Math.round(raw * 10) / 10;
    var topic = "zigbee2mqtt/" + item.valve + "/set";
    var payload = JSON.stringify({ external_temperature_input: temp });

    publish(topic, payload, 1, false);
    log.info(
      "RadiatorSensors: " +
        item.valve +
        " <- " +
        temp +
        "°C (" +
        item.sensor +
        ")"
    );
  });
}

setTimeout(function () {
  publishExternalTemperatures();
}, FIRST_SYNC_DELAY_MS);

setInterval(function () {
  publishExternalTemperatures();
}, PUBLISH_INTERVAL_MS);
