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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/tasks")
public class TasksController {

  private final TasksService tasks;
  private final TaskTopicService topics;

  public TasksController(TasksService tasks, TaskTopicService topics) {
    this.tasks = tasks;
    this.topics = topics;
  }

  public record CreateTaskRequest(
      String title,
      String createdBy,
      Long createdByUserId,
      Long telegramUserId,
      String source,
      String dueDate,
      Long topicId) {}

  public record ToggleTaskRequest(Boolean done) {}

  public record UpdateDueDateRequest(String dueDate) {}

  public record UpdateTaskRequest(
      String title, String dueDate, Boolean updateDueDate, Long topicId, Boolean updateTopic) {}

  public record TopicNameRequest(String name) {}

  @GetMapping
  public List<TasksService.HouseholdTask> list(@RequestParam(defaultValue = "100") int limit) {
    return tasks.list(limit);
  }

  @PostMapping
  public ResponseEntity<TasksService.HouseholdTask> create(
      @RequestBody CreateTaskRequest body, HttpServletRequest request) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    String source =
        body.source() != null && !body.source().isBlank() ? body.source() : resolveSource(request);
    TasksService.HouseholdTask created =
        tasks.create(
            body.title(),
            body.createdBy(),
            body.createdByUserId(),
            body.telegramUserId(),
            resolveActor(request),
            source,
            TasksService.parseDueDate(body.dueDate()),
            body.topicId());
    return ResponseEntity.status(HttpStatus.CREATED).body(created);
  }

  @PostMapping("/{id}/toggle")
  public TasksService.HouseholdTask toggle(
      @PathVariable long id, @RequestBody(required = false) ToggleTaskRequest body) {
    return tasks.toggle(id, body == null ? null : body.done());
  }

  @PatchMapping("/{id}")
  public TasksService.HouseholdTask update(
      @PathVariable long id, @RequestBody UpdateTaskRequest body) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    boolean changeDueDate = Boolean.TRUE.equals(body.updateDueDate()) || body.dueDate() != null;
    boolean changeTopic = Boolean.TRUE.equals(body.updateTopic()) || body.topicId() != null;
    return tasks.update(
        id,
        body.title(),
        TasksService.parseDueDate(body.dueDate()),
        changeDueDate,
        body.topicId(),
        changeTopic);
  }

  @PostMapping("/{id}/due-date")
  public TasksService.HouseholdTask updateDueDate(
      @PathVariable long id, @RequestBody(required = false) UpdateDueDateRequest body) {
    return tasks.updateDueDate(id, TasksService.parseDueDate(body == null ? null : body.dueDate()));
  }

  @PostMapping("/clear-done")
  public Map<String, Integer> clearDone(@RequestParam(required = false) String scope) {
    return Map.of("deleted", tasks.clearDone(scope));
  }

  @DeleteMapping("/{id}")
  public ResponseEntity<Void> delete(@PathVariable long id) {
    tasks.delete(id);
    return ResponseEntity.noContent().build();
  }

  @GetMapping("/topics")
  public List<TaskTopicService.TaskTopic> listTopics() {
    return topics.list();
  }

  @PostMapping("/topics")
  public ResponseEntity<TaskTopicService.TaskTopic> createTopic(@RequestBody TopicNameRequest body) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    return ResponseEntity.status(HttpStatus.CREATED).body(topics.create(body.name()));
  }

  @PatchMapping("/topics/{id}")
  public TaskTopicService.TaskTopic renameTopic(
      @PathVariable long id, @RequestBody TopicNameRequest body) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    return topics.rename(id, body.name());
  }

  @DeleteMapping("/topics/{id}")
  public ResponseEntity<Void> deleteTopic(@PathVariable long id) {
    topics.delete(id);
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
