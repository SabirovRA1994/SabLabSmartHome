CREATE TABLE household_tasks (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  done BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT NOT NULL DEFAULT '',
  created_by_user_id BIGINT REFERENCES users (id),
  source VARCHAR(32) NOT NULL DEFAULT 'panel',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  done_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX idx_household_tasks_done ON household_tasks (done, created_at DESC);
CREATE INDEX idx_household_tasks_user ON household_tasks (created_by_user_id);
