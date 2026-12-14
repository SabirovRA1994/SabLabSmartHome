package com.sablab.commandapi;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

  private final AuthService auth;

  public AuthController(AuthService auth) {
    this.auth = auth;
  }

  public record LoginRequest(String login, String password) {}

  @PostMapping("/login")
  public ResponseEntity<Map<String, String>> login(
      @RequestBody LoginRequest body, HttpServletRequest request) {
    String ip = clientKey(request);
    String login = body == null || body.login() == null ? "" : body.login();
    String password = body == null || body.password() == null ? "" : body.password();
    String normalizedLogin = login.trim().toLowerCase(Locale.ROOT);
    String failKey = ip + "|" + normalizedLogin;
    if (auth.isLocked(failKey, ip)) {
      return ResponseEntity.status(429).body(Map.of("error", "too_many_attempts"));
    }
    Optional<AuthService.LoginResult> result = auth.login(login, password, failKey, ip);
    if (result.isEmpty()) {
      return ResponseEntity.status(401).body(Map.of("error", "invalid_credentials"));
    }
    return ResponseEntity.ok()
        .header(
            HttpHeaders.SET_COOKIE,
            auth.sessionCookie(result.get().rawToken(), isSecure(request)).toString())
        .body(auth.publicUser(result.get().user()));
  }

  @PostMapping("/logout")
  public ResponseEntity<Map<String, String>> logout(HttpServletRequest request) {
    auth.logout(readCookie(request));
    return ResponseEntity.ok()
        .header(HttpHeaders.SET_COOKIE, auth.clearCookie(isSecure(request)).toString())
        .body(Map.of("status", "ok"));
  }

  @GetMapping("/me")
  public Map<String, String> me(HttpServletRequest request) {
    AuthUser user = (AuthUser) request.getAttribute(AuthService.REQUEST_USER);
    return auth.publicUser(user);
  }

  private String readCookie(HttpServletRequest request) {
    if (request.getCookies() == null) {
      return null;
    }
    String name = auth.cookieName();
    for (var cookie : request.getCookies()) {
      if (name.equals(cookie.getName())) {
        return cookie.getValue();
      }
    }
    return null;
  }

  private static boolean isSecure(HttpServletRequest request) {
    String forwarded = request.getHeader("X-Forwarded-Proto");
    return request.isSecure() || (forwarded != null && forwarded.equalsIgnoreCase("https"));
  }

  private static String clientKey(HttpServletRequest request) {
    String forwarded = request.getHeader("X-Real-IP");
    if (forwarded != null && !forwarded.isBlank()) {
      return forwarded.trim();
    }
    return request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
  }
}
