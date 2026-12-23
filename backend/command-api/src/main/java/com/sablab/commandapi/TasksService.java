package com.sablab.commandapi;

import java.sql.Date;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class TasksService {

  private final JdbcTemplate jdbc;
  private final FamilyUserService users;
  private final TaskTopicService topics;

  public TasksService(JdbcTemplate jdbc, FamilyUserService users, TaskTopicService topics) {
    this.jdbc = jdbc;
    this.users = users;
    this.topics = topics;
  }

  public record HouseholdTask(
      long id,
      String title,
      boolean done,
      String createdBy,
      Long createdByUserId,
      String source,
      LocalDate dueDate,
      Long topicId,
      String topicName,
      Instant createdAt,
      Instant doneAt) {}

  public List<HouseholdTask> list(int limit) {
    int safeLimit = Math.max(1, Math.min(limit, 200));
    return jdbc.query(
        """
        SELECT t.id, t.title, t.done, t.created_by, t.created_by_user_id, t.source,
               t.due_date, t.topic_id, tt.name AS topic_name, t.created_at, t.done_at
        FROM household_tasks t
        LEFT JOIN task_topics tt ON tt.id = t.topic_id
        ORDER BY t.done ASC, t.due_date ASC NULLS LAST, t.created_at DESC, t.id DESC
        LIMIT ?
        """,
        this::mapTask,
        safeLimit);
  }

  public HouseholdTask getById(long id) {
    List<HouseholdTask> rows =
        jdbc.query(
            """
            SELECT t.id, t.title, t.done, t.created_by, t.created_by_user_id, t.source,
                   t.due_date, t.topic_id, tt.name AS topic_name, t.created_at, t.done_at
            FROM household_tasks t
            LEFT JOIN task_topics tt ON tt.id = t.topic_id
            WHERE t.id = ?
            """,
            this::mapTask,
            id);
    if (rows.isEmpty()) {
      throw new CompanionNotFoundException("Task not found: " + id);
    }
    return rows.get(0);
  }

  public static LocalDate parseDueDate(String raw) {
    if (raw == null || raw.isBlank()) {
      return null;
    }
    try {
      return LocalDate.parse(raw.trim());
    } catch (DateTimeParseException ex) {
      throw new IllegalArgumentException("Invalid dueDate format, expected YYYY-MM-DD");
    }
  }

  @Transactional
  public HouseholdTask create(
      String title,
      String createdBy,
      Long createdByUserId,
      Long telegramUserId,
      String fallbackActor,
      String source,
      LocalDate dueDate,
      Long topicId) {
    String cleanTitle = title == null ? "" : title.trim();
    if (cleanTitle.isEmpty()) {
      throw new IllegalArgumentException("Task title is required");
    }
    if (cleanTitle.length() > 300) {
      cleanTitle = cleanTitle.substring(0, 300);
    }
    if (topicId != null) {
      topics.getById(topicId);
    }
    FamilyUserService.ResolvedActor actor =
        users.resolveActor(createdByUserId, telegramUserId, createdBy, fallbackActor);
    String cleanSource = (source == null || source.isBlank()) ? "panel" : source.trim();

    KeyHolder kh = new GeneratedKeyHolder();
    final String finalTitle = cleanTitle;
    jdbc.update(
        con -> {
          PreparedStatement ps =
              con.prepareStatement(
                  """
                  INSERT INTO household_tasks (title, done, created_by, created_by_user_id, source, due_date, topic_id)
                  VALUES (?, FALSE, ?, ?, ?, ?, ?)
                  """,
                  new String[] {"id"});
          ps.setString(1, finalTitle);
          ps.setString(2, actor.displayName());
          if (actor.userId() != null) {
            ps.setLong(3, actor.userId());
          } else {
            ps.setNull(3, Types.BIGINT);
          }
          ps.setString(4, cleanSource);
          if (dueDate != null) {
            ps.setDate(5, Date.valueOf(dueDate));
          } else {
            ps.setNull(5, Types.DATE);
          }
          if (topicId != null) {
            ps.setLong(6, topicId);
          } else {
            ps.setNull(6, Types.BIGINT);
          }
          return ps;
        },
        kh);
    Number key = kh.getKey();
    if (key == null) {
      throw new IllegalStateException("Failed to create task");
    }
    return getById(key.longValue());
  }

  @Transactional
  public HouseholdTask update(
      long id,
      String title,
      LocalDate dueDate,
      boolean updateDueDate,
      Long topicId,
      boolean updateTopic) {
    HouseholdTask existing = getById(id);
    String nextTitle = existing.title();
    if (title != null) {
      String cleanTitle = title.trim();
      if (cleanTitle.isEmpty()) {
        throw new IllegalArgumentException("Task title must not be blank");
      }
      if (cleanTitle.length() > 300) {
        cleanTitle = cleanTitle.substring(0, 300);
      }
      nextTitle = cleanTitle;
    }
    LocalDate nextDueDate = updateDueDate ? dueDate : existing.dueDate();
    Long nextTopicId = existing.topicId();
    if (updateTopic) {
      if (topicId != null) {
        topics.getById(topicId);
      }
      nextTopicId = topicId;
    }
    final String finalTitle = nextTitle;
    final LocalDate finalDue = nextDueDate;
    final Long finalTopicId = nextTopicId;
    jdbc.update(
        con -> {
          PreparedStatement ps =
              con.prepareStatement(
                  "UPDATE household_tasks SET title = ?, due_date = ?, topic_id = ? WHERE id = ?");
          ps.setString(1, finalTitle);
          if (finalDue != null) {
            ps.setDate(2, Date.valueOf(finalDue));
          } else {
            ps.setNull(2, Types.DATE);
          }
          if (finalTopicId != null) {
            ps.setLong(3, finalTopicId);
          } else {
            ps.setNull(3, Types.BIGINT);
          }
          ps.setLong(4, id);
          return ps;
        });
    return getById(id);
  }

  @Transactional
  public HouseholdTask updateDueDate(long id, LocalDate dueDate) {
    getById(id);
    if (dueDate != null) {
      jdbc.update("UPDATE household_tasks SET due_date = ? WHERE id = ?", Date.valueOf(dueDate), id);
    } else {
      jdbc.update("UPDATE household_tasks SET due_date = NULL WHERE id = ?", id);
    }
    return getById(id);
  }

  @Transactional
  public HouseholdTask toggle(long id, Boolean explicitDone) {
    HouseholdTask current = getById(id);
    boolean nextDone = explicitDone != null ? explicitDone : !current.done();
    Timestamp doneAt = nextDone ? Timestamp.from(Instant.now()) : null;
    jdbc.update(
        "UPDATE household_tasks SET done = ?, done_at = ? WHERE id = ?", nextDone, doneAt, id);
    return getById(id);
  }

  @Transactional
  public void delete(long id) {
    int removed = jdbc.update("DELETE FROM household_tasks WHERE id = ?", id);
    if (removed == 0) {
      throw new CompanionNotFoundException("Task not found: " + id);
    }
  }

  @Transactional
  public int clearDone(String scope) {
    if ("dated".equalsIgnoreCase(scope)) {
      return jdbc.update("DELETE FROM household_tasks WHERE done = TRUE AND due_date IS NOT NULL");
    }
    if ("undated".equalsIgnoreCase(scope)) {
      return jdbc.update("DELETE FROM household_tasks WHERE done = TRUE AND due_date IS NULL");
    }
    return jdbc.update("DELETE FROM household_tasks WHERE done = TRUE");
  }

  private HouseholdTask mapTask(ResultSet rs, int rowNum) throws SQLException {
    long uid = rs.getLong("created_by_user_id");
    Long userId = rs.wasNull() ? null : uid;
    Date due = rs.getDate("due_date");
    long tid = rs.getLong("topic_id");
    Long topicId = rs.wasNull() ? null : tid;
    String topicName = rs.getString("topic_name");
    Timestamp createdTs = rs.getTimestamp("created_at");
    Timestamp doneTs = rs.getTimestamp("done_at");
    return new HouseholdTask(
        rs.getLong("id"),
        rs.getString("title"),
        rs.getBoolean("done"),
        rs.getString("created_by"),
        userId,
        rs.getString("source"),
        due == null ? null : due.toLocalDate(),
        topicId,
        topicName,
        createdTs == null ? null : createdTs.toInstant(),
        doneTs == null ? null : doneTs.toInstant());
  }
}
