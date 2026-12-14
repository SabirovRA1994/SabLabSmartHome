package com.sablab.commandapi;

import java.util.UUID;

public record AuthUser(UUID id, String login, String displayName, String role) {}
