CREATE TABLE shopping_lists (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX idx_shopping_lists_status ON shopping_lists (status, created_at DESC);

CREATE TABLE shopping_items (
  id BIGSERIAL PRIMARY KEY,
  list_id BIGINT NOT NULL REFERENCES shopping_lists (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  quantity TEXT NOT NULL DEFAULT '',
  is_bought BOOLEAN NOT NULL DEFAULT FALSE,
  added_by TEXT NOT NULL DEFAULT '',
  source VARCHAR(32) NOT NULL DEFAULT 'panel',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  bought_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX idx_shopping_items_list ON shopping_items (list_id, is_bought, created_at DESC);

CREATE TABLE trash_state (
  id INT PRIMARY KEY CHECK (id = 1),
  needed BOOLEAN NOT NULL DEFAULT FALSE,
  note TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  source VARCHAR(32) NOT NULL DEFAULT 'panel',
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_reminded_at TIMESTAMP WITH TIME ZONE
);

INSERT INTO trash_state (id, needed, note, updated_by, source)
VALUES (1, FALSE, '', 'system', 'init');

CREATE TABLE trash_events (
  id BIGSERIAL PRIMARY KEY,
  event_type VARCHAR(32) NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  source VARCHAR(32) NOT NULL DEFAULT 'panel',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_trash_events_created ON trash_events (created_at DESC);

CREATE TABLE idea_notes (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  raw_text TEXT NOT NULL,
  transcript TEXT NOT NULL DEFAULT '',
  markdown_body TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  source_type VARCHAR(32) NOT NULL DEFAULT 'text',
  status VARCHAR(32) NOT NULL DEFAULT 'inbox' CHECK (status IN ('inbox', 'processed', 'archived')),
  author TEXT NOT NULL DEFAULT '',
  telegram_message_id BIGINT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX idx_idea_notes_status ON idea_notes (status, created_at DESC);
