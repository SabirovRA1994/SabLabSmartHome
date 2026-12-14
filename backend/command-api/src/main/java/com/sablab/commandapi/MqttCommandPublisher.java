package com.sablab.commandapi;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.eclipse.paho.client.mqttv3.IMqttDeliveryToken;
import org.eclipse.paho.client.mqttv3.MqttCallbackExtended;
import org.eclipse.paho.client.mqttv3.MqttClient;
import org.eclipse.paho.client.mqttv3.MqttConnectOptions;
import org.eclipse.paho.client.mqttv3.MqttException;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.eclipse.paho.client.mqttv3.persist.MemoryPersistence;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

@Service
public class MqttCommandPublisher {

  private static final Logger LOG = LoggerFactory.getLogger(MqttCommandPublisher.class);
  private static final long OPTIMISTIC_TTL_MS = 5_000L;

  private record PendingValue(String value, long expiresAtMs) {}

  private final MqttProperties mqtt;
  private final RelayCatalogProperties catalog;
  private final ConcurrentHashMap<String, String> confirmedCache = new ConcurrentHashMap<>();
  private final ConcurrentHashMap<String, PendingValue> optimisticCache = new ConcurrentHashMap<>();
  private final List<BiConsumer<String, String>> listeners = new CopyOnWriteArrayList<>();
  private MqttClient client;

  public MqttCommandPublisher(MqttProperties mqtt, RelayCatalogProperties catalog) {
    this.mqtt = mqtt;
    this.catalog = catalog;
  }

