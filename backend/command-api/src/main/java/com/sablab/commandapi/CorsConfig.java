package com.sablab.commandapi;

import java.util.ArrayList;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class CorsConfig {

  private final String extraOriginPatterns;

  public CorsConfig(@Value("${cors.allowed-origin-patterns:}") String extraOriginPatterns) {
    this.extraOriginPatterns = extraOriginPatterns == null ? "" : extraOriginPatterns;
  }

  @Bean
  WebMvcConfigurer corsConfigurer() {
    List<String> patterns = new ArrayList<>();
    patterns.add("http://127.0.0.1:*");
    patterns.add("http://localhost:*");
    patterns.add("http://192.168.*:*");
    patterns.add("http://10.*:*");
    patterns.add("http://*.local:*");
    for (String part : extraOriginPatterns.split(",")) {
      String trimmed = part.trim();
      if (!trimmed.isEmpty()) {
        patterns.add(trimmed);
      }
    }
    String[] allowed = patterns.toArray(new String[0]);

    return new WebMvcConfigurer() {
      @Override
      public void addCorsMappings(CorsRegistry registry) {
        registry
            .addMapping("/api/**")
            .allowedOriginPatterns(allowed)
            .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
            .allowedHeaders("Content-Type", "X-Companion-Token")
            .allowCredentials(true);
      }
    };
  }
}
