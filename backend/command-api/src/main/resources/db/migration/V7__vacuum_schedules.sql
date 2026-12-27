CREATE TABLE vacuum_schedules (
  id BIGSERIAL PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  kind VARCHAR(16) NOT NULL DEFAULT 'recurring',
  time_of_day VARCHAR(5) NOT NULL,
  days_mask VARCHAR(32) NOT NULL DEFAULT '',
  run_date DATE,
  label VARCHAR(120) NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  source VARCHAR(32) NOT NULL DEFAULT 'panel',
  last_run_at TIMESTAMP WITH TIME ZONE,
  last_run_status VARCHAR(64) NOT NULL DEFAULT '',
  last_run_detail TEXT NOT NULL DEFAULT '',
  last_triggered_slot VARCHAR(32) NOT NULL DEFAULT '',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_vacuum_schedules_enabled ON vacuum_schedules (enabled, kind, time_of_day);
