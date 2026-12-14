package com.sablab.commandapi;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "command-api")
public class RelayCatalogProperties {

  private Map<String, RelayBinding> relays = new LinkedHashMap<>();
  private Map<String, SensorBinding> sensors = new LinkedHashMap<>();

  public Map<String, RelayBinding> getRelays() {
    return relays;
  }

  public void setRelays(Map<String, RelayBinding> relays) {
    this.relays = relays != null ? relays : new LinkedHashMap<>();
  }

  public Map<String, SensorBinding> getSensors() {
    return sensors;
  }

  public void setSensors(Map<String, SensorBinding> sensors) {
    this.sensors = sensors != null ? sensors : new LinkedHashMap<>();
  }

  public static class RelayBinding {
    private String topic;
    private String stateTopic;
    private String onPayload = "1";
    private String offPayload = "0";
    private String stateOnPayload;
    private String stateOffPayload;
    private boolean companionAllowed = false;

    public String resolveStateTopic() {
      if (stateTopic != null && !stateTopic.isBlank()) {
        return stateTopic;
      }
      if (topic != null && topic.endsWith("/on")) {
        return topic.substring(0, topic.length() - 3);
      }
      return topic;
    }

    public String getTopic() {
      return topic;
    }

    public void setTopic(String topic) {
      this.topic = topic;
    }

    public String getOnPayload() {
      return onPayload;
    }

    public void setOnPayload(String onPayload) {
      this.onPayload = onPayload;
    }

    public String getOffPayload() {
      return offPayload;
    }

    public void setOffPayload(String offPayload) {
      this.offPayload = offPayload;
    }

    public String getStateTopic() {
      return stateTopic;
    }

    public void setStateTopic(String stateTopic) {
      this.stateTopic = stateTopic;
    }

    public String getStateOnPayload() {
      return stateOnPayload;
    }

    public void setStateOnPayload(String stateOnPayload) {
      this.stateOnPayload = stateOnPayload;
    }

    public String getStateOffPayload() {
      return stateOffPayload;
    }

    public void setStateOffPayload(String stateOffPayload) {
      this.stateOffPayload = stateOffPayload;
    }

    public boolean isCompanionAllowed() {
      return companionAllowed;
    }

    public void setCompanionAllowed(boolean companionAllowed) {
      this.companionAllowed = companionAllowed;
    }

    public String resolveRememberedState(boolean on) {
      if (on) {
        return stateOnPayload != null && !stateOnPayload.isBlank() ? stateOnPayload : onPayload;
      }
      return stateOffPayload != null && !stateOffPayload.isBlank() ? stateOffPayload : offPayload;
    }
  }

  public static class SensorBinding {
    private String topic;
    private String writeTopic;
    private String writeTemplate;
    private String unit = "";
    private boolean writable = false;
    private boolean companionAllowed = false;

    public String resolveWriteTopic() {
      if (writeTopic != null && !writeTopic.isBlank()) {
        return writeTopic;
      }
      if (topic != null && topic.endsWith("/on")) {
        return topic;
      }
      return topic == null ? "" : topic + "/on";
    }

    public String resolveWritePayload(String value) {
      if (writeTemplate == null || writeTemplate.isBlank()) {
        return value;
      }
      return writeTemplate.replace("{value}", jsonLiteral(value));
    }

    public String getWriteTemplate() {
      return writeTemplate;
    }

    public void setWriteTemplate(String writeTemplate) {
      this.writeTemplate = writeTemplate;
    }

    private static String jsonLiteral(String value) {
      try {
        Double.parseDouble(value);
        return value;
      } catch (NumberFormatException e) {
        return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
      }
    }

    public String getTopic() {
      return topic;
    }

    public void setTopic(String topic) {
      this.topic = topic;
    }

    public String getWriteTopic() {
      return writeTopic;
    }

    public void setWriteTopic(String writeTopic) {
      this.writeTopic = writeTopic;
    }

    public String getUnit() {
      return unit;
    }

    public void setUnit(String unit) {
      this.unit = unit != null ? unit : "";
    }

    public boolean isWritable() {
      return writable;
    }

    public void setWritable(boolean writable) {
      this.writable = writable;
    }

    public boolean isCompanionAllowed() {
      return companionAllowed;
    }

    public void setCompanionAllowed(boolean companionAllowed) {
      this.companionAllowed = companionAllowed;
    }
  }
}
