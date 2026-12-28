package com.sablab.commandapi;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.Set;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
public class AuthFilter extends OncePerRequestFilter {

  /**
   * Safety-critical actuators that are NEVER open to companion-bot / LLM even if misconfigured in YAML.
   */
  private static final Set<String> FORBIDDEN_COMPANION_IDS =
      Set.of("water-valve", "leakage-mode", "leakage-reset", "v-out");

  private final AuthService auth;
  private final RelayCatalogProperties catalog;

  public AuthFilter(AuthService auth, RelayCatalogProperties catalog) {
    this.auth = auth;
    this.catalog = catalog;
  }

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
      return true;
    }
    String path = normalizePath(request.getRequestURI());
    String servletPath = normalizePath(request.getServletPath());
    if (!path.startsWith("/api/") && !servletPath.startsWith("/api/")) {
      return true;
    }
    return isPublicApi(path) || isPublicApi(servletPath);
  }

  private static String normalizePath(String path) {
    if (path == null || path.isBlank()) {
      return "";
    }
    int q = path.indexOf('?');
    if (q >= 0) {
      path = path.substring(0, q);
    }
    if (path.length() > 1 && path.endsWith("/")) {
      path = path.substring(0, path.length() - 1);
    }
    return path;
  }

  private static boolean isPublicApi(String path) {
    return path.endsWith("/api/v1/auth/login") || path.endsWith("/api/v1/health");
  }

  private boolean isCompanionAllowedRequest(String method, String path) {
    if (path.equals("/api/v1/shopping")
        || path.startsWith("/api/v1/shopping/")
        || path.equals("/api/v1/tasks")
        || path.startsWith("/api/v1/tasks/")
        || path.equals("/api/v1/trash")
        || path.startsWith("/api/v1/trash/")
        || path.equals("/api/v1/notes")
        || path.startsWith("/api/v1/notes/")
        || path.equals("/api/v1/users")
        || path.startsWith("/api/v1/users/")
        || path.equals("/api/v1/vacuum/schedules")
        || path.startsWith("/api/v1/vacuum/schedules/")) {
      return true;
    }
    if ("GET".equalsIgnoreCase(method)) {
      // Allow read-only inspection of companion-allowed sensors (e.g. current breezer preset)
      if (path.startsWith("/api/v1/sensors/")) {
        String sensorId = path.substring("/api/v1/sensors/".length());
        if (sensorId.contains("/") || FORBIDDEN_COMPANION_IDS.contains(sensorId)) {
          return false;
        }
        RelayCatalogProperties.SensorBinding binding = catalog.getSensors().get(sensorId);
        return binding != null && binding.isCompanionAllowed();
      }
      return false;
    }
    if (!"POST".equalsIgnoreCase(method)) {
      return false;
    }
    // Whitelisted relays: POST /api/v1/relays/{id}/on|off
    if (path.startsWith("/api/v1/relays/")) {
      String rest = path.substring("/api/v1/relays/".length());
      String[] parts = rest.split("/");
      if (parts.length == 2 && ("on".equals(parts[1]) || "off".equals(parts[1]))) {
        String relayId = parts[0];
        if (FORBIDDEN_COMPANION_IDS.contains(relayId)) {
          return false;
        }
        RelayCatalogProperties.RelayBinding binding = catalog.getRelays().get(relayId);
        return binding != null && binding.isCompanionAllowed();
      }
      return false;
    }
    // Whitelisted writable sensors: POST /api/v1/sensors/{id}
    if (path.startsWith("/api/v1/sensors/")) {
      String sensorId = path.substring("/api/v1/sensors/".length());
      if (sensorId.contains("/") || FORBIDDEN_COMPANION_IDS.contains(sensorId)) {
        return false;
      }
      RelayCatalogProperties.SensorBinding binding = catalog.getSensors().get(sensorId);
      return binding != null && binding.isWritable() && binding.isCompanionAllowed();
    }
    return false;
  }

  private static boolean isGuestAllowedRequest(String method, String path) {
    if (path.endsWith("/api/v1/auth/logout") && "POST".equalsIgnoreCase(method)) {
      return true;
    }
    if (!"GET".equalsIgnoreCase(method)) {
      return false;
    }
    return path.equals("/api/v1/auth/me")
        || path.equals("/api/v1/snapshot")
        || path.equals("/api/v1/relays")
        || path.equals("/api/v1/sensors")
        || path.equals("/api/v1/settings/ui")
        || (path.startsWith("/api/v1/sensors/") && !path.substring("/api/v1/sensors/".length()).contains("/"));
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
      throws ServletException, IOException {
    Optional<AuthUser> user = auth.findByToken(readCookie(request));
    String method = request.getMethod();
    String path = normalizePath(request.getRequestURI());
    String servletPath = normalizePath(request.getServletPath());
    if (user.isEmpty()) {
      boolean allowedScope =
          isCompanionAllowedRequest(method, path) || isCompanionAllowedRequest(method, servletPath);
      if (allowedScope && auth.matchesCompanionToken(request.getHeader("X-Companion-Token"))) {
        user = Optional.of(auth.companionBotUser());
      }
    }
    if (user.isEmpty()) {
      response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
      response.setCharacterEncoding(StandardCharsets.UTF_8.name());
      response.setContentType(MediaType.APPLICATION_JSON_VALUE);
      response.getWriter().write("{\"error\":\"unauthorized\"}");
      return;
    }
    if (auth.isGuest(user.get())) {
      boolean guestAllowed =
          isGuestAllowedRequest(method, path) || isGuestAllowedRequest(method, servletPath);
      if (!guestAllowed) {
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.getWriter().write("{\"error\":\"guest_read_only\"}");
        return;
      }
    }
    request.setAttribute(AuthService.REQUEST_USER, user.get());
    filterChain.doFilter(request, response);
  }

  private String readCookie(HttpServletRequest request) {
    Cookie[] cookies = request.getCookies();
    if (cookies == null) {
      return null;
    }
    String name = auth.cookieName();
    for (Cookie cookie : cookies) {
      if (name.equals(cookie.getName())) {
        return cookie.getValue();
      }
    }
    return null;
  }
}
