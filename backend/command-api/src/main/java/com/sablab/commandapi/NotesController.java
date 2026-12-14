package com.sablab.commandapi;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/notes")
public class NotesController {

  private final NotesService notes;

  public NotesController(NotesService notes) {
    this.notes = notes;
  }

  public record UpdateStatusRequest(String status) {}

  public record UpdateNoteRequest(String title, String rawText) {}

  @GetMapping
  public List<NotesService.IdeaNote> list(
      @RequestParam(defaultValue = "all") String status,
      @RequestParam(required = false) String q,
      @RequestParam(defaultValue = "50") int limit) {
    return notes.list(status, q, limit);
  }

  @GetMapping("/{id}")
  public NotesService.IdeaNote get(@PathVariable long id) {
    return notes.getById(id);
  }

  @GetMapping(value = "/{id}/markdown", produces = "text/markdown;charset=UTF-8")
  public ResponseEntity<String> markdown(@PathVariable long id) {
    return ResponseEntity.ok()
        .contentType(MediaType.parseMediaType("text/markdown;charset=UTF-8"))
        .body(notes.exportMarkdown(id));
  }

  @PostMapping
  public ResponseEntity<NotesService.IdeaNote> create(
      @RequestBody NotesService.CreateNoteInput body, HttpServletRequest request) {
    NotesService.IdeaNote created = notes.create(body, resolveActor(request));
    return ResponseEntity.status(HttpStatus.CREATED).body(created);
  }

  @PatchMapping("/{id}")
  public NotesService.IdeaNote update(
      @PathVariable long id, @RequestBody UpdateNoteRequest body) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    return notes.update(id, body.title(), body.rawText());
  }

  @PostMapping("/{id}/status")
  public NotesService.IdeaNote updateStatus(
      @PathVariable long id, @RequestBody UpdateStatusRequest body) {
    return notes.updateStatus(id, body == null ? null : body.status());
  }

  @DeleteMapping("/{id}")
  public ResponseEntity<Void> delete(@PathVariable long id) {
    notes.delete(id);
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
}
