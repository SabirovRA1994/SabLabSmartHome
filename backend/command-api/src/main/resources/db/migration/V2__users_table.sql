CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  telegram_user_id BIGINT UNIQUE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE shopping_items ADD COLUMN added_by_user_id BIGINT REFERENCES users (id);
ALTER TABLE trash_state ADD COLUMN updated_by_user_id BIGINT REFERENCES users (id);
ALTER TABLE trash_events ADD COLUMN actor_user_id BIGINT REFERENCES users (id);
ALTER TABLE idea_notes ADD COLUMN author_user_id BIGINT REFERENCES users (id);

CREATE INDEX idx_shopping_items_user ON shopping_items (added_by_user_id);
CREATE INDEX idx_idea_notes_user ON idea_notes (author_user_id);
