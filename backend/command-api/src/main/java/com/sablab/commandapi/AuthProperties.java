package com.sablab.commandapi;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "auth")
public class AuthProperties {

  private String cookieName = "sablab_session";
  private int sessionDays = 14;
  private String bootstrapLogin = "owner";
  private String bootstrapPassword = "";
  private String bootstrapDisplayName = "Owner";
  private String guestLogin = "guest";
  private String guestPassword = "";
  private String guestDisplayName = "Гость";
  private String companionApiToken = "";

  public String getCookieName() {
    return cookieName;
  }

  public void setCookieName(String cookieName) {
    this.cookieName = cookieName;
  }

  public int getSessionDays() {
    return sessionDays;
  }

  public void setSessionDays(int sessionDays) {
    this.sessionDays = sessionDays;
  }

  public String getBootstrapLogin() {
    return bootstrapLogin;
  }

  public void setBootstrapLogin(String bootstrapLogin) {
    this.bootstrapLogin = bootstrapLogin;
  }

  public String getBootstrapPassword() {
    return bootstrapPassword;
  }

  public void setBootstrapPassword(String bootstrapPassword) {
    this.bootstrapPassword = bootstrapPassword;
  }

  public String getBootstrapDisplayName() {
    return bootstrapDisplayName;
  }

  public void setBootstrapDisplayName(String bootstrapDisplayName) {
    this.bootstrapDisplayName = bootstrapDisplayName;
  }

  public String getGuestLogin() {
    return guestLogin;
  }

  public void setGuestLogin(String guestLogin) {
    this.guestLogin = guestLogin;
  }

  public String getGuestPassword() {
    return guestPassword;
  }

  public void setGuestPassword(String guestPassword) {
    this.guestPassword = guestPassword;
  }

  public String getGuestDisplayName() {
    return guestDisplayName;
  }

  public void setGuestDisplayName(String guestDisplayName) {
    this.guestDisplayName = guestDisplayName;
  }

  public String getCompanionApiToken() {
    return companionApiToken;
  }

  public void setCompanionApiToken(String companionApiToken) {
    this.companionApiToken = companionApiToken == null ? "" : companionApiToken;
  }
}
