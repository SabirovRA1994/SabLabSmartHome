package com.sablab.commandapi;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;

@SpringBootApplication
@EnableConfigurationProperties({MqttProperties.class, RelayCatalogProperties.class, AuthProperties.class})
public class CommandApiApplication {

  public static void main(String[] args) {
    SpringApplication.run(CommandApiApplication.class, args);
  }
}
