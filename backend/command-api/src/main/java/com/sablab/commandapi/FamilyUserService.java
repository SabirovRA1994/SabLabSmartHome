package com.sablab.commandapi;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FamilyUserService {

  private final JdbcTemplate jdbc;

  public FamilyUserService(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public record FamilyUser(
      long id, String code, String displayName, Long telegramUserId, Instant createdAt) {}

  public record ResolvedActor(Long userId, String displayName) {}

  public List<FamilyUser> listAll() {
    return jdbc.query(
        """
        SELECT id, code, display_name, telegram_user_id, created_at
        FROM users
        ORDER BY id ASC
        """,
        this::mapUser);
  }

  public Optional<FamilyUser> findById(Long id) {
    if (id == null) {
      return Optional.empty();
    }
    List<FamilyUser> rows =
        jdbc.query(
            """
            SELECT id, code, display_name, telegram_user_id, created_at
            FROM users
            WHERE id = ?
            """,
            this::mapUser,
            id);
    return rows.isEmpty() ? Optional.empty() : Optional.of(rows.get(0));
  }

  public Optional<FamilyUser> findByTelegramUserId(Long telegramUserId) {
    if (telegramUserId == null) {
      return Optional.empty();
    }
    List<FamilyUser> rows =
        jdbc.query(
            """
            SELECT id, code, display_name, telegram_user_id, created_at
            FROM users
            WHERE telegram_user_id = ?
            """,
            this::mapUser,
            telegramUserId);
    return rows.isEmpty() ? Optional.empty() : Optional.of(rows.get(0));
  }

  public Optional<FamilyUser> findByCodeOrName(String hint) {
    if (hint == null || hint.isBlank()) {
      return Optional.empty();
    }
    String normalized = hint.trim().toLowerCase(Locale.ROOT);
    for (FamilyUser user : listAll()) {
      String code = user.code().toLowerCase(Locale.ROOT);
      String name = user.displayName().toLowerCase(Locale.ROOT);
      if (normalized.equals(code)
          || normalized.equals(name)
          || normalized.startsWith(name)) {
        return Optional.of(user);
      }
    }
    return Optional.empty();
  }

  public ResolvedActor resolveActor(
      Long explicitUserId, Long telegramUserId, String explicitName, String fallbackName) {
    Optional<FamilyUser> byId = findById(explicitUserId);
    if (byId.isPresent()) {
      return new ResolvedActor(byId.get().id(), byId.get().displayName());
    }
    Optional<FamilyUser> byTg = findByTelegramUserId(telegramUserId);
    if (byTg.isPresent()) {
      return new ResolvedActor(byTg.get().id(), byTg.get().displayName());
    }
    Optional<FamilyUser> byName = findByCodeOrName(explicitName);
    if (byName.isPresent()) {
      return new ResolvedActor(byName.get().id(), byName.get().displayName());
    }
    String name =
        explicitName != null && !explicitName.isBlank()
            ? explicitName.trim()
            : (fallbackName == null ? "" : fallbackName.trim());
    return new ResolvedActor(null, name);
  }

  @Transactional
  public FamilyUser bindTelegramUserId(String code, Long telegramUserId) {
    String cleanCode = code == null ? "" : code.trim().toLowerCase(Locale.ROOT);
    int updated =
        jdbc.update(
            "UPDATE users SET telegram_user_id = ? WHERE code = ?", telegramUserId, cleanCode);
    if (updated == 0) {
      throw new CompanionNotFoundException("User not found: " + code);
    }
    return listAll().stream()
        .filter(u -> u.code().equalsIgnoreCase(cleanCode))
        .findFirst()
        .orElseThrow();
  }

  private FamilyUser mapUser(ResultSet rs, int rowNum) throws SQLException {
    long tg = rs.getLong("telegram_user_id");
    Long telegramUserId = rs.wasNull() ? null : tg;
    Timestamp ts = rs.getTimestamp("created_at");
    return new FamilyUser(
        rs.getLong("id"),
        rs.getString("code"),
        rs.getString("display_name"),
        telegramUserId,
        ts == null ? null : ts.toInstant());
  }
}
