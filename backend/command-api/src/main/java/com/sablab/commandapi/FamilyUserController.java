package com.sablab.commandapi;

import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/users")
public class FamilyUserController {

  private final FamilyUserService users;

  public FamilyUserController(FamilyUserService users) {
    this.users = users;
  }

  public record BindTelegramRequest(Long telegramUserId) {}

  @GetMapping
  public List<FamilyUserService.FamilyUser> list() {
    return users.listAll();
  }

  @PostMapping("/{code}/telegram")
  public FamilyUserService.FamilyUser bindTelegram(
      @PathVariable String code, @RequestBody BindTelegramRequest body) {
    return users.bindTelegramUserId(code, body == null ? null : body.telegramUserId());
  }
}
