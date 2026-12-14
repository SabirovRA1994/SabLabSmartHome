package com.sablab.commandapi;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "mqtt")
public record MqttProperties(
    String host,
    int port,
    String clientId,
    String username,
    String password
) {}
