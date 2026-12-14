package com.sablab.commandapi;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ResponseStatus;

@ResponseStatus(HttpStatus.NOT_FOUND)
public class CompanionNotFoundException extends RuntimeException {
  public CompanionNotFoundException(String message) {
    super(message);
  }
}
