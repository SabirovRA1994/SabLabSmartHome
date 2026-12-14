package com.sablab.commandapi;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/trash")
public class TrashController {

  private final TrashService trash;

  public TrashController(TrashService trash) {
    this.trash = trash;
  }

  public record SetTrashRequest(
      boolean needed,
      String note,
      String actor,
      Long actorUserId,
      Long telegramUserId,
      String source) {}

  @GetMapping
  public TrashService.TrashStatus status() {
    return trash.getStatus();
  }

  @PostMapping
  public TrashService.TrashStatus update(
      @RequestBody SetTrashRequest body, HttpServletRequest request) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    String actor = resolveActor(body.actor(), request);
    String source =
        body.source() != null && !body.source().isBlank() ? body.source() : resolveSource(request);
    return trash.setNeeded(
        body.needed(), body.note(), actor, body.actorUserId(), body.telegramUserId(), source);
  }

  @PostMapping("/test-alert")
  public TrashService.TrashStatus testAlert(HttpServletRequest request) {
    return trash.triggerTestAlert(resolveActor(null, request), null);
  }

  private static String resolveActor(String explicit, HttpServletRequest request) {
    if (explicit != null && !explicit.isBlank()) {
      return explicit.trim();
    }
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
