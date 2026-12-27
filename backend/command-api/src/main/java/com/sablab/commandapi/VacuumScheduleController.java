package com.sablab.commandapi;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/vacuum/schedules")
public class VacuumScheduleController {

  private final VacuumScheduleService schedules;

  public VacuumScheduleController(VacuumScheduleService schedules) {
    this.schedules = schedules;
  }

  public record CreateScheduleRequest(
      String kind,
      String timeOfDay,
      List<Integer> days,
      String runDate,
      Integer delayMinutes,
      String label,
      Boolean enabled,
      String createdBy,
      Long createdByUserId,
      Long telegramUserId,
      String source) {}

  public record UpdateScheduleRequest(
      String kind,
      String timeOfDay,
      List<Integer> days,
      String runDate,
      Boolean updateRunDate,
      String label,
      Boolean enabled) {}

  public record ToggleScheduleRequest(Boolean enabled) {}

  @GetMapping
  public List<VacuumScheduleService.VacuumSchedule> list() {
    return schedules.list();
  }

  @PostMapping
  public ResponseEntity<VacuumScheduleService.VacuumSchedule> create(
      @RequestBody CreateScheduleRequest body, HttpServletRequest request) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    String source =
        body.source() != null && !body.source().isBlank() ? body.source() : resolveSource(request);
    VacuumScheduleService.VacuumSchedule created =
        schedules.create(
            body.kind(),
            body.timeOfDay(),
            body.days(),
            body.runDate(),
            body.delayMinutes(),
            body.label(),
            body.enabled(),
            body.createdBy(),
            body.createdByUserId(),
            body.telegramUserId(),
            resolveActor(request),
            source);
    return ResponseEntity.status(HttpStatus.CREATED).body(created);
  }

  @PatchMapping("/{id}")
  public VacuumScheduleService.VacuumSchedule update(
      @PathVariable long id, @RequestBody UpdateScheduleRequest body) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    return schedules.update(
        id,
        body.kind(),
        body.timeOfDay(),
        body.days(),
        body.runDate(),
        body.updateRunDate(),
        body.label(),
        body.enabled());
  }

  @PostMapping("/{id}/toggle")
  public VacuumScheduleService.VacuumSchedule toggle(
      @PathVariable long id, @RequestBody(required = false) ToggleScheduleRequest body) {
    return schedules.toggle(id, body == null ? null : body.enabled());
  }

  @DeleteMapping("/{id}")
  public ResponseEntity<Void> delete(@PathVariable long id) {
    schedules.delete(id);
    return ResponseEntity.noContent().build();
  }

  @ExceptionHandler(IllegalArgumentException.class)
  public ResponseEntity<Map<String, String>> badRequest(IllegalArgumentException ex) {
    return ResponseEntity.badRequest().body(Map.of("error", ex.getMessage()));
  }

  private static String resolveActor(HttpServletRequest request) {
    Object attr = request.getAttribute(AuthService.REQUEST_USER);
    if (attr instanceof AuthUser user) {
      return user.displayName();
    }
    return "";
  }

  private static String resolveSource(HttpServletRequest request) {
    Object attr = request.getAttribute(AuthService.REQUEST_USER);
    if (attr instanceof AuthUser user && "companion".equals(user.role())) {
      return "telegram";
    }
    return "panel";
  }
}
