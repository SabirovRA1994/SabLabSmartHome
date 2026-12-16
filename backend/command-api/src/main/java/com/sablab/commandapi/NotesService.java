package com.sablab.commandapi;

import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class NotesService {

  private static final ZoneId MOSCOW = ZoneId.of("Europe/Moscow");
  private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");
  private static final Pattern TAG_PATTERN = Pattern.compile("#([\\p{L}\\p{N}_-]{2,40})");

  private final JdbcTemplate jdbc;
  private final FamilyUserService users;

  public NotesService(JdbcTemplate jdbc, FamilyUserService users) {
    this.jdbc = jdbc;
    this.users = users;
  }

  public record IdeaNote(
      long id,
      String title,
      String rawText,
      String transcript,
      String markdownBody,
      String tags,
      String sourceType,
      String status,
      String author,
      Long authorUserId,
      Long telegramMessageId,
      Instant createdAt,
      Instant processedAt) {}

  public record CreateNoteInput(
      String title,
      String rawText,
      String transcript,
      String markdownBody,
      String tags,
      String sourceType,
      String status,
      String author,
      Long authorUserId,
      Long telegramUserId,
      Long telegramMessageId) {}

  public List<IdeaNote> list(String status, String query, int limit) {
    int safeLimit = Math.max(1, Math.min(limit, 100));
    StringBuilder sql =
        new StringBuilder(
            """
            SELECT id, title, raw_text, transcript, markdown_body, tags,
                   source_type, status, author, author_user_id, telegram_message_id, created_at, processed_at
            FROM idea_notes
            WHERE 1 = 1
            """);
    List<Object> params = new ArrayList<>();
    if (status != null && !status.isBlank() && !"all".equalsIgnoreCase(status.trim())) {
      sql.append(" AND status = ?");
      params.add(status.trim().toLowerCase());
    }
    if (query != null && !query.isBlank()) {
      String like = "%" + query.trim().toLowerCase() + "%";
      sql.append(
          " AND (LOWER(title) LIKE ? OR LOWER(raw_text) LIKE ? OR LOWER(markdown_body) LIKE ? OR LOWER(tags) LIKE ?)");
      params.add(like);
      params.add(like);
      params.add(like);
      params.add(like);
    }
    sql.append(" ORDER BY created_at DESC, id DESC LIMIT ?");
    params.add(safeLimit);
    return jdbc.query(sql.toString(), this::mapNote, params.toArray());
  }

  public IdeaNote getById(long id) {
    return findById(id)
        .orElseThrow(() -> new CompanionNotFoundException("Note not found: " + id));
  }

  @Transactional
  public IdeaNote create(CreateNoteInput input, String defaultAuthor) {
    if (input == null) {
      throw new IllegalArgumentException("Note body required");
    }
    String rawText = input.rawText() == null ? "" : input.rawText().trim();
    String transcript = input.transcript() == null ? "" : input.transcript().trim();
    if (rawText.isEmpty() && transcript.isEmpty()) {
      throw new IllegalArgumentException("rawText or transcript is required");
    }
    if (rawText.isEmpty()) {
      rawText = transcript;
    }

    String title = clean(input.title(), 160);
    if (title.isEmpty()) {
      title = deriveTitle(rawText);
    }
    String tags = normalizeTags(input.tags(), rawText + " " + transcript);
    String sourceType = clean(input.sourceType(), 32);
    if (sourceType.isEmpty()) {
      sourceType = "text";
    }
    String status = normalizeStatus(input.status());
    FamilyUserService.ResolvedActor resolved =
        users.resolveActor(input.authorUserId(), input.telegramUserId(), input.author(), defaultAuthor);
    String author = clean(resolved.displayName(), 64);
    Long authorUserId = resolved.userId();
    Instant now = Instant.now();
    Instant processedAt = "processed".equals(status) ? now : null;
    String markdownBody =
        input.markdownBody() != null && !input.markdownBody().isBlank()
            ? input.markdownBody().trim()
            : buildDefaultMarkdown(title, rawText, transcript, tags, sourceType, author, now);

    KeyHolder keys = new GeneratedKeyHolder();
    final String finalTitle = title;
    final String finalRawText = rawText;
    final String finalTranscript = transcript;
    final String finalMarkdown = markdownBody;
    final String finalTags = tags;
    final String finalSourceType = sourceType;
    final String finalStatus = status;
    final String finalAuthor = author;
    final Long finalAuthorUserId = authorUserId;
    final Long telegramMsgId = input.telegramMessageId();
    final Instant finalProcessedAt = processedAt;

    jdbc.update(
        con -> {
          PreparedStatement ps =
              con.prepareStatement(
                  """
                  INSERT INTO idea_notes (
                    title, raw_text, transcript, markdown_body, tags,
                    source_type, status, author, author_user_id, telegram_message_id, created_at, processed_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                  """,
                  new String[] {"id"});
          ps.setString(1, finalTitle);
          ps.setString(2, finalRawText);
          ps.setString(3, finalTranscript);
          ps.setString(4, finalMarkdown);
          ps.setString(5, finalTags);
          ps.setString(6, finalSourceType);
          ps.setString(7, finalStatus);
          ps.setString(8, finalAuthor);
          if (finalAuthorUserId == null) {
            ps.setNull(9, Types.BIGINT);
          } else {
            ps.setLong(9, finalAuthorUserId);
          }
          if (telegramMsgId == null) {
            ps.setNull(10, Types.BIGINT);
          } else {
            ps.setLong(10, telegramMsgId);
          }
          ps.setTimestamp(11, Timestamp.from(now));
          if (finalProcessedAt == null) {
            ps.setNull(12, Types.TIMESTAMP_WITH_TIMEZONE);
          } else {
            ps.setTimestamp(12, Timestamp.from(finalProcessedAt));
          }
          return ps;
        },
        keys);

    Number key = keys.getKey();
    if (key == null) {
      throw new IllegalStateException("Failed to create note");
    }
    return findById(key.longValue()).orElseThrow();
  }

  @Transactional
  public IdeaNote update(long id, String title, String rawText) {
    IdeaNote existing = getById(id);
    String nextRaw = rawText == null ? existing.rawText() : rawText.trim();
    if (nextRaw.isEmpty()) {
      throw new IllegalArgumentException("Note text must not be blank");
    }
    String nextTitle;
    if (title != null) {
      String cleaned = clean(title, 160);
      nextTitle = cleaned.isEmpty() ? deriveTitle(nextRaw) : cleaned;
    } else if (existing.title().equals(deriveTitle(existing.rawText()))) {
      nextTitle = deriveTitle(nextRaw);
    } else {
      nextTitle = existing.title().isEmpty() ? deriveTitle(nextRaw) : existing.title();
    }
    String nextTags = normalizeTags(null, nextRaw + " " + existing.transcript());
    Instant createdAt = existing.createdAt() != null ? existing.createdAt() : Instant.now();
    String nextMarkdown =
        buildDefaultMarkdown(
            nextTitle,
            nextRaw,
            existing.transcript(),
            nextTags,
            existing.sourceType(),
            existing.author(),
            createdAt);
    jdbc.update(
        "UPDATE idea_notes SET title = ?, raw_text = ?, tags = ?, markdown_body = ? WHERE id = ?",
        nextTitle,
        nextRaw,
        nextTags,
        nextMarkdown,
        id);
    return findById(id).orElseThrow();
  }

  @Transactional
  public IdeaNote updateStatus(long id, String status) {
    String normalized = normalizeStatus(status);
    Instant processedAt = "processed".equals(normalized) ? Instant.now() : null;
    int updated =
        jdbc.update(
            "UPDATE idea_notes SET status = ?, processed_at = COALESCE(?, processed_at) WHERE id = ?",
            normalized,
            processedAt == null ? null : Timestamp.from(processedAt),
            id);
    if (updated == 0) {
      throw new CompanionNotFoundException("Note not found: " + id);
    }
    return findById(id).orElseThrow();
  }

  @Transactional
  public void delete(long id) {
    int removed = jdbc.update("DELETE FROM idea_notes WHERE id = ?", id);
    if (removed == 0) {
      throw new CompanionNotFoundException("Note not found: " + id);
    }
  }

  public String exportMarkdown(long id) {
    IdeaNote note = getById(id);
    if (!note.markdownBody().isBlank()) {
      return note.markdownBody();
    }
    return buildDefaultMarkdown(
        note.title(),
        note.rawText(),
        note.transcript(),
        note.tags(),
        note.sourceType(),
        note.author(),
        note.createdAt());
  }

  private Optional<IdeaNote> findById(long id) {
    List<IdeaNote> rows =
        jdbc.query(
            """
            SELECT id, title, raw_text, transcript, markdown_body, tags,
                   source_type, status, author, author_user_id, telegram_message_id, created_at, processed_at
            FROM idea_notes
            WHERE id = ?
            """,
            this::mapNote,
            id);
    return rows.isEmpty() ? Optional.empty() : Optional.of(rows.get(0));
  }

  private IdeaNote mapNote(ResultSet rs, int rowNum) throws SQLException {
    long uid = rs.getLong("author_user_id");
    Long authorUserId = rs.wasNull() ? null : uid;
    long tgId = rs.getLong("telegram_message_id");
    Long telegramMessageId = rs.wasNull() ? null : tgId;
    return new IdeaNote(
        rs.getLong("id"),
        nullToEmpty(rs.getString("title")),
        nullToEmpty(rs.getString("raw_text")),
        nullToEmpty(rs.getString("transcript")),
        nullToEmpty(rs.getString("markdown_body")),
        nullToEmpty(rs.getString("tags")),
        nullToEmpty(rs.getString("source_type")),
        nullToEmpty(rs.getString("status")),
        nullToEmpty(rs.getString("author")),
        authorUserId,
        telegramMessageId,
        toInstant(rs.getTimestamp("created_at")),
        toInstant(rs.getTimestamp("processed_at")));
  }

  private static String buildDefaultMarkdown(
      String title,
      String rawText,
      String transcript,
      String tags,
      String sourceType,
      String author,
      Instant createdAt) {
    StringBuilder sb = new StringBuilder();
    sb.append("---\n");
    sb.append("title: \"").append(title.replace("\"", "\\\"")).append("\"\n");
    sb.append("created: \"").append(DATE_FMT.format(createdAt.atZone(MOSCOW))).append("\"\n");
    sb.append("source: \"").append(sourceType).append("\"\n");
    if (!author.isEmpty()) {
      sb.append("author: \"").append(author.replace("\"", "\\\"")).append("\"\n");
    }
    if (!tags.isEmpty()) {
      sb.append("tags: [").append(tags).append("]\n");
    }
    sb.append("status: inbox\n");
    sb.append("---\n\n");
    sb.append("# ").append(title).append("\n\n");
    sb.append(rawText).append("\n");
    if (!transcript.isEmpty() && !transcript.equals(rawText)) {
      sb.append("\n<details>\n<summary>Расшифровка</summary>\n\n")
          .append(transcript)
          .append("\n\n</details>\n");
    }
    return sb.toString();
  }

  private static String deriveTitle(String rawText) {
    String firstLine = rawText.split("\\R", 2)[0].trim();
    if (firstLine.length() <= 72) {
      return firstLine;
    }
    return firstLine.substring(0, 69).trim() + "…";
  }

  private static String normalizeTags(String explicitTags, String text) {
    Set<String> found = new LinkedHashSet<>();
    if (explicitTags != null && !explicitTags.isBlank()) {
      for (String part : explicitTags.split("[,\\s]+")) {
        String cleanTag = part.replaceFirst("^#+", "").trim().toLowerCase();
        if (cleanTag.length() >= 2) {
          found.add(cleanTag);
        }
      }
    }
    if (text != null) {
      Matcher matcher = TAG_PATTERN.matcher(text);
      while (matcher.find()) {
        found.add(matcher.group(1).toLowerCase());
      }
    }
    return String.join(", ", found);
  }

  private static String normalizeStatus(String status) {
    if (status == null || status.isBlank()) {
      return "inbox";
    }
    String lower = status.trim().toLowerCase();
    if ("inbox".equals(lower) || "processed".equals(lower) || "archived".equals(lower)) {
      return lower;
    }
    throw new IllegalArgumentException("Invalid status: " + status);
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
}
