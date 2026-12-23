package com.sablab.commandapi;

import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class TaskTopicService {

  private final JdbcTemplate jdbc;

  public TaskTopicService(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public record TaskTopic(long id, String name, int sortOrder, Instant createdAt) {}

  public List<TaskTopic> list() {
    return jdbc.query(
        """
        SELECT id, name, sort_order, created_at
        FROM task_topics
        ORDER BY sort_order ASC, id ASC
        """,
        this::mapTopic);
  }

  public TaskTopic getById(long id) {
    List<TaskTopic> rows =
        jdbc.query(
            """
            SELECT id, name, sort_order, created_at
            FROM task_topics
            WHERE id = ?
            """,
            this::mapTopic,
            id);
    if (rows.isEmpty()) {
      throw new CompanionNotFoundException("Task topic not found: " + id);
    }
    return rows.get(0);
  }

  @Transactional
  public TaskTopic create(String rawName) {
    String cleanName = normalizeName(rawName);
    ensureUnique(cleanName, null);
    Integer maxOrder = jdbc.queryForObject("SELECT MAX(sort_order) FROM task_topics", Integer.class);
    int nextOrder = (maxOrder == null ? 0 : maxOrder) + 10;

    KeyHolder kh = new GeneratedKeyHolder();
    jdbc.update(
        con -> {
          PreparedStatement ps =
              con.prepareStatement(
                  "INSERT INTO task_topics (name, sort_order) VALUES (?, ?)",
                  new String[] {"id"});
          ps.setString(1, cleanName);
          ps.setInt(2, nextOrder);
          return ps;
        },
        kh);
    Number key = kh.getKey();
    if (key == null) {
      throw new IllegalStateException("Failed to create task topic");
    }
    return getById(key.longValue());
  }

  @Transactional
  public TaskTopic rename(long id, String rawName) {
    getById(id);
    String cleanName = normalizeName(rawName);
    ensureUnique(cleanName, id);
    jdbc.update("UPDATE task_topics SET name = ? WHERE id = ?", cleanName, id);
    return getById(id);
  }

  @Transactional
  public void delete(long id) {
    int removed = jdbc.update("DELETE FROM task_topics WHERE id = ?", id);
    if (removed == 0) {
      throw new CompanionNotFoundException("Task topic not found: " + id);
    }
  }

  private void ensureUnique(String name, Long excludeId) {
    String lower = name.toLowerCase(Locale.ROOT);
    for (TaskTopic existing : list()) {
      if (excludeId != null && existing.id() == excludeId) {
        continue;
      }
      if (existing.name().toLowerCase(Locale.ROOT).equals(lower)) {
        throw new IllegalArgumentException("Тема с таким названием уже существует");
      }
    }
  }

  private static String normalizeName(String raw) {
    String clean = raw == null ? "" : raw.trim().replaceAll("\\s+", " ");
    if (clean.isEmpty()) {
      throw new IllegalArgumentException("Название темы не может быть пустым");
    }
    if (clean.length() > 64) {
      clean = clean.substring(0, 64).trim();
    }
    return clean;
  }

  private TaskTopic mapTopic(ResultSet rs, int rowNum) throws SQLException {
    Timestamp ts = rs.getTimestamp("created_at");
    return new TaskTopic(
        rs.getLong("id"),
        rs.getString("name"),
        rs.getInt("sort_order"),
        ts == null ? null : ts.toInstant());
  }
}
