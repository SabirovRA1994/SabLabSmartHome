package com.sablab.commandapi;

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/settings/ui")
public class UiSettingsController {

  private final UiSettingsService settings;

  public UiSettingsController(UiSettingsService settings) {
    this.settings = settings;
  }

  public record UpdateSettingRequest(String value) {}

  @GetMapping
  public Map<String, String> all() {
    return settings.all();
  }

  @PutMapping("/{key}")
  public Map<String, String> update(
      @PathVariable String key, @RequestBody UpdateSettingRequest body) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    return settings.update(key, body.value());
  }

  @ExceptionHandler(IllegalArgumentException.class)
  public ResponseEntity<Map<String, String>> badRequest(IllegalArgumentException ex) {
    return ResponseEntity.badRequest().body(Map.of("error", ex.getMessage()));
  }
}
