package com.sablab.commandapi;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.http.ResponseCookie;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

@Service
public class AuthService {

  static final String REQUEST_USER = "sablab.auth.user";

  private static final int MAX_FAILURES = 5;
  private static final int MAX_IP_FAILURES = 15;
  private static final Duration LOCK_FOR = Duration.ofMinutes(2);

  public static final String ROLE_OWNER = "owner";
  public static final String ROLE_GUEST = "guest";
  public static final String ROLE_COMPANION = "companion";

  private final AuthProperties properties;
  private final BCryptPasswordEncoder passwords = new BCryptPasswordEncoder(12);
  private final SecureRandom random = new SecureRandom();
  private final ConcurrentHashMap<String, FailState> failures = new ConcurrentHashMap<>();
  private final ConcurrentHashMap<String, Session> sessions = new ConcurrentHashMap<>();
  private final AuthUser owner;
  private final String passwordHash;
  private final AuthUser guest;
  private final String guestPasswordHash;

  public AuthService(AuthProperties properties) {
    this.properties = properties;
    String login = blankTo(properties.getBootstrapLogin(), "owner");
    String display = blankTo(properties.getBootstrapDisplayName(), login);
    this.owner =
        new AuthUser(UUID.nameUUIDFromBytes(login.getBytes(StandardCharsets.UTF_8)), login, display, ROLE_OWNER);
    this.passwordHash = encodePassword(properties.getBootstrapPassword(), "AUTH_BOOTSTRAP_PASSWORD", 8);

    String gLogin = blankTo(properties.getGuestLogin(), "guest");
    String gDisplay = blankTo(properties.getGuestDisplayName(), "Гость");
    String gHash = encodePassword(properties.getGuestPassword(), "AUTH_GUEST_PASSWORD", 1);
    if (!gHash.isEmpty() && gLogin.equalsIgnoreCase(this.owner.login())) {
      gHash = "";
    }
    this.guest =
        new AuthUser(
            UUID.nameUUIDFromBytes(("guest:" + gLogin).getBytes(StandardCharsets.UTF_8)),
            gLogin,
            gDisplay,
            ROLE_GUEST);
    this.guestPasswordHash = gHash;
  }

  private String encodePassword(String password, String envName, int minLength) {
    if (password == null || password.isBlank()) {
      return "";
    }
    if (password.startsWith("$2a$") || password.startsWith("$2b$") || password.startsWith("$2y$")) {
      return password;
    }
    if (password.length() < minLength) {
      throw new IllegalStateException(envName + " must be at least " + minLength + " characters");
    }
    return passwords.encode(password);
  }

  public boolean isGuest(AuthUser user) {
    return user != null && ROLE_GUEST.equals(user.role());
  }

  public boolean isGuestEnabled() {
    return !guestPasswordHash.isEmpty();
  }

  public boolean isLocked(String key) {
    FailState state = failures.get(key);
    return state != null && state.untilMs > System.currentTimeMillis();
  }

  public boolean isLocked(String key, String ip) {
    return isLocked(key) || (ip != null && !ip.isBlank() && isLocked("ip:" + ip));
  }

  public record LoginResult(AuthUser user, String rawToken) {}

  public Optional<LoginResult> login(String login, String password, String failKey) {
    return login(login, password, failKey, null);
  }

