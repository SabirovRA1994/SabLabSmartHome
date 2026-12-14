package com.sablab.commandapi;

import java.util.Locale;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Seeds household users from FAMILY_USERS env var (format: code:DisplayName[:telegramUserId],...).
 * Idempotent: skips existing codes so restored databases keep their rows intact.
 */
@Component
public class FamilyUserBootstrap implements ApplicationRunner {

  private static final Logger log = LoggerFactory.getLogger(FamilyUserBootstrap.class);

  private final JdbcTemplate jdbc;
  private final String familyUsersSpec;

  public FamilyUserBootstrap(
      JdbcTemplate jdbc, @Value("${companion.family-users:}") String familyUsersSpec) {
    this.jdbc = jdbc;
    this.familyUsersSpec = familyUsersSpec == null ? "" : familyUsersSpec.trim();
  }

  @Override
  public void run(ApplicationArguments args) {
    int seeded = 0;
    if (!familyUsersSpec.isEmpty()) {
      for (String rawEntry : familyUsersSpec.split(",")) {
        String entry = rawEntry.trim();
        if (entry.isEmpty()) {
          continue;
        }
        String[] parts = entry.split(":", 3);
        String code = parts[0].trim().toLowerCase(Locale.ROOT);
        if (code.isEmpty()) {
          continue;
        }
        String displayName = parts.length >= 2 && !parts[1].trim().isEmpty() ? parts[1].trim() : code;
        Long telegramUserId = null;
        if (parts.length == 3 && !parts[2].trim().isEmpty()) {
          try {
            telegramUserId = Long.parseLong(parts[2].trim());
          } catch (NumberFormatException ex) {
            log.warn("Ignoring invalid telegramUserId in FAMILY_USERS entry for code={}", code);
          }
        }
        if (ensureUser(code, displayName, telegramUserId)) {
          seeded++;
        }
      }
    }

    Integer total = jdbc.queryForObject("SELECT COUNT(*) FROM users", Integer.class);
    if (total != null && total == 0) {
      if (ensureUser("owner", "Владелец", null)) {
        seeded++;
      }
    }
    if (seeded > 0) {
      log.info("Seeded {} household user(s)", seeded);
    }
  }

  private boolean ensureUser(String code, String displayName, Long telegramUserId) {
    Integer exists =
        jdbc.queryForObject("SELECT COUNT(*) FROM users WHERE code = ?", Integer.class, code);
    if (exists != null && exists > 0) {
      return false;
    }
    jdbc.update(
        "INSERT INTO users (code, display_name, telegram_user_id) VALUES (?, ?, ?)",
        code,
        displayName,
        telegramUserId);
    return true;
  }
}
