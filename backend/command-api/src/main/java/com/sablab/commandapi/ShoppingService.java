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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ShoppingService {

  public static final String CAT_GROCERIES = "groceries";
  public static final String CAT_CLOTHES = "clothes";
  public static final String CAT_ATTENTION = "attention";
  public static final List<String> CATEGORIES = List.of(CAT_GROCERIES, CAT_CLOTHES, CAT_ATTENTION);

  private static final ZoneId MOSCOW = ZoneId.of("Europe/Moscow");
  private static final DateTimeFormatter LIST_DATE_FMT = DateTimeFormatter.ofPattern("dd.MM");

  private final JdbcTemplate jdbc;
  private final FamilyUserService users;

  public ShoppingService(JdbcTemplate jdbc, FamilyUserService users) {
    this.jdbc = jdbc;
    this.users = users;
  }

  public record ShoppingListHeader(
      long id,
      String title,
      String category,
      String status,
      Instant createdAt,
      Instant closedAt,
      int totalCount,
      int boughtCount,
      int remainingCount) {}

  public record ShoppingItem(
      long id,
      long listId,
      String category,
      String title,
      String quantity,
      boolean bought,
      String addedBy,
      Long addedByUserId,
      String source,
      Instant createdAt,
      Instant boughtAt) {}

  public record ActiveShoppingResponse(
      ShoppingListHeader list,
      List<ShoppingItem> items,
      int closedListsCount) {}

  public record CloseListResponse(
      ShoppingListHeader closedList,
      ShoppingListHeader activeList,
      List<ShoppingItem> items,
      int carriedCount) {}

  public record NewItemInput(
      String title,
      String quantity,
      String category,
      String addedBy,
      Long addedByUserId,
      Long telegramUserId,
      String source) {}

  @Transactional
  public ActiveShoppingResponse getActive(String category) {
    String cat = normalizeCategory(category);
    long activeId = ensureActiveListId(cat);
    ShoppingListHeader header = findHeaderById(activeId).orElseThrow();
    List<ShoppingItem> items = findItemsByListId(activeId);
    Integer closedCount =
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM shopping_lists WHERE status = 'closed' AND category = ?",
            Integer.class,
            cat);
    return new ActiveShoppingResponse(header, items, closedCount == null ? 0 : closedCount);
  }

  @Transactional
  public Map<String, ActiveShoppingResponse> getOverview() {
    Map<String, ActiveShoppingResponse> map = new LinkedHashMap<>();
    for (String cat : CATEGORIES) {
      map.put(cat, getActive(cat));
    }
    return map;
  }

  public List<ShoppingListHeader> listHeaders(String category, int limit) {
    int safeLimit = Math.max(1, Math.min(limit, 100));
    if (category != null && !category.isBlank() && !"all".equalsIgnoreCase(category.trim())) {
      String cat = normalizeCategory(category);
      return jdbc.query(
          """
          SELECT l.id,
                 l.title,
                 l.category,
                 l.status,
                 l.created_at,
                 l.closed_at,
                 COUNT(i.id) AS total_count,
                 COALESCE(SUM(CASE WHEN i.is_bought THEN 1 ELSE 0 END), 0) AS bought_count
          FROM shopping_lists l
          LEFT JOIN shopping_items i ON i.list_id = l.id
          WHERE l.category = ?
          GROUP BY l.id, l.title, l.category, l.status, l.created_at, l.closed_at
          ORDER BY CASE WHEN l.status = 'active' THEN 0 ELSE 1 END, l.created_at DESC, l.id DESC
          LIMIT ?
          """,
          this::mapHeader,
          cat,
          safeLimit);
    }
    return jdbc.query(
        """
        SELECT l.id,
               l.title,
               l.category,
               l.status,
               l.created_at,
               l.closed_at,
               COUNT(i.id) AS total_count,
               COALESCE(SUM(CASE WHEN i.is_bought THEN 1 ELSE 0 END), 0) AS bought_count
        FROM shopping_lists l
        LEFT JOIN shopping_items i ON i.list_id = l.id
        GROUP BY l.id, l.title, l.category, l.status, l.created_at, l.closed_at
        ORDER BY CASE WHEN l.status = 'active' THEN 0 ELSE 1 END, l.created_at DESC, l.id DESC
        LIMIT ?
        """,
        this::mapHeader,
        safeLimit);
  }

  public ActiveShoppingResponse getList(long listId) {
    ShoppingListHeader header =
        findHeaderById(listId)
            .orElseThrow(() -> new CompanionNotFoundException("Shopping list not found: " + listId));
    List<ShoppingItem> items = findItemsByListId(listId);
    Integer closedCount =
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM shopping_lists WHERE status = 'closed' AND category = ?",
            Integer.class,
            header.category());
    return new ActiveShoppingResponse(header, items, closedCount == null ? 0 : closedCount);
  }

  @Transactional
  public List<ShoppingItem> addItems(
      List<NewItemInput> inputs,
      String defaultCategory,
      String defaultAuthor,
      Long defaultUserId,
      Long defaultTelegramUserId,
      String defaultSource) {
    if (inputs == null || inputs.isEmpty()) {
      throw new IllegalArgumentException("At least one item is required");
    }
    List<ShoppingItem> created = new ArrayList<>();
    for (NewItemInput input : inputs) {
      if (input == null) {
        continue;
      }
      String title = clean(input.title(), 200);
      if (title.isEmpty()) {
        continue;
      }
      String category =
          normalizeCategory(
              input.category() != null && !input.category().isBlank()
                  ? input.category()
                  : defaultCategory);
      long activeId = ensureActiveListId(category);

      String quantity = clean(input.quantity(), 64);
      FamilyUserService.ResolvedActor resolved =
          users.resolveActor(
              input.addedByUserId() != null ? input.addedByUserId() : defaultUserId,
              input.telegramUserId() != null ? input.telegramUserId() : defaultTelegramUserId,
              input.addedBy(),
              defaultAuthor);
      String addedBy = clean(resolved.displayName(), 64);
      String source = clean(input.source(), 32);
      if (source.isEmpty()) {
        source = clean(defaultSource, 32);
      }
      if (source.isEmpty()) {
        source = "panel";
      }

      long itemId = insertItem(activeId, title, quantity, addedBy, resolved.userId(), source);
      findItemById(itemId).ifPresent(created::add);
    }
    if (created.isEmpty()) {
      throw new IllegalArgumentException("Item title must not be blank");
    }
    return created;
  }

  @Transactional
  public ShoppingItem toggleItem(long itemId, Boolean explicitBought) {
    ShoppingItem existing =
        findItemById(itemId)
            .orElseThrow(() -> new CompanionNotFoundException("Shopping item not found: " + itemId));
    boolean nextBought = explicitBought != null ? explicitBought : !existing.bought();
    Timestamp boughtAt = nextBought ? Timestamp.from(Instant.now()) : null;
    jdbc.update(
        "UPDATE shopping_items SET is_bought = ?, bought_at = ? WHERE id = ?",
        nextBought,
        boughtAt,
        itemId);
    return findItemById(itemId).orElseThrow();
  }

  @Transactional
  public ShoppingItem moveItem(long itemId, String targetCategory) {
    findItemById(itemId)
        .orElseThrow(() -> new CompanionNotFoundException("Shopping item not found: " + itemId));
    String cat = normalizeCategory(targetCategory);
    long targetListId = ensureActiveListId(cat);
    jdbc.update("UPDATE shopping_items SET list_id = ? WHERE id = ?", targetListId, itemId);
    return findItemById(itemId).orElseThrow();
  }

  @Transactional
  public ShoppingItem updateItem(long itemId, String title, String quantity) {
    ShoppingItem existing =
        findItemById(itemId)
            .orElseThrow(() -> new CompanionNotFoundException("Shopping item not found: " + itemId));
    String nextTitle = title == null ? existing.title() : clean(title, 200);
    if (nextTitle.isEmpty()) {
      throw new IllegalArgumentException("Item title must not be blank");
    }
    String nextQuantity = quantity == null ? existing.quantity() : clean(quantity, 64);
    jdbc.update(
        "UPDATE shopping_items SET title = ?, quantity = ? WHERE id = ?",
        nextTitle,
        nextQuantity,
        itemId);
    return findItemById(itemId).orElseThrow();
  }

  @Transactional
  public void deleteItem(long itemId) {
    int removed = jdbc.update("DELETE FROM shopping_items WHERE id = ?", itemId);
    if (removed == 0) {
      throw new CompanionNotFoundException("Shopping item not found: " + itemId);
    }
  }

  @Transactional
  public ShoppingListHeader renameActiveList(String category, String title) {
    String cleanTitle = clean(title, 120);
    if (cleanTitle.isEmpty()) {
      throw new IllegalArgumentException("List title must not be blank");
    }
    long activeId = ensureActiveListId(normalizeCategory(category));
    jdbc.update("UPDATE shopping_lists SET title = ? WHERE id = ?", cleanTitle, activeId);
    return findHeaderById(activeId).orElseThrow();
  }

  @Transactional
  public CloseListResponse closeActiveList(
      String category, boolean carryOverUnbought, String nextTitle, String actor) {
    String cat = normalizeCategory(category);
    long currentId = ensureActiveListId(cat);
    Instant now = Instant.now();
    jdbc.update(
        "UPDATE shopping_lists SET status = 'closed', closed_at = ? WHERE id = ?",
        Timestamp.from(now),
        currentId);

    String resolvedTitle = clean(nextTitle, 120);
    if (resolvedTitle.isEmpty()) {
      resolvedTitle = defaultListTitle(cat, now);
    }
    long nextId = insertList(resolvedTitle, cat, now);

    int carried = 0;
    if (carryOverUnbought) {
      List<ShoppingItem> unbought =
          jdbc.query(
              """
              SELECT i.id, i.list_id, l.category, i.title, i.quantity, i.is_bought,
                     i.added_by, i.added_by_user_id, i.source, i.created_at, i.bought_at
              FROM shopping_items i
              JOIN shopping_lists l ON l.id = i.list_id
              WHERE i.list_id = ? AND i.is_bought = FALSE
              ORDER BY i.created_at ASC, i.id ASC
              """,
              this::mapItem,
              currentId);
      for (ShoppingItem item : unbought) {
        String author = item.addedBy().isEmpty() ? clean(actor, 64) : item.addedBy();
        insertItem(
            nextId, item.title(), item.quantity(), author, item.addedByUserId(), item.source());
        carried++;
      }
    }

    ShoppingListHeader closedHeader = findHeaderById(currentId).orElseThrow();
    ShoppingListHeader activeHeader = findHeaderById(nextId).orElseThrow();
    List<ShoppingItem> nextItems = findItemsByListId(nextId);
    return new CloseListResponse(closedHeader, activeHeader, nextItems, carried);
  }

  @Transactional
  public List<ShoppingItem> copyListToActive(long sourceListId, String actor) {
    ShoppingListHeader sourceHeader =
        findHeaderById(sourceListId)
            .orElseThrow(
                () -> new CompanionNotFoundException("Shopping list not found: " + sourceListId));
    long activeId = ensureActiveListId(sourceHeader.category());
    List<ShoppingItem> sourceItems = findItemsByListId(sourceListId);
    List<ShoppingItem> added = new ArrayList<>();
    for (ShoppingItem item : sourceItems) {
      long newId =
          insertItem(
              activeId,
              item.title(),
              item.quantity(),
              clean(actor, 64),
              item.addedByUserId(),
              "panel");
      findItemById(newId).ifPresent(added::add);
    }
    return added;
  }

  public static String normalizeCategory(String raw) {
    if (raw == null || raw.isBlank()) {
      return CAT_GROCERIES;
    }
    String lower = raw.trim().toLowerCase(Locale.ROOT);
    if (lower.equals(CAT_CLOTHES)
        || lower.startsWith("одеж")
        || lower.equals("wear")
        || lower.equals("clothing")) {
      return CAT_CLOTHES;
    }
    if (lower.equals(CAT_ATTENTION)
        || lower.startsWith("вниман")
        || lower.startsWith("выбор")
        || lower.equals("important")
        || lower.equals("major")
        || lower.equals("later")) {
      return CAT_ATTENTION;
    }
    return CAT_GROCERIES;
  }

  private long ensureActiveListId(String category) {
    List<Long> ids =
        jdbc.query(
            """
            SELECT id FROM shopping_lists
            WHERE status = 'active' AND category = ?
            ORDER BY created_at DESC, id DESC LIMIT 1
            """,
            (rs, rowNum) -> rs.getLong("id"),
            category);
    if (!ids.isEmpty()) {
      return ids.get(0);
    }
    Instant now = Instant.now();
    return insertList(defaultListTitle(category, now), category, now);
  }

  private long insertList(String title, String category, Instant createdAt) {
    KeyHolder keys = new GeneratedKeyHolder();
    jdbc.update(
        con -> {
          PreparedStatement ps =
              con.prepareStatement(
                  "INSERT INTO shopping_lists (title, category, status, created_at) VALUES (?, ?, 'active', ?)",
                  new String[] {"id"});
          ps.setString(1, title);
          ps.setString(2, category);
          ps.setTimestamp(3, Timestamp.from(createdAt));
          return ps;
        },
        keys);
    Number key = keys.getKey();
    if (key == null) {
      throw new IllegalStateException("Failed to create shopping list");
    }
    return key.longValue();
  }

  private long insertItem(
      long listId,
      String title,
      String quantity,
      String addedBy,
      Long addedByUserId,
      String source) {
    KeyHolder keys = new GeneratedKeyHolder();
    jdbc.update(
        con -> {
          PreparedStatement ps =
              con.prepareStatement(
                  """
                  INSERT INTO shopping_items (
                    list_id, title, quantity, is_bought, added_by, added_by_user_id, source, created_at
                  ) VALUES (?, ?, ?, FALSE, ?, ?, ?, ?)
                  """,
                  new String[] {"id"});
          ps.setLong(1, listId);
          ps.setString(2, title);
          ps.setString(3, quantity);
          ps.setString(4, addedBy);
          if (addedByUserId == null) {
            ps.setNull(5, Types.BIGINT);
          } else {
            ps.setLong(5, addedByUserId);
          }
          ps.setString(6, source);
          ps.setTimestamp(7, Timestamp.from(Instant.now()));
          return ps;
        },
        keys);
    Number key = keys.getKey();
    if (key == null) {
      throw new IllegalStateException("Failed to create shopping item");
    }
    return key.longValue();
  }

  private Optional<ShoppingListHeader> findHeaderById(long listId) {
    List<ShoppingListHeader> rows =
        jdbc.query(
            """
            SELECT l.id,
                   l.title,
                   l.category,
                   l.status,
                   l.created_at,
                   l.closed_at,
                   COUNT(i.id) AS total_count,
                   COALESCE(SUM(CASE WHEN i.is_bought THEN 1 ELSE 0 END), 0) AS bought_count
            FROM shopping_lists l
            LEFT JOIN shopping_items i ON i.list_id = l.id
            WHERE l.id = ?
            GROUP BY l.id, l.title, l.category, l.status, l.created_at, l.closed_at
            """,
            this::mapHeader,
            listId);
    return rows.isEmpty() ? Optional.empty() : Optional.of(rows.get(0));
  }

  private List<ShoppingItem> findItemsByListId(long listId) {
    return jdbc.query(
        """
        SELECT i.id, i.list_id, l.category, i.title, i.quantity, i.is_bought,
               i.added_by, i.added_by_user_id, i.source, i.created_at, i.bought_at
        FROM shopping_items i
        JOIN shopping_lists l ON l.id = i.list_id
        WHERE i.list_id = ?
        ORDER BY i.is_bought ASC, i.created_at DESC, i.id DESC
        """,
        this::mapItem,
        listId);
  }

  private Optional<ShoppingItem> findItemById(long itemId) {
    List<ShoppingItem> rows =
        jdbc.query(
            """
            SELECT i.id, i.list_id, l.category, i.title, i.quantity, i.is_bought,
                   i.added_by, i.added_by_user_id, i.source, i.created_at, i.bought_at
            FROM shopping_items i
            JOIN shopping_lists l ON l.id = i.list_id
            WHERE i.id = ?
            """,
            this::mapItem,
            itemId);
    return rows.isEmpty() ? Optional.empty() : Optional.of(rows.get(0));
  }

  private ShoppingListHeader mapHeader(ResultSet rs, int rowNum) throws SQLException {
    int total = rs.getInt("total_count");
    int bought = rs.getInt("bought_count");
    return new ShoppingListHeader(
        rs.getLong("id"),
        rs.getString("title"),
        normalizeCategory(rs.getString("category")),
        rs.getString("status"),
        toInstant(rs.getTimestamp("created_at")),
        toInstant(rs.getTimestamp("closed_at")),
        total,
        bought,
        Math.max(0, total - bought));
  }

  private ShoppingItem mapItem(ResultSet rs, int rowNum) throws SQLException {
    long uid = rs.getLong("added_by_user_id");
    Long addedByUserId = rs.wasNull() ? null : uid;
    return new ShoppingItem(
        rs.getLong("id"),
        rs.getLong("list_id"),
        normalizeCategory(rs.getString("category")),
        rs.getString("title"),
        nullToEmpty(rs.getString("quantity")),
        rs.getBoolean("is_bought"),
        nullToEmpty(rs.getString("added_by")),
        addedByUserId,
        nullToEmpty(rs.getString("source")),
        toInstant(rs.getTimestamp("created_at")),
        toInstant(rs.getTimestamp("bought_at")));
  }

  private static String defaultListTitle(String category, Instant now) {
    String date = LIST_DATE_FMT.format(now.atZone(MOSCOW));
    return switch (category) {
      case CAT_CLOTHES -> "Одежда";
      case CAT_ATTENTION -> "Требуют внимания";
      default -> "Продукты и дом " + date;
    };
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
