CREATE TABLE task_topics (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(64) NOT NULL UNIQUE,
  sort_order INT NOT NULL DEFAULT 100,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO task_topics (name, sort_order) VALUES
  ('Личные', 10),
  ('Ремонт', 20),
  ('Умный дом', 30),
  ('Дом и быт', 40);

ALTER TABLE household_tasks
  ADD COLUMN topic_id BIGINT REFERENCES task_topics (id) ON DELETE SET NULL;

CREATE INDEX idx_household_tasks_topic ON household_tasks (topic_id, done);
