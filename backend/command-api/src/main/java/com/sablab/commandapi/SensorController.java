package com.sablab.commandapi;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class SensorController {

  private static final long MQTT_READ_TIMEOUT_MS = 4000;

  private final RelayCatalogProperties catalog;
  private final MqttCommandPublisher mqtt;

  public SensorController(RelayCatalogProperties catalog, MqttCommandPublisher mqtt) {
    this.catalog = catalog;
    this.mqtt = mqtt;
  }

  @GetMapping("/sensors")
  public Map<String, Map<String, String>> all() {
    Map<String, Map<String, String>> body = new LinkedHashMap<>();
    catalog
        .getSensors()
        .forEach(
            (id, binding) -> {
              Map<String, String> item = new LinkedHashMap<>();
              item.put("id", id);
              item.put("topic", binding.getTopic() != null ? binding.getTopic() : "");
              item.put("value", nullToEmpty(mqtt.cached(binding.getTopic())));
              item.put("unit", binding.getUnit());
              body.put(id, item);
            });
    return body;
  }

  @GetMapping("/snapshot")
  public Map<String, Object> snapshot() {
    Map<String, Object> relays = new LinkedHashMap<>();
    catalog
        .getRelays()
        .forEach(
            (id, binding) -> {
              String value = nullToEmpty(mqtt.cached(binding.resolveStateTopic()));
              Map<String, Object> item = new LinkedHashMap<>();
              item.put("id", id);
              item.put("topic", binding.getTopic());
              item.put("value", value);
              item.put("on", isOn(value));
              relays.put(id, item);
            });
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("relays", relays);
    body.put("sensors", all());
    return body;
  }

  @GetMapping("/sensors/{id}")
  public Map<String, String> read(@PathVariable String id) {
    RelayCatalogProperties.SensorBinding binding = catalog.getSensors().get(id);
    if (binding == null || binding.getTopic() == null || binding.getTopic().isBlank()) {
      throw new SensorNotFoundException(id);
    }
    String value = mqtt.read(binding.getTopic(), MQTT_READ_TIMEOUT_MS);
    Map<String, String> body = new LinkedHashMap<>();
    body.put("id", id);
    body.put("topic", binding.getTopic());
    body.put("value", value);
    body.put("unit", binding.getUnit());
    body.put("status", "ok");
    return body;
  }

  @PostMapping("/sensors/{id}")
  public ResponseEntity<Map<String, String>> write(
      @PathVariable String id, @RequestBody Map<String, String> body) {
    RelayCatalogProperties.SensorBinding binding = catalog.getSensors().get(id);
    if (binding == null || binding.getTopic() == null || binding.getTopic().isBlank()) {
      throw new SensorNotFoundException(id);
    }
    if (!binding.isWritable()) {
      throw new SensorNotWritableException(id);
    }
    String value = body == null ? "" : String.valueOf(body.getOrDefault("value", "")).trim();
    if (value.isEmpty() || "null".equals(value)) {
      return ResponseEntity.badRequest().body(Map.of("error", "value required"));
    }
    String topic = binding.resolveWriteTopic();
    String payload = binding.resolveWritePayload(value);
    mqtt.publish(topic, payload);
    mqtt.remember(binding.getTopic(), value);
    return ResponseEntity.accepted()
        .body(
            Map.of(
                "id", id,
                "topic", topic,
                "payload", payload,
                "status", "accepted"));
  }

  private static String nullToEmpty(String value) {
    return value == null ? "" : value;
  }

  private static boolean isOn(String value) {
    if (value == null) {
      return false;
    }
    String normalized = value.trim().toLowerCase();
    return "1".equals(normalized)
        || "true".equals(normalized)
        || "on".equals(normalized)
        || "heat".equals(normalized);
  }
}
