package com.sablab.commandapi;

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class RelayController {

  private final RelayCatalogProperties catalog;
  private final MqttCommandPublisher publisher;

  public RelayController(RelayCatalogProperties catalog, MqttCommandPublisher publisher) {
    this.catalog = catalog;
    this.publisher = publisher;
  }

  @GetMapping("/health")
  public Map<String, String> health() {
    return Map.of("status", "ok", "service", "command-api");
  }

  @GetMapping("/relays")
  public Map<String, RelayCatalogProperties.RelayBinding> relays() {
    return catalog.getRelays();
  }

  @PostMapping("/relays/{id}/on")
  public ResponseEntity<Map<String, String>> on(@PathVariable String id) {
    return command(id, true);
  }

  @PostMapping("/relays/{id}/off")
  public ResponseEntity<Map<String, String>> off(@PathVariable String id) {
    return command(id, false);
  }

  @PostMapping("/relays/{id}/toggle")
  public ResponseEntity<Map<String, String>> toggle(@PathVariable String id) {
    return on(id);
  }

  private ResponseEntity<Map<String, String>> command(String id, boolean on) {
    RelayCatalogProperties.RelayBinding binding = catalog.getRelays().get(id);
    if (binding == null) {
      throw new RelayNotFoundException(id);
    }
    String payload = on ? binding.getOnPayload() : binding.getOffPayload();
    publisher.publish(binding.getTopic(), payload);
    publisher.remember(binding.resolveStateTopic(), binding.resolveRememberedState(on));
    return ResponseEntity.accepted()
        .body(
            Map.of(
                "id", id,
                "topic", binding.getTopic(),
                "payload", payload,
                "status", "accepted"));
  }
}
