package com.sablab.commandapi;

import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Thin cookie-authenticated proxy that forwards panel voice recordings to companion-bot.
 * Keeps all STT/LLM logic and keys strictly outside command-api.
 */
@RestController
@RequestMapping("/api/v1/voice")
public class VoiceController {

  private static final Logger LOG = LoggerFactory.getLogger(VoiceController.class);

  private final AuthProperties authProperties;
  private final String companionBotUrl;
  private final HttpClient httpClient;

  public VoiceController(
      AuthProperties authProperties,
      @Value("${companion.bot-url:http://companion-bot:8090}") String companionBotUrl) {
    this.authProperties = authProperties;
    this.companionBotUrl = companionBotUrl == null ? "" : companionBotUrl.replaceAll("/+$", "");
    this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
  }

  @PostMapping(produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<String> proxyVoice(
      @RequestBody(required = false) byte[] audio,
      @RequestParam(defaultValue = "voice.webm") String filename,
      @RequestParam(defaultValue = "general") String topicHint,
      @RequestParam(required = false) Long actorUserId,
      HttpServletRequest request) {
    if (audio == null || audio.length == 0) {
      return ResponseEntity.badRequest().body("{\"error\":\"Пустая аудиозапись\"}");
    }
    if (companionBotUrl.isBlank()) {
      return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
          .body("{\"error\":\"Голосовой сервис не настроен\"}");
    }

    String actorName = "";
    Object attr = request.getAttribute(AuthService.REQUEST_USER);
    if (attr instanceof AuthUser user) {
      actorName = user.displayName();
    }

    HttpRequest.Builder reqBuilder =
        HttpRequest.newBuilder()
            .uri(URI.create(companionBotUrl + "/internal/voice"))
            .timeout(Duration.ofSeconds(75))
            .header("Content-Type", "application/octet-stream")
            .header("X-Audio-Filename", sanitizeHeader(filename, "voice.webm"))
            .header("X-Topic-Hint", sanitizeHeader(topicHint, "general"))
            .header("X-Actor-Name", sanitizeHeader(actorName, ""));

    String token = authProperties.getCompanionApiToken();
    if (token != null && !token.isBlank()) {
      reqBuilder.header("X-Companion-Token", token.trim());
    }
    if (actorUserId != null) {
      reqBuilder.header("X-Actor-User-Id", String.valueOf(actorUserId));
    }

    try {
      HttpResponse<String> upstream =
          httpClient.send(
              reqBuilder.POST(HttpRequest.BodyPublishers.ofByteArray(audio)).build(),
              HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
      return ResponseEntity.status(upstream.statusCode())
          .contentType(MediaType.APPLICATION_JSON)
          .body(upstream.body());
    } catch (Exception ex) {
      LOG.warn("Voice proxy to {} failed: {}", companionBotUrl, ex.getMessage());
      return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
          .contentType(MediaType.APPLICATION_JSON)
          .body("{\"error\":\"Голосовой сервис (companion-bot) недоступен\"}");
    }
  }

  private static String sanitizeHeader(String value, String fallback) {
    if (value == null || value.isBlank()) {
      return fallback;
    }
    return value.replaceAll("[\\r\\n]", "").trim();
  }
}