  @PostConstruct
  void connect() throws MqttException {
    String broker = "tcp://" + mqtt.host() + ":" + mqtt.port();
    client = new MqttClient(broker, mqtt.clientId(), new MemoryPersistence());
    client.setCallback(
        new MqttCallbackExtended() {
          @Override
          public void connectComplete(boolean reconnect, String serverURI) {
            if (reconnect) {
              Thread resub =
                  new Thread(MqttCommandPublisher.this::subscribeCatalog, "mqtt-resubscribe");
              resub.setDaemon(true);
              resub.start();
            }
          }

          @Override
          public void connectionLost(Throwable cause) {
            LOG.warn("MQTT connection lost: {}", cause != null ? cause.getMessage() : "unknown");
          }

          @Override
          public void messageArrived(String topic, MqttMessage message) {
            String payload = new String(message.getPayload(), StandardCharsets.UTF_8);
            confirmedCache.put(topic, payload);
            optimisticCache.remove(topic);
            for (BiConsumer<String, String> listener : listeners) {
              try {
                listener.accept(topic, payload);
              } catch (Exception ex) {
                LOG.warn("MQTT listener error on {}: {}", topic, ex.getMessage());
              }
            }
          }

          @Override
          public void deliveryComplete(IMqttDeliveryToken token) {}
        });
    MqttConnectOptions options = new MqttConnectOptions();
    options.setAutomaticReconnect(true);
    options.setCleanSession(true);
    options.setConnectionTimeout(8);
    options.setKeepAliveInterval(30);
    if (mqtt.username() != null && !mqtt.username().isBlank()) {
      options.setUserName(mqtt.username());
      options.setPassword(mqtt.password() != null ? mqtt.password().toCharArray() : new char[0]);
    }
    Thread connector =
        new Thread(
            () -> {
              long delayMs = 2000;
              while (!Thread.currentThread().isInterrupted()) {
                try {
                  if (client.isConnected()) {
                    return;
                  }
                  client.connect(options);
                  subscribeCatalog();
                  LOG.info("MQTT connected {}", broker);
                  return;
                } catch (MqttException e) {
                  LOG.error("MQTT connect failed: {}, retry in {}s", e.getMessage(), delayMs / 1000);
                  try {
                    Thread.sleep(delayMs);
                  } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    return;
                  }
                  delayMs = Math.min(delayMs * 2, 30_000);
                }
              }
            },
            "mqtt-connect");
    connector.setDaemon(true);
    connector.start();
  }

  public void addListener(BiConsumer<String, String> listener) {
    if (listener != null) {
      listeners.add(listener);
    }
  }

  public void publishBestEffort(String topic, String payload, boolean retained) {
    if (topic == null || topic.isBlank()) {
      return;
    }
    try {
      if (client == null || !client.isConnected()) {
        LOG.warn("MQTT offline, skipped best-effort publish to {}", topic);
        return;
      }
      MqttMessage message = new MqttMessage(payload.getBytes(StandardCharsets.UTF_8));
      message.setQos(1);
      message.setRetained(retained);
      client.publish(topic, message);
      LOG.info("Published{} {} → {}", retained ? " (retained)" : "", topic, payload);
    } catch (MqttException e) {
      LOG.warn("MQTT best-effort publish failed {}: {}", topic, e.getMessage());
    }
  }

  public void publish(String topic, String payload) {
    try {
      ensureConnected();
      MqttMessage message = new MqttMessage(payload.getBytes(StandardCharsets.UTF_8));
      message.setQos(1);
      message.setRetained(false);
      client.publish(topic, message);
      LOG.info("Published {} → {}", topic, payload);
    } catch (MqttException e) {
      throw new IllegalStateException("MQTT publish failed: " + topic, e);
    }
  }

  /**
   * Temporarily shows an optimistic value until the real MQTT state arrives or TTL expires.
   * Never overwrites the confirmed broker state permanently, so failed/unacknowledged commands
   * automatically roll back to the real device state.
   */
  public void remember(String topic, String payload) {
    if (topic != null && !topic.isBlank()) {
      optimisticCache.put(
          topic, new PendingValue(payload, System.currentTimeMillis() + OPTIMISTIC_TTL_MS));
    }
  }

  public String cached(String topic) {
    if (topic == null) {
      return null;
    }
    PendingValue pending = optimisticCache.get(topic);
    if (pending != null) {
      if (System.currentTimeMillis() < pending.expiresAtMs()) {
        return pending.value();
      }
      optimisticCache.remove(topic, pending);
    }
    return confirmedCache.get(topic);
  }

  public Map<String, String> snapshot() {
    long now = System.currentTimeMillis();
    Map<String, String> merged = new java.util.LinkedHashMap<>(confirmedCache);
    optimisticCache.forEach(
        (topic, pending) -> {
          if (now < pending.expiresAtMs()) {
            merged.put(topic, pending.value());
          } else {
            optimisticCache.remove(topic, pending);
          }
        });
    return Map.copyOf(merged);
  }

  public synchronized String read(String topic, long timeoutMs) {
    String existing = cached(topic);
    if (existing != null) {
      return existing;
    }
    try {
      ensureConnected();
      CountDownLatch latch = new CountDownLatch(1);
      long deadline = System.currentTimeMillis() + timeoutMs;
      while (cached(topic) == null && System.currentTimeMillis() < deadline) {
        latch.await(150, TimeUnit.MILLISECONDS);
      }
      String payload = cached(topic);
      if (payload == null) {
        throw new IllegalStateException("MQTT timeout: " + topic);
      }
      return payload;
    } catch (MqttException | InterruptedException e) {
      if (e instanceof InterruptedException) {
        Thread.currentThread().interrupt();
      }
      throw new IllegalStateException("MQTT read failed: " + topic, e);
    }
  }

  private void subscribeCatalog() {
    if (client == null || !client.isConnected()) {
      return;
    }
    Set<String> topics = new LinkedHashSet<>();
    catalog
        .getSensors()
        .values()
        .forEach(
            sensor -> {
              if (sensor.getTopic() != null && !sensor.getTopic().isBlank()) {
                topics.add(sensor.getTopic());
              }
            });
    catalog
        .getRelays()
        .values()
        .forEach(
            relay -> {
              String state = relay.resolveStateTopic();
              if (state != null && !state.isBlank()) {
                topics.add(state);
              }
            });
    if (topics.isEmpty()) {
      return;
    }
    String[] filters = topics.toArray(String[]::new);
    int[] qos = new int[filters.length];
    Arrays.fill(qos, 0);
    try {
      client.subscribe(filters, qos);
      LOG.info("MQTT subscribed to {} catalog topics", filters.length);
    } catch (MqttException e) {
      LOG.warn("MQTT subscribe failed: {}", e.getMessage());
    }
  }

  private void ensureConnected() throws MqttException {
    if (client == null) {
      connect();
      return;
    }
    if (!client.isConnected()) {
      LOG.warn("MQTT disconnected, reconnecting");
      client.reconnect();
    }
  }

  @PreDestroy
  void disconnect() {
    if (client == null) {
      return;
    }
    try {
      if (client.isConnected()) {
        client.disconnect();
      }
      client.close();
    } catch (MqttException e) {
      LOG.warn("MQTT disconnect: {}", e.getMessage());
    }
  }
}
