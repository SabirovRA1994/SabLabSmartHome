package com.sablab.commandapi;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/shopping")
public class ShoppingController {

  private final ShoppingService shopping;

  public ShoppingController(ShoppingService shopping) {
    this.shopping = shopping;
  }

  public record AddItemsRequest(
      String title,
      String quantity,
      String category,
      String addedBy,
      Long addedByUserId,
      Long telegramUserId,
      String source,
      List<ShoppingService.NewItemInput> items) {}

  public record ToggleItemRequest(Boolean bought) {}

  public record MoveItemRequest(String category) {}

  public record UpdateItemRequest(String title, String quantity) {}

  public record RenameListRequest(String category, String title) {}

  public record CloseListRequest(
      String category, Boolean carryOverUnbought, String nextTitle, String actor) {}

  @GetMapping("/active")
  public ShoppingService.ActiveShoppingResponse active(
      @RequestParam(defaultValue = "groceries") String category) {
    return shopping.getActive(category);
  }

  @GetMapping("/overview")
  public Map<String, ShoppingService.ActiveShoppingResponse> overview() {
    return shopping.getOverview();
  }

  @GetMapping("/lists")
  public List<ShoppingService.ShoppingListHeader> lists(
      @RequestParam(required = false) String category,
      @RequestParam(defaultValue = "30") int limit) {
    return shopping.listHeaders(category, limit);
  }

  @GetMapping("/lists/{id}")
  public ShoppingService.ActiveShoppingResponse getList(@PathVariable long id) {
    return shopping.getList(id);
  }

  @PostMapping("/lists/rename")
  public ShoppingService.ShoppingListHeader renameActive(@RequestBody RenameListRequest body) {
    return shopping.renameActiveList(
        body == null ? null : body.category(), body == null ? null : body.title());
  }

  @PostMapping("/lists/close")
  public ShoppingService.CloseListResponse closeActive(
      @RequestBody(required = false) CloseListRequest body, HttpServletRequest request) {
    String category = body == null ? null : body.category();
    boolean carryOver = body != null && Boolean.TRUE.equals(body.carryOverUnbought());
    String nextTitle = body == null ? null : body.nextTitle();
    String actor = resolveActor(body == null ? null : body.actor(), request);
    return shopping.closeActiveList(category, carryOver, nextTitle, actor);
  }

  @PostMapping("/lists/{id}/copy-to-active")
  public Map<String, Object> copyToActive(@PathVariable long id, HttpServletRequest request) {
    List<ShoppingService.ShoppingItem> added =
        shopping.copyListToActive(id, resolveActor(null, request));
    return Map.of("added", added, "overview", shopping.getOverview());
  }

  @PostMapping("/items")
  public ResponseEntity<Map<String, Object>> addItems(
      @RequestBody AddItemsRequest body, HttpServletRequest request) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    String defaultActor = resolveActor(body.addedBy(), request);
    String defaultSource =
        body.source() != null && !body.source().isBlank()
            ? body.source()
            : resolveSource(request);

    List<ShoppingService.NewItemInput> inputs;
    if (body.items() != null && !body.items().isEmpty()) {
      inputs = body.items();
    } else {
      inputs =
          List.of(
              new ShoppingService.NewItemInput(
                  body.title(),
                  body.quantity(),
                  body.category(),
                  body.addedBy(),
                  body.addedByUserId(),
                  body.telegramUserId(),
                  body.source()));
    }

    List<ShoppingService.ShoppingItem> created =
        shopping.addItems(
            inputs,
            body.category(),
            defaultActor,
            body.addedByUserId(),
            body.telegramUserId(),
            defaultSource);
    String activeCat =
        body.category() != null && !body.category().isBlank()
            ? body.category()
            : created.get(0).category();
    return ResponseEntity.status(HttpStatus.CREATED)
        .body(
            Map.of(
                "created", created,
                "active", shopping.getActive(activeCat),
                "overview", shopping.getOverview()));
  }

  @PostMapping("/items/{id}/toggle")
  public ShoppingService.ShoppingItem toggle(
      @PathVariable long id, @RequestBody(required = false) ToggleItemRequest body) {
    return shopping.toggleItem(id, body == null ? null : body.bought());
  }

  @PostMapping("/items/{id}/move")
  public ShoppingService.ShoppingItem move(
      @PathVariable long id, @RequestBody MoveItemRequest body) {
    return shopping.moveItem(id, body == null ? null : body.category());
  }

  @PatchMapping("/items/{id}")
  public ShoppingService.ShoppingItem update(
      @PathVariable long id, @RequestBody UpdateItemRequest body) {
    if (body == null) {
      throw new IllegalArgumentException("Request body required");
    }
    return shopping.updateItem(id, body.title(), body.quantity());
  }

  @DeleteMapping("/items/{id}")
  public ResponseEntity<Void> delete(@PathVariable long id) {
    shopping.deleteItem(id);
    return ResponseEntity.noContent().build();
  }

  @ExceptionHandler(IllegalArgumentException.class)
  public ResponseEntity<Map<String, String>> badRequest(IllegalArgumentException ex) {
    return ResponseEntity.badRequest().body(Map.of("error", ex.getMessage()));
  }

  private static String resolveActor(String explicit, HttpServletRequest request) {
    if (explicit != null && !explicit.isBlank()) {
      return explicit.trim();
    }
    Object attr = request.getAttribute(AuthService.REQUEST_USER);
    if (attr instanceof AuthUser user) {
      return user.displayName();
    }
    return "";
  }

  private static String resolveSource(HttpServletRequest request) {
    Object attr = request.getAttribute(AuthService.REQUEST_USER);
    if (attr instanceof AuthUser user && "companion".equals(user.role())) {
      return "telegram";
    }
    return "panel";
  }
}
