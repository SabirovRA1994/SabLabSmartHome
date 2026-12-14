package com.sablab.commandapi;

import jakarta.annotation.PostConstruct;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class TrashService {

  private static final Logger LOG = LoggerFactory.getLogger(TrashService.class);

  public static final String TOPIC_TRASH_NEEDED = "/devices/SabLabTasks/controls/trash_needed";
  public static final String TOPIC_TRASH_NEEDED_SET = "/devices/SabLabTasks/controls/trash_needed/on";
  public static final String TOPIC_TRASH_ALERT = "/devices/SabLabTasks/controls/trash_alert";
  public static final String TOPIC_TRASH_ALERT_SET = "/devices/SabLabTasks/controls/trash_alert/on";
  public static final String TOPIC_TEST_DOOR_PULSE = "/devices/SabLabTasks/controls/test_door_pulse/on";

  private final JdbcTemplate jdbc;
  private final MqttCommandPublisher mqtt;
  private final RelayCatalogProperties catalog;
  private final FamilyUserService users;

  public TrashService(
      JdbcTemplate jdbc,
      MqttCommandPublisher mqtt,
      RelayCatalogProperties catalog,
      FamilyUserService users) {
    this.jdbc = jdbc;
    this.mqtt = mqtt;
    this.catalog = catalog;
    this.users = users;
  }

  public record TrashEvent(
      long id,
      String eventType,
      String note,
      String actor,
      Long actorUserId,
      String source,
      Instant createdAt) {}

  public record TrashStatus(
      boolean needed,
      String note,
      String updatedBy,
      Long updatedByUserId,
      String source,
      Instant updatedAt,
      Instant lastRemindedAt,
      boolean doorOpen,
      boolean alertActive,
      List<TrashEvent> recentEvents) {}

  @PostConstruct
  void registerMqttListeners() {
    mqtt.addListener(
        (topic, payload) -> {
          if (TOPIC_TRASH_ALERT.equals(topic) && isTruthy(payload)) {
            LOG.info("Received MQTT trash alert trigger");
            try {
              recordDoorAlert("mqtt", "Открыта входная дверь");
            } catch (Exception ex) {
              LOG.warn("Failed to record MQTT door alert: {}", ex.getMessage());
            }
          }
        });
  }

  public TrashStatus getStatus() {
    Row row = loadStateRow();
    List<TrashEvent> events =
        jdbc.query(
            """
            SELECT id, event_type, note, actor, actor_user_id, source, created_at
            FROM trash_events
            ORDER BY created_at DESC, id DESC
            LIMIT 10
            """,
            this::mapEvent);

    String doorTopic = resolveDoorTopic();
    boolean doorOpen = isTruthy(mqtt.cached(doorTopic));
    boolean alertActive = isTruthy(mqtt.cached(TOPIC_TRASH_ALERT));

    return new TrashStatus(
        row.needed,
        row.note,
        row.updatedBy,
        row.updatedByUserId,
        row.source,
        row.updatedAt,
        row.lastRemindedAt,
        doorOpen,
        alertActive,
        events);
  }

  @Transactional
  public TrashStatus setNeeded(
      boolean needed,
      String note,
      String actor,
      Long actorUserId,
      Long telegramUserId,
      String source) {
    String cleanNote = clean(note, 200);
    FamilyUserService.ResolvedActor resolved =
        users.resolveActor(actorUserId, telegramUserId, actor, "");
    String cleanActor = clean(resolved.displayName(), 64);
    String cleanSource = clean(source, 32);
    if (cleanSource.isEmpty()) {
      cleanSource = "panel";
    }
    Instant now = Instant.now();
    String nextNote = needed ? cleanNote : "";

    jdbc.update(
        """
        UPDATE trash_state
        SET needed = ?, note = ?, updated_by = ?, updated_by_user_id = ?, source = ?, updated_at = ?
        WHERE id = 1
        """,
        needed,
        nextNote,
        cleanActor,
        resolved.userId(),
        cleanSource,
        Timestamp.from(now));

    jdbc.update(
        """
        INSERT INTO trash_events (event_type, note, actor, actor_user_id, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        needed ? "marked_needed" : "marked_done",
        cleanNote,
        cleanActor,
        resolved.userId(),
        cleanSource,
        Timestamp.from(now));

    String mqttValue = needed ? "1" : "0";
    mqtt.remember(TOPIC_TRASH_NEEDED, mqttValue);
    mqtt.publishBestEffort(TOPIC_TRASH_NEEDED_SET, mqttValue, false);
    mqtt.publishBestEffort(TOPIC_TRASH_NEEDED, mqttValue, true);

    if (!needed) {
      mqtt.remember(TOPIC_TRASH_ALERT, "0");
      mqtt.publishBestEffort(TOPIC_TRASH_ALERT_SET, "0", false);
    }

    return getStatus();
  }

  @Transactional
  public TrashStatus recordDoorAlert(String source, String note) {
    Instant now = Instant.now();
    jdbc.update(
        "UPDATE trash_state SET last_reminded_at = ? WHERE id = 1", Timestamp.from(now));
    jdbc.update(
        """
        INSERT INTO trash_events (event_type, note, actor, source, created_at)
        VALUES ('door_alert', ?, 'system', ?, ?)
        """,
        clean(note, 200),
        clean(source, 32),
        Timestamp.from(now));
    return getStatus();
  }

  @Transactional
  public TrashStatus triggerTestAlert(String actor, Long actorUserId) {
    Row current = loadStateRow();
    if (!current.needed) {
      setNeeded(true, "Тест напоминания", actor, actorUserId, null, "panel");
    }
    mqtt.remember(TOPIC_TRASH_ALERT, "1");
    mqtt.publishBestEffort(TOPIC_TEST_DOOR_PULSE, "1", false);
    mqtt.publishBestEffort(TOPIC_TRASH_ALERT, "1", false);
    return recordDoorAlert("test", "Тестовое срабатывание двери");
  }

  private Row loadStateRow() {
    List<Row> rows =
        jdbc.query(
            """
            SELECT needed, note, updated_by, updated_by_user_id, source, updated_at, last_reminded_at
            FROM trash_state
            WHERE id = 1
            """,
            (rs, rowNum) -> {
              long uid = rs.getLong("updated_by_user_id");
              Long updatedByUserId = rs.wasNull() ? null : uid;
              return new Row(
                  rs.getBoolean("needed"),
                  nullToEmpty(rs.getString("note")),
                  nullToEmpty(rs.getString("updated_by")),
                  updatedByUserId,
                  nullToEmpty(rs.getString("source")),
                  toInstant(rs.getTimestamp("updated_at")),
                  toInstant(rs.getTimestamp("last_reminded_at")));
            });
    if (rows.isEmpty()) {
      return new Row(false, "", "system", null, "init", Instant.now(), null);
    }
    return rows.get(0);
  }

  private TrashEvent mapEvent(ResultSet rs, int rowNum) throws SQLException {
    long uid = rs.getLong("actor_user_id");
    Long actorUserId = rs.wasNull() ? null : uid;
    return new TrashEvent(
        rs.getLong("id"),
        nullToEmpty(rs.getString("event_type")),
        nullToEmpty(rs.getString("note")),
        nullToEmpty(rs.getString("actor")),
        actorUserId,
        nullToEmpty(rs.getString("source")),
        toInstant(rs.getTimestamp("created_at")));
  }

  private String resolveDoorTopic() {
    RelayCatalogProperties.SensorBinding binding = catalog.getSensors().get("front-door-open");
    if (binding != null && binding.getTopic() != null && !binding.getTopic().isBlank()) {
      return binding.getTopic();
    }
    return "/devices/SabLabTasks/controls/front_door_open";
  }

  private static boolean isTruthy(String value) {
    if (value == null) {
      return false;
    }
    String normalized = value.trim().toLowerCase();
    return "1".equals(normalized)
        || "true".equals(normalized)
        || "on".equals(normalized)
        || "open".equals(normalized);
  }

  private static Instant toInstant(Timestamp ts) {
    return ts == null ? null : ts.toInstant();
  }

  private static String nullToEmpty(String value) {
    return value == null ? "" : value;
  }

  private static String clean(String value, int maxLen) {
    if (value == null) {
      return "";
    }
    String trimmed = value.trim().replaceAll("\\s+", " ");
    return trimmed.length() <= maxLen ? trimmed : trimmed.substring(0, maxLen).trim();
  }

  private record Row(
      boolean needed,
      String note,
      String updatedBy,
      Long updatedByUserId,
      String source,
      Instant updatedAt,
      Instant lastRemindedAt) {}
}
