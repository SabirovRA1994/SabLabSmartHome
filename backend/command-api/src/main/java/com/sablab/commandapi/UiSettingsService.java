package com.sablab.commandapi;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class UiSettingsService {

  public static final String KEY_HUMIDIFIER_ROOM = "humidifier_room";
  private static final Set<String> ALLOWED_HUMIDIFIER_ROOMS =
      Set.of("bed", "liv", "kitchen", "bath", "separate");

  private final JdbcTemplate jdbc;

  public UiSettingsService(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public Map<String, String> all() {
    Map<String, String> out = new LinkedHashMap<>();
    out.put(KEY_HUMIDIFIER_ROOM, "bed");
    jdbc.query(
        "SELECT setting_key, setting_value FROM ui_settings ORDER BY setting_key ASC",
        rs -> {
          out.put(rs.getString("setting_key"), rs.getString("setting_value"));
        });
    return out;
  }

  @Transactional
  public Map<String, String> update(String rawKey, String rawValue) {
    String key = rawKey == null ? "" : rawKey.trim();
    String value = rawValue == null ? "" : rawValue.trim();
    if (KEY_HUMIDIFIER_ROOM.equals(key)) {
      if (!ALLOWED_HUMIDIFIER_ROOMS.contains(value)) {
        throw new IllegalArgumentException(
            "Unsupported humidifier_room value: " + value);
      }
    } else {
      throw new IllegalArgumentException("Unsupported setting key: " + key);
    }

    int updated =
        jdbc.update(
            "UPDATE ui_settings SET setting_value = ?, updated_at = CURRENT_TIMESTAMP WHERE setting_key = ?",
            value,
            key);
    if (updated == 0) {
      jdbc.update(
          "INSERT INTO ui_settings (setting_key, setting_value) VALUES (?, ?)",
          key,
          value);
    }
    return all();
  }
}
