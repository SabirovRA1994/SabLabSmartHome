package com.sablab.commandapi;

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/cycle")
public class CycleTrackerController {

  private final CycleTrackerService service;

  public CycleTrackerController(CycleTrackerService service) {
    this.service = service;
  }

  public record AddEntryRequest(String startDate) {}

  public record UpdateSettingsRequest(Integer cycleLengthDays, Boolean indicatorVisible) {}

  @GetMapping
  public CycleTrackerService.CycleState get() {
    return service.getState();
  }

  @PostMapping("/entries")
  public CycleTrackerService.CycleState addEntry(
      @RequestBody(required = false) AddEntryRequest body) {
    return service.addEntry(body != null ? body.startDate() : null);
  }

  @PutMapping("/current-start")
  public CycleTrackerService.CycleState setCurrentStart(
      @RequestBody(required = false) AddEntryRequest body) {
    return service.setCurrentStartDate(body != null ? body.startDate() : null);
  }

  @DeleteMapping("/entries/{id}")
  public CycleTrackerService.CycleState deleteEntry(@PathVariable long id) {
    return service.deleteEntry(id);
  }

  @PutMapping("/settings")
  public CycleTrackerService.CycleState updateSettings(@RequestBody UpdateSettingsRequest body) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    return service.updateSettings(body.cycleLengthDays(), body.indicatorVisible());
  }

  @ExceptionHandler(IllegalArgumentException.class)
  public ResponseEntity<Map<String, String>> badRequest(IllegalArgumentException ex) {
    return ResponseEntity.badRequest().body(Map.of("error", ex.getMessage()));
  }
}
