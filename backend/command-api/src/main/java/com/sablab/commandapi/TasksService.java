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

  public TasksService(JdbcTemplate jdbc, FamilyUserService users) {
    this.jdbc = jdbc;
    this.users = users;
  }

  public record HouseholdTask(
      long id,
      String title,
      boolean done,
      String createdBy,
      Long createdByUserId,
      String source,
      LocalDate dueDate,
      Instant createdAt,
      Instant doneAt) {}

  public List<HouseholdTask> list(int limit) {
    int safeLimit = Math.max(1, Math.min(limit, 200));
    return jdbc.query(
        """
        SELECT id, title, done, created_by, created_by_user_id, source, due_date, created_at, done_at
        FROM household_tasks
        ORDER BY done ASC, due_date ASC NULLS LAST, created_at DESC, id DESC
        LIMIT ?
        """,
        this::mapTask,
        safeLimit);
  }

  public HouseholdTask getById(long id) {
    List<HouseholdTask> rows =
        jdbc.query(
            """
            SELECT id, title, done, created_by, created_by_user_id, source, due_date, created_at, done_at
            FROM household_tasks
            WHERE id = ?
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
      LocalDate dueDate) {
    String cleanTitle = title == null ? "" : title.trim();
    if (cleanTitle.isEmpty()) {
      throw new IllegalArgumentException("Task title is required");
    }
    if (cleanTitle.length() > 300) {
      cleanTitle = cleanTitle.substring(0, 300);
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
                  INSERT INTO household_tasks (title, done, created_by, created_by_user_id, source, due_date)
                  VALUES (?, FALSE, ?, ?, ?, ?)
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
  public HouseholdTask update(long id, String title, LocalDate dueDate, boolean updateDueDate) {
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
    if (updateDueDate) {
      if (dueDate != null) {
        jdbc.update(
            "UPDATE household_tasks SET title = ?, due_date = ? WHERE id = ?",
            nextTitle,
            Date.valueOf(dueDate),
            id);
      } else {
        jdbc.update(
            "UPDATE household_tasks SET title = ?, due_date = NULL WHERE id = ?", nextTitle, id);
      }
    } else {
      jdbc.update("UPDATE household_tasks SET title = ? WHERE id = ?", nextTitle, id);
    }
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
        createdTs == null ? null : createdTs.toInstant(),
        doneTs == null ? null : doneTs.toInstant());
  }
}