  public Optional<LoginResult> login(String login, String password, String failKey, String ip) {
    if (isLocked(failKey, ip)) {
      return Optional.empty();
    }
    String trimmed = login == null ? "" : login.trim();
    if (trimmed.length() < 2 || password == null || password.isEmpty()) {
      registerFailure(failKey, MAX_FAILURES);
      if (ip != null && !ip.isBlank()) {
        registerFailure("ip:" + ip, MAX_IP_FAILURES);
      }
      return Optional.empty();
    }
    AuthUser matched = null;
    if (!passwordHash.isEmpty()
        && owner.login().equalsIgnoreCase(trimmed)
        && passwords.matches(password, passwordHash)) {
      matched = owner;
    } else if (!guestPasswordHash.isEmpty()
        && guest.login().equalsIgnoreCase(trimmed)
        && passwords.matches(password, guestPasswordHash)) {
      matched = guest;
    }
    if (matched == null) {
      registerFailure(failKey, MAX_FAILURES);
      if (ip != null && !ip.isBlank()) {
        registerFailure("ip:" + ip, MAX_IP_FAILURES);
      }
      return Optional.empty();
    }
    failures.remove(failKey);
    if (ip != null && !ip.isBlank()) {
      failures.remove("ip:" + ip);
    }
    String rawToken = newToken();
    Instant expires = Instant.now().plus(Duration.ofDays(properties.getSessionDays()));
    sessions.put(hashToken(rawToken), new Session(matched, expires));
    return Optional.of(new LoginResult(matched, rawToken));
  }

  public Optional<AuthUser> findByToken(String rawToken) {
    if (rawToken == null || rawToken.isBlank()) {
      return Optional.empty();
    }
    Session session = sessions.get(hashToken(rawToken));
    if (session == null || session.expires().isBefore(Instant.now())) {
      if (session != null) {
        sessions.remove(hashToken(rawToken));
      }
      return Optional.empty();
    }
    return Optional.of(session.user());
  }

  public void logout(String rawToken) {
    if (rawToken == null || rawToken.isBlank()) {
      return;
    }
    sessions.remove(hashToken(rawToken));
  }

  public ResponseCookie sessionCookie(String rawToken, boolean secure) {
    return ResponseCookie.from(properties.getCookieName(), rawToken)
        .httpOnly(true)
        .secure(secure)
        .path("/")
        .maxAge(Duration.ofDays(properties.getSessionDays()))
        .sameSite("Lax")
        .build();
  }

  public ResponseCookie clearCookie(boolean secure) {
    return ResponseCookie.from(properties.getCookieName(), "")
        .httpOnly(true)
        .secure(secure)
        .path("/")
        .maxAge(0)
        .sameSite("Lax")
        .build();
  }

  public String cookieName() {
    return properties.getCookieName();
  }

  public boolean matchesCompanionToken(String candidate) {
    String configured = properties.getCompanionApiToken();
    if (configured == null || configured.isBlank() || candidate == null || candidate.isBlank()) {
      return false;
    }
    return MessageDigest.isEqual(
        configured.trim().getBytes(StandardCharsets.UTF_8),
        candidate.trim().getBytes(StandardCharsets.UTF_8));
  }

  public AuthUser companionBotUser() {
    return new AuthUser(
        UUID.nameUUIDFromBytes("companion-bot".getBytes(StandardCharsets.UTF_8)),
        "companion-bot",
        "Telegram Bot",
        "companion");
  }

  public Map<String, String> publicUser(AuthUser user) {
    return Map.of(
        "login", user.login(),
        "displayName", user.displayName(),
        "role", user.role());
  }

  private void registerFailure(String key, int maxFailures) {
    failures.compute(
        key,
        (ignored, current) -> {
          boolean locked = current != null && current.untilMs > System.currentTimeMillis();
          int count = locked || current == null ? 1 : current.count + 1;
          long until =
              count >= maxFailures ? System.currentTimeMillis() + LOCK_FOR.toMillis() : 0L;
          return new FailState(count, until);
        });
  }

  private String newToken() {
    byte[] bytes = new byte[32];
    random.nextBytes(bytes);
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
  }

  private static String hashToken(String rawToken) {
    try {
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(digest.digest(rawToken.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception ex) {
      throw new IllegalStateException(ex);
    }
  }

  private static String blankTo(String value, String fallback) {
    return value == null || value.isBlank() ? fallback : value.trim();
  }

  private record Session(AuthUser user, Instant expires) {}

  private static final class FailState {
    private final int count;
    private final long untilMs;

    private FailState(int count, long untilMs) {
      this.count = count;
      this.untilMs = untilMs;
    }
  }
}
