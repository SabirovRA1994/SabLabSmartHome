ALTER TABLE household_tasks
  ADD COLUMN due_date DATE;

CREATE INDEX idx_household_tasks_due_date ON household_tasks (due_date, done);
