package com.sablab.commandapi;

import java.sql.Date;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class VacuumScheduleService {

  private static final Logger LOG = LoggerFactory.getLogger(VacuumScheduleService.class);
  private static final ZoneId MOSCOW_ZONE = ZoneId.of("Europe/Moscow");
  private static final DateTimeFormatter TIME_FMT = DateTimeFormatter.ofPattern("HH:mm");
  private static final DateTimeFormatter SLOT_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm");
  private static final int MIN_BATTERY_PERCENT = 20;
  private static final long ONCE_GRACE_MINUTES = 2;
  private static final Set<String> DOCKED_STATES = Set.of("docked", "charging");

  private final JdbcTemplate jdbc;
  private final MqttCommandPublisher mqtt;
  private final RelayCatalogProperties catalog;
  private final FamilyUserService users;
  private volatile Clock clock = Clock.system(MOSCOW_ZONE);

  public VacuumScheduleService(
      JdbcTemplate jdbc,
      MqttCommandPublisher mqtt,
      RelayCatalogProperties catalog,
      FamilyUserService users) {
    this.jdbc = jdbc;
    this.mqtt = mqtt;
    this.catalog = catalog;
    this.users = users;
  }

  void setClockForTest(Clock testClock) {
    this.clock = testClock != null ? testClock : Clock.system(MOSCOW_ZONE);
  }

  public record VacuumSchedule(
      long id,
      boolean enabled,
      String kind,
      String timeOfDay,
      List<Integer> days,
      LocalDate runDate,
      String label,
      String createdBy,
      String source,
      Instant lastRunAt,
      String lastRunStatus,
      String lastRunDetail,
      Instant createdAt) {}

  public record RunEvaluation(long scheduleId, String status, String detail) {}

  public List<VacuumSchedule> list() {
    return jdbc.query(
        """
        SELECT id, enabled, kind, time_of_day, days_mask, run_date, label,
               created_by, source, last_run_at, last_run_status, last_run_detail, created_at
        FROM vacuum_schedules
        ORDER BY enabled DESC,
                 CASE WHEN kind = 'once' THEN 0 ELSE 1 END ASC,
                 run_date ASC NULLS LAST,
                 time_of_day ASC,
                 id ASC
        """,
        this::mapRow);
  }

  public VacuumSchedule getById(long id) {
    List<VacuumSchedule> rows =
        jdbc.query(
            """
            SELECT id, enabled, kind, time_of_day, days_mask, run_date, label,
                   created_by, source, last_run_at, last_run_status, last_run_detail, created_at
            FROM vacuum_schedules
            WHERE id = ?
            """,
            this::mapRow,
            id);
    if (rows.isEmpty()) {
      throw new CompanionNotFoundException("Vacuum schedule not found: " + id);
    }
    return rows.get(0);
  }

  @Transactional
  public VacuumSchedule create(
      String rawKind,
      String rawTime,
      List<Integer> rawDays,
      String rawRunDate,
      Integer delayMinutes,
      String rawLabel,
      Boolean explicitEnabled,
      String createdBy,
      Long createdByUserId,
      Long telegramUserId,
      String fallbackActor,
      String source) {
    ZonedDateTime now = nowMoscow();
    String kind;
    LocalTime time;
    List<Integer> days;
    LocalDate runDate;

    if (delayMinutes != null) {
      if (delayMinutes < 1 || delayMinutes > 1440) {
        throw new IllegalArgumentException("delayMinutes must be between 1 and 1440");
      }
      ZonedDateTime target = now.plusMinutes(delayMinutes);
      kind = "once";
      time = target.toLocalTime().withSecond(0).withNano(0);
      runDate = target.toLocalDate();
      days = List.of();
    } else {
      kind = normalizeKind(rawKind);
      time = parseTime(rawTime);
      if ("once".equals(kind)) {
        days = List.of();
        runDate = parseRunDate(rawRunDate);
        if (runDate == null) {
          LocalTime nowMinute = now.toLocalTime().withSecond(0).withNano(0);
          runDate = time.isAfter(nowMinute) ? now.toLocalDate() : now.toLocalDate().plusDays(1);
        }
      } else {
        days = normalizeDays(rawDays);
        if (days.isEmpty()) {
          throw new IllegalArgumentException("At least one day of week (1..7) is required");
        }
        runDate = null;
      }
    }

    boolean enabled = explicitEnabled == null || explicitEnabled;
    String label = cleanLabel(rawLabel);
    FamilyUserService.ResolvedActor actor =
        users.resolveActor(createdByUserId, telegramUserId, createdBy, fallbackActor);
    String cleanSource = (source == null || source.isBlank()) ? "panel" : source.trim();
    String timeStr = TIME_FMT.format(time);
    String daysMask = formatDaysMask(days);

    KeyHolder kh = new GeneratedKeyHolder();
    final String finalKind = kind;
    final LocalDate finalRunDate = runDate;
    jdbc.update(
        con -> {
          PreparedStatement ps =
              con.prepareStatement(
                  """
                  INSERT INTO vacuum_schedules
                    (enabled, kind, time_of_day, days_mask, run_date, label, created_by, source)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                  """,
                  new String[] {"id"});
          ps.setBoolean(1, enabled);
          ps.setString(2, finalKind);
          ps.setString(3, timeStr);
          ps.setString(4, daysMask);
          if (finalRunDate != null) {
            ps.setDate(5, Date.valueOf(finalRunDate));
          } else {
            ps.setNull(5, Types.DATE);
          }
          ps.setString(6, label);
          ps.setString(7, actor.displayName());
          ps.setString(8, cleanSource);
          return ps;
        },
        kh);
    Number key = kh.getKey();
    if (key == null) {
      throw new IllegalStateException("Failed to create vacuum schedule");
    }
    return getById(key.longValue());
  }

  @Transactional
  public VacuumSchedule update(
      long id,
      String rawKind,
      String rawTime,
      List<Integer> rawDays,
      String rawRunDate,
      Boolean updateRunDate,
      String rawLabel,
      Boolean explicitEnabled) {
    VacuumSchedule existing = getById(id);
    ZonedDateTime now = nowMoscow();

    String kind = rawKind != null && !rawKind.isBlank() ? normalizeKind(rawKind) : existing.kind();
    LocalTime time =
        rawTime != null && !rawTime.isBlank() ? parseTime(rawTime) : parseTime(existing.timeOfDay());
    List<Integer> days;
    LocalDate runDate;

    if ("once".equals(kind)) {
      days = List.of();
      if (Boolean.TRUE.equals(updateRunDate) || rawRunDate != null) {
        runDate = parseRunDate(rawRunDate);
      } else {
        runDate = existing.runDate();
      }
      if (runDate == null) {
        LocalTime nowMinute = now.toLocalTime().withSecond(0).withNano(0);
        runDate = time.isAfter(nowMinute) ? now.toLocalDate() : now.toLocalDate().plusDays(1);
      }
    } else {
      days = rawDays != null ? normalizeDays(rawDays) : existing.days();
      if (days.isEmpty()) {
        throw new IllegalArgumentException("At least one day of week (1..7) is required");
      }
      runDate = null;
    }

    boolean enabled = explicitEnabled != null ? explicitEnabled : existing.enabled();
    String label = rawLabel != null ? cleanLabel(rawLabel) : existing.label();
    String timeStr = TIME_FMT.format(time);
    String daysMask = formatDaysMask(days);

    final LocalDate finalRunDate = runDate;
    jdbc.update(
        con -> {
          PreparedStatement ps =
              con.prepareStatement(
                  """
                  UPDATE vacuum_schedules
                  SET enabled = ?, kind = ?, time_of_day = ?, days_mask = ?, run_date = ?, label = ?,
                      last_triggered_slot = ''
                  WHERE id = ?
                  """);
          ps.setBoolean(1, enabled);
          ps.setString(2, kind);
          ps.setString(3, timeStr);
          ps.setString(4, daysMask);
          if (finalRunDate != null) {
            ps.setDate(5, Date.valueOf(finalRunDate));
          } else {
            ps.setNull(5, Types.DATE);
          }
          ps.setString(6, label);
          ps.setLong(7, id);
          return ps;
        });
    return getById(id);
  }

  @Transactional
  public VacuumSchedule toggle(long id, Boolean explicitEnabled) {
    VacuumSchedule current = getById(id);
    boolean nextEnabled = explicitEnabled != null ? explicitEnabled : !current.enabled();
    LocalDate nextRunDate = current.runDate();
    if (nextEnabled && "once".equals(current.kind())) {
      ZonedDateTime now = nowMoscow();
      LocalTime time = parseTime(current.timeOfDay());
      LocalDateTime scheduled =
          nextRunDate != null ? LocalDateTime.of(nextRunDate, time) : null;
      if (scheduled == null || !scheduled.isAfter(now.toLocalDateTime().withSecond(0).withNano(0))) {
        LocalTime nowMinute = now.toLocalTime().withSecond(0).withNano(0);
        nextRunDate = time.isAfter(nowMinute) ? now.toLocalDate() : now.toLocalDate().plusDays(1);
      }
    }
    final LocalDate finalRunDate = nextRunDate;
    jdbc.update(
        con -> {
          PreparedStatement ps =
              con.prepareStatement(
                  """
                  UPDATE vacuum_schedules
                  SET enabled = ?, run_date = ?,
                      last_triggered_slot = CASE WHEN ? THEN '' ELSE last_triggered_slot END
                  WHERE id = ?
                  """);
          ps.setBoolean(1, nextEnabled);
          if (finalRunDate != null) {
            ps.setDate(2, Date.valueOf(finalRunDate));
          } else {
            ps.setNull(2, Types.DATE);
          }
          ps.setBoolean(3, nextEnabled);
          ps.setLong(4, id);
          return ps;
        });
    return getById(id);
  }

  @Transactional
  public void delete(long id) {
    int removed = jdbc.update("DELETE FROM vacuum_schedules WHERE id = ?", id);
    if (removed == 0) {
      throw new CompanionNotFoundException("Vacuum schedule not found: " + id);
    }
  }

  @Scheduled(fixedDelay = 15_000L, initialDelay = 10_000L)
  public void scheduledTick() {
    try {
      evaluateDueSchedules();
    } catch (Exception ex) {
      LOG.warn("Vacuum schedule evaluation error: {}", ex.getMessage());
    }
  }

  public List<RunEvaluation> evaluateDueSchedules() {
    ZonedDateTime now = nowMoscow();
    LocalDate today = now.toLocalDate();
    LocalTime currentMinute = now.toLocalTime().withSecond(0).withNano(0);
    LocalDateTime nowDateTime = LocalDateTime.of(today, currentMinute);
    String currentTimeStr = TIME_FMT.format(currentMinute);
    String currentSlot = SLOT_FMT.format(nowDateTime);
    int isoDay = today.getDayOfWeek().getValue();

    List<ScheduleRow> enabledRows =
        jdbc.query(
            """
            SELECT id, enabled, kind, time_of_day, days_mask, run_date, label,
                   created_by, source, last_run_at, last_run_status, last_run_detail,
                   last_triggered_slot, created_at
            FROM vacuum_schedules
            WHERE enabled = TRUE
            ORDER BY id ASC
            """,
            (rs, rowNum) ->
                new ScheduleRow(mapRow(rs, rowNum), rs.getString("last_triggered_slot")));

    List<RunEvaluation> results = new ArrayList<>();
    for (ScheduleRow row : enabledRows) {
      VacuumSchedule schedule = row.schedule();
      if ("once".equals(schedule.kind())) {
        if (schedule.runDate() == null) {
          continue;
        }
        LocalDateTime target = LocalDateTime.of(schedule.runDate(), parseTime(schedule.timeOfDay()));
        if (nowDateTime.isBefore(target)) {
          continue;
        }
        long overdueMin = Duration.between(target, nowDateTime).toMinutes();
        String targetSlot = SLOT_FMT.format(target);
        if (targetSlot.equals(row.lastTriggeredSlot())) {
          continue;
        }
        if (overdueMin > ONCE_GRACE_MINUTES) {
          recordResult(
              schedule.id(),
              false,
              now.toInstant(),
              "missed",
              "Пропущен (время прошло: " + target.toLocalTime().format(TIME_FMT) + ")",
              targetSlot);
          results.add(new RunEvaluation(schedule.id(), "missed", "overdue"));
          continue;
        }
        RunEvaluation eval = executeSafetyCheckedStart(schedule, now.toInstant(), targetSlot, false);
        results.add(eval);
      } else {
        if (!currentTimeStr.equals(schedule.timeOfDay())) {
          continue;
        }
        if (!schedule.days().contains(isoDay)) {
          continue;
        }
        if (currentSlot.equals(row.lastTriggeredSlot())) {
          continue;
        }
        RunEvaluation eval = executeSafetyCheckedStart(schedule, now.toInstant(), currentSlot, true);
        results.add(eval);
      }
    }
    return results;
  }

  private RunEvaluation executeSafetyCheckedStart(
      VacuumSchedule schedule, Instant nowInstant, String slot, boolean keepEnabled) {
    String stateTopic = sensorTopic("vacuum-state", "/devices/RoborockS5Max/controls/state");
    String batteryTopic = sensorTopic("vacuum-battery", "/devices/RoborockS5Max/controls/battery");
    String commandTopic =
        sensorWriteTopic("vacuum-command", "/devices/RoborockS5Max/controls/command/on");

    String rawState = mqtt.cached(stateTopic);
    String state = rawState == null ? "" : rawState.trim().toLowerCase(Locale.ROOT);
    String rawBattery = mqtt.cached(batteryTopic);
    Integer battery = parseBattery(rawBattery);

    if (state.isEmpty() || "unknown".equals(state) || "unavailable".equals(state)) {
      String detail = "Пропущен: нет связи с пылесосом";
      LOG.info("Vacuum schedule #{} skipped: offline (state={})", schedule.id(), rawState);
      recordResult(schedule.id(), keepEnabled, nowInstant, "skipped_offline", detail, slot);
      return new RunEvaluation(schedule.id(), "skipped_offline", detail);
    }

    if (!DOCKED_STATES.contains(state)) {
      String detail = "Пропущен: пылесос не на базе (" + state + ")";
      LOG.info("Vacuum schedule #{} skipped: not docked (state={})", schedule.id(), state);
      recordResult(schedule.id(), keepEnabled, nowInstant, "skipped_not_docked", detail, slot);
      return new RunEvaluation(schedule.id(), "skipped_not_docked", detail);
    }

    if (battery == null || battery < MIN_BATTERY_PERCENT) {
      String detail =
          battery == null
              ? "Пропущен: неизвестный заряд батареи"
              : "Пропущен: низкий заряд (" + battery + "% < " + MIN_BATTERY_PERCENT + "%)";
      LOG.info("Vacuum schedule #{} skipped: low battery ({})", schedule.id(), rawBattery);
      recordResult(schedule.id(), keepEnabled, nowInstant, "skipped_low_battery", detail, slot);
      return new RunEvaluation(schedule.id(), "skipped_low_battery", detail);
    }

    try {
      mqtt.publish(commandTopic, "start");
      String detail = "Запущен (заряд " + battery + "%)";
      LOG.info("Vacuum schedule #{} started Roborock (battery={}%)", schedule.id(), battery);
      recordResult(schedule.id(), keepEnabled, nowInstant, "started", detail, slot);
      return new RunEvaluation(schedule.id(), "started", detail);
    } catch (Exception ex) {
      String detail = "Ошибка отправки команды: " + ex.getMessage();
      LOG.warn("Vacuum schedule #{} failed to publish start: {}", schedule.id(), ex.getMessage());
      recordResult(schedule.id(), keepEnabled, nowInstant, "error", detail, slot);
      return new RunEvaluation(schedule.id(), "error", detail);
    }
  }

  private void recordResult(
      long id,
      boolean nextEnabled,
      Instant runAt,
      String status,
      String detail,
      String slot) {
    jdbc.update(
        """
        UPDATE vacuum_schedules
        SET enabled = ?, last_run_at = ?, last_run_status = ?, last_run_detail = ?, last_triggered_slot = ?
        WHERE id = ?
        """,
        nextEnabled,
        Timestamp.from(runAt),
        status,
        detail,
        slot,
        id);
  }

  private String sensorTopic(String sensorId, String fallback) {
    RelayCatalogProperties.SensorBinding b = catalog.getSensors().get(sensorId);
    return b != null && b.getTopic() != null && !b.getTopic().isBlank() ? b.getTopic() : fallback;
  }

  private String sensorWriteTopic(String sensorId, String fallback) {
    RelayCatalogProperties.SensorBinding b = catalog.getSensors().get(sensorId);
    return b != null && b.getWriteTopic() != null && !b.getWriteTopic().isBlank()
        ? b.getWriteTopic()
        : fallback;
  }

  private ZonedDateTime nowMoscow() {
    return ZonedDateTime.now(clock).withZoneSameInstant(MOSCOW_ZONE);
  }

  private static Integer parseBattery(String raw) {
    if (raw == null || raw.isBlank()) {
      return null;
    }
    try {
      double val = Double.parseDouble(raw.trim().replace("%", ""));
      if (!Double.isFinite(val)) {
        return null;
      }
      return (int) Math.round(val);
    } catch (NumberFormatException ex) {
      return null;
    }
  }

  private static String normalizeKind(String raw) {
    String val = raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
    if (val.isEmpty() || "recurring".equals(val)) {
      return "recurring";
    }
    if ("once".equals(val)) {
      return "once";
    }
    throw new IllegalArgumentException("Invalid schedule kind: " + raw);
  }

  private static LocalTime parseTime(String raw) {
    if (raw == null || raw.isBlank()) {
      throw new IllegalArgumentException("timeOfDay is required (HH:MM)");
    }
    String clean = raw.trim();
    if (clean.length() == 4 && clean.charAt(1) == ':') {
      clean = "0" + clean;
    }
    try {
      return LocalTime.parse(clean, TIME_FMT);
    } catch (DateTimeParseException ex) {
      throw new IllegalArgumentException("Invalid timeOfDay format, expected HH:MM");
    }
  }

  private static LocalDate parseRunDate(String raw) {
    if (raw == null || raw.isBlank()) {
      return null;
    }
    try {
      return LocalDate.parse(raw.trim());
    } catch (DateTimeParseException ex) {
      throw new IllegalArgumentException("Invalid runDate format, expected YYYY-MM-DD");
    }
  }

  private static List<Integer> normalizeDays(List<Integer> rawDays) {
    if (rawDays == null || rawDays.isEmpty()) {
      return List.of();
    }
    Set<Integer> sorted = new TreeSet<>();
    for (Integer d : rawDays) {
      if (d == null || d < 1 || d > 7) {
        throw new IllegalArgumentException("Day of week must be between 1 (Mon) and 7 (Sun)");
      }
      sorted.add(d);
    }
    return List.copyOf(sorted);
  }

  private static String formatDaysMask(List<Integer> days) {
    return days.stream().map(String::valueOf).collect(Collectors.joining(","));
  }

  private static List<Integer> parseDaysMask(String mask) {
    if (mask == null || mask.isBlank()) {
      return List.of();
    }
    Set<Integer> sorted = new TreeSet<>();
    for (String part : mask.split(",")) {
      String clean = part.trim();
      if (!clean.isEmpty()) {
        try {
          int val = Integer.parseInt(clean);
          if (val >= 1 && val <= 7) {
            sorted.add(val);
          }
        } catch (NumberFormatException ignored) {
          // ignore malformed entries
        }
      }
    }
    return List.copyOf(sorted);
  }

  private static String cleanLabel(String raw) {
    if (raw == null) {
      return "";
    }
    String clean = raw.trim();
    return clean.length() > 120 ? clean.substring(0, 120) : clean;
  }

  private VacuumSchedule mapRow(ResultSet rs, int rowNum) throws SQLException {
    Date runDate = rs.getDate("run_date");
    Timestamp lastRunTs = rs.getTimestamp("last_run_at");
    Timestamp createdTs = rs.getTimestamp("created_at");
    return new VacuumSchedule(
        rs.getLong("id"),
        rs.getBoolean("enabled"),
        rs.getString("kind"),
        rs.getString("time_of_day"),
        parseDaysMask(rs.getString("days_mask")),
        runDate == null ? null : runDate.toLocalDate(),
        rs.getString("label"),
        rs.getString("created_by"),
        rs.getString("source"),
        lastRunTs == null ? null : lastRunTs.toInstant(),
        rs.getString("last_run_status"),
        rs.getString("last_run_detail"),
        createdTs == null ? null : createdTs.toInstant());
  }

  private record ScheduleRow(VacuumSchedule schedule, String lastTriggeredSlot) {}
}
