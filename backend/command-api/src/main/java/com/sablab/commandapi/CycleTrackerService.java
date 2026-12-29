package com.sablab.commandapi;

import java.sql.Date;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CycleTrackerService {

  public static final int DEFAULT_CYCLE_LENGTH = 28;
  public static final int MIN_CYCLE_LENGTH = 21;
  public static final int MAX_CYCLE_LENGTH = 45;
  private static final int SAME_CYCLE_EDIT_WINDOW_DAYS = 14;
  private static final int MAX_FUTURE_SHIFT_DAYS = 14;
  private static final int UPCOMING_PLANS_COUNT = 3;
  private static final ZoneId DEFAULT_ZONE = ZoneId.of("Europe/Moscow");

  private final JdbcTemplate jdbc;
  private volatile Clock clock = Clock.system(DEFAULT_ZONE);

  public CycleTrackerService(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  void setClockForTest(Clock testClock) {
    this.clock = testClock != null ? testClock : Clock.system(DEFAULT_ZONE);
  }

  public record CycleEntryView(long id, String startDate, Integer lengthDays) {}

  public record CycleState(
      int cycleLengthDays,
      boolean indicatorVisible,
      String today,
      String lastStartDate,
      boolean autoRolled,
      Integer dayOfCycle,
      Integer weekNumber,
      String color,
      String nextExpectedDate,
      List<String> upcomingDates,
      int overdueDays,
      Integer averageLengthDays,
      List<CycleEntryView> entries) {}

  private record SettingsRow(int cycleLengthDays, boolean indicatorVisible) {}

  private record RawEntry(long id, LocalDate startDate) {}

  public CycleState getState() {
    SettingsRow settings = loadSettings();
    List<RawEntry> raw = loadEntries();
    LocalDate today = LocalDate.now(clock);

    // Separate past/current entries (<= today) from an explicit future postponement (> today)
    LocalDate futurePlanned = null;
    List<RawEntry> pastOrToday = new ArrayList<>();
    for (RawEntry entry : raw) {
      if (entry.startDate().isAfter(today)) {
        // Keep the earliest future planned date
        if (futurePlanned == null || entry.startDate().isBefore(futurePlanned)) {
          futurePlanned = entry.startDate();
        }
      } else {
        pastOrToday.add(entry);
      }
    }

    // Compute interval lengths between consecutive past/current starts (newest first)
    List<CycleEntryView> views = new ArrayList<>(raw.size());
    int sumLen = 0;
    int countLen = 0;
    for (int i = 0; i < raw.size(); i++) {
      RawEntry curr = raw.get(i);
      Integer len = null;
      if (i > 0) {
        long diff = ChronoUnit.DAYS.between(curr.startDate(), raw.get(i - 1).startDate());
        if (diff > 0 && diff <= 90) {
          len = (int) diff;
          if (!raw.get(i - 1).startDate().isAfter(today)
              && diff >= 18
              && diff <= MAX_CYCLE_LENGTH
              && countLen < 6) {
            sumLen += (int) diff;
            countLen++;
          }
        }
      }
      views.add(new CycleEntryView(curr.id(), curr.startDate().toString(), len));
    }
    Integer averageLength = countLen > 0 ? Math.round((float) sumLen / countLen) : null;

    if (pastOrToday.isEmpty()) {
      return new CycleState(
          settings.cycleLengthDays(),
          settings.indicatorVisible(),
          today.toString(),
          null,
          false,
          null,
          null,
          "none",
          futurePlanned != null ? futurePlanned.toString() : null,
          futurePlanned != null ? buildUpcoming(futurePlanned, settings.cycleLengthDays(), true) : List.of(),
          0,
          averageLength,
          views);
    }

    int cycleLen = settings.cycleLengthDays();
    LocalDate lastRecorded = pastOrToday.get(0).startDate();
    long daysSinceRecorded = ChronoUnit.DAYS.between(lastRecorded, today);

    LocalDate effectiveStart;
    boolean autoRolled;
    LocalDate nextExpected;
    int day;
    int overdue;

    if (futurePlanned != null) {
      // User explicitly shifted the next cycle start to a future date (delay):
      // stay on the current cycle (week 4 / red if past cycleLen) until futurePlanned arrives.
      effectiveStart = lastRecorded;
      autoRolled = false;
      day = Math.max(1, (int) daysSinceRecorded + 1);
      overdue = Math.max(0, day - cycleLen);
      nextExpected = futurePlanned;
    } else {
      // Planned date automatically becomes the active start date once cycleLen days pass.
      long completedCycles = daysSinceRecorded / cycleLen;
      effectiveStart = lastRecorded.plusDays(completedCycles * (long) cycleLen);
      autoRolled = completedCycles > 0;
      day = Math.max(1, (int) ChronoUnit.DAYS.between(effectiveStart, today) + 1);
      overdue = 0;
      nextExpected = effectiveStart.plusDays(cycleLen);
    }

    int week = computeWeek(day, cycleLen);
    String color = colorForWeek(week);
    List<String> upcoming = buildUpcoming(nextExpected, cycleLen, true);

    return new CycleState(
        cycleLen,
        settings.indicatorVisible(),
        today.toString(),
        effectiveStart.toString(),
        autoRolled,
        day,
        week,
        color,
        nextExpected.toString(),
        upcoming,
        overdue,
        averageLength,
        views);
  }

  private static List<String> buildUpcoming(LocalDate firstNext, int cycleLen, boolean includeFirst) {
    List<String> out = new ArrayList<>(UPCOMING_PLANS_COUNT);
    for (int i = 0; i < UPCOMING_PLANS_COUNT; i++) {
      LocalDate d = includeFirst ? firstNext.plusDays((long) i * cycleLen) : firstNext.plusDays((long) (i + 1) * cycleLen);
      out.add(d.toString());
    }
    return out;
  }

  /**
   * Proportional split of [1..cycleLen] into 4 equal quarters (weeks 1..4).
   * Days beyond cycleLen remain in week 4 (orange).
   */
  static int computeWeek(int dayOfCycle, int cycleLengthDays) {
    int safeLen = Math.max(MIN_CYCLE_LENGTH, Math.min(MAX_CYCLE_LENGTH, cycleLengthDays));
    if (dayOfCycle <= 1) {
      return 1;
    }
    if (dayOfCycle > safeLen) {
      return 4;
    }
    int quarter = (int) Math.floor(((dayOfCycle - 1) * 4.0) / safeLen) + 1;
    return Math.max(1, Math.min(4, quarter));
  }

  static String colorForWeek(int week) {
    return switch (week) {
      case 1 -> "red";
      case 2 -> "green";
      case 3 -> "blue";
      case 4 -> "orange";
      default -> "none";
    };
  }

  @Transactional
  public CycleState setCurrentStartDate(String rawStartDate) {
    LocalDate today = LocalDate.now(clock);
    LocalDate date = parseDateOrToday(rawStartDate, today);

    List<RawEntry> raw = loadEntries();
    boolean hasPast = raw.stream().anyMatch(e -> !e.startDate().isAfter(today));

    if (!hasPast && date.isAfter(today)) {
      throw new IllegalArgumentException("Первая дата начала не может быть в будущем");
    }
    if (date.isAfter(today.plusDays(MAX_FUTURE_SHIFT_DAYS))) {
      throw new IllegalArgumentException(
          "Плановую дату можно сдвинуть вперёд не более чем на " + MAX_FUTURE_SHIFT_DAYS + " дней");
    }
    if (date.isBefore(today.minusYears(5))) {
      throw new IllegalArgumentException("Дата слишком далеко в прошлом");
    }

    // Remove any obsolete future postponement markers when setting a new date
    jdbc.update("DELETE FROM cycle_entries WHERE start_date > ?", Date.valueOf(today));

    // Reload past/current entries to decide: edit latest start in place vs record a new cycle
    List<RawEntry> past = loadEntries();
    if (!past.isEmpty()) {
      RawEntry latest = past.get(0);
      long diffFromLatest = Math.abs(ChronoUnit.DAYS.between(latest.startDate(), date));
      if (!date.isAfter(today) && diffFromLatest < SAME_CYCLE_EDIT_WINDOW_DAYS) {
        if (!latest.startDate().equals(date)) {
          // Ensure no duplicate date collision
          jdbc.update(
              "DELETE FROM cycle_entries WHERE start_date = ? AND id <> ?",
              Date.valueOf(date),
              latest.id());
          jdbc.update(
              "UPDATE cycle_entries SET start_date = ? WHERE id = ?",
              Date.valueOf(date),
              latest.id());
        }
        return getState();
      }
    }

    insertIfAbsent(date);
    return getState();
  }

  @Transactional
  public CycleState addEntry(String rawStartDate) {
    return setCurrentStartDate(rawStartDate);
  }

  @Transactional
  public CycleState deleteEntry(long id) {
    int deleted = jdbc.update("DELETE FROM cycle_entries WHERE id = ?", id);
    if (deleted == 0) {
      throw new IllegalArgumentException("Запись не найдена");
    }
    return getState();
  }

  @Transactional
  public CycleState updateSettings(Integer cycleLengthDays, Boolean indicatorVisible) {
    SettingsRow current = loadSettings();
    int nextLen = current.cycleLengthDays();
    boolean nextVisible = current.indicatorVisible();

    if (cycleLengthDays != null) {
      if (cycleLengthDays < MIN_CYCLE_LENGTH || cycleLengthDays > MAX_CYCLE_LENGTH) {
        throw new IllegalArgumentException(
            "Длина цикла должна быть от " + MIN_CYCLE_LENGTH + " до " + MAX_CYCLE_LENGTH + " дней");
      }
      nextLen = cycleLengthDays;
    }
    if (indicatorVisible != null) {
      nextVisible = indicatorVisible;
    }

    int updated =
        jdbc.update(
            "UPDATE cycle_settings SET cycle_length_days = ?, indicator_visible = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1",
            nextLen,
            nextVisible);
    if (updated == 0) {
      jdbc.update(
          "INSERT INTO cycle_settings (id, cycle_length_days, indicator_visible) VALUES (1, ?, ?)",
          nextLen,
          nextVisible);
    }
    return getState();
  }

  private void insertIfAbsent(LocalDate date) {
    Integer existing =
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM cycle_entries WHERE start_date = ?",
            Integer.class,
            Date.valueOf(date));
    if (existing == null || existing == 0) {
      jdbc.update("INSERT INTO cycle_entries (start_date) VALUES (?)", Date.valueOf(date));
    }
  }

  private static LocalDate parseDateOrToday(String rawStartDate, LocalDate today) {
    if (rawStartDate == null || rawStartDate.isBlank()) {
      return today;
    }
    try {
      return LocalDate.parse(rawStartDate.trim());
    } catch (DateTimeParseException ex) {
      throw new IllegalArgumentException("Неверный формат даты (ожидается YYYY-MM-DD)");
    }
  }

  private SettingsRow loadSettings() {
    List<SettingsRow> rows =
        jdbc.query(
            "SELECT cycle_length_days, indicator_visible FROM cycle_settings WHERE id = 1",
            (rs, rowNum) ->
                new SettingsRow(
                    rs.getInt("cycle_length_days"), rs.getBoolean("indicator_visible")));
    if (rows.isEmpty()) {
      return new SettingsRow(DEFAULT_CYCLE_LENGTH, true);
    }
    return rows.get(0);
  }

  private List<RawEntry> loadEntries() {
    return jdbc.query(
        "SELECT id, start_date FROM cycle_entries ORDER BY start_date DESC LIMIT 24",
        (rs, rowNum) ->
            new RawEntry(rs.getLong("id"), rs.getDate("start_date").toLocalDate()));
  }
}
