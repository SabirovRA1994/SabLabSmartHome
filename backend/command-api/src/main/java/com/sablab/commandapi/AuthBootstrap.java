package com.sablab.commandapi;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

@Component
public class AuthBootstrap implements ApplicationRunner {

  private static final Logger log = LoggerFactory.getLogger(AuthBootstrap.class);

  private final AuthProperties properties;

  public AuthBootstrap(AuthProperties properties) {
    this.properties = properties;
  }

  @Override
  public void run(ApplicationArguments args) {
    if (properties.getBootstrapPassword() == null || properties.getBootstrapPassword().isBlank()) {
      log.warn("AUTH_BOOTSTRAP_PASSWORD is empty — UI login will reject owner attempts");
    } else {
      log.info("Auth ready for login {}", properties.getBootstrapLogin());
    }
    if (properties.getGuestPassword() != null && !properties.getGuestPassword().isBlank()) {
      log.info("Guest read-only login enabled for {}", properties.getGuestLogin());
    }
  }
}
