package com.sablab.commandapi;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ResponseStatus;

@ResponseStatus(HttpStatus.BAD_REQUEST)
public class SensorNotWritableException extends RuntimeException {

  public SensorNotWritableException(String id) {
    super("Sensor is not writable: " + id);
  }
}
