ALTER TABLE shopping_lists
  ADD COLUMN category VARCHAR(32) NOT NULL DEFAULT 'groceries'
  CHECK (category IN ('groceries', 'clothes', 'attention'));

CREATE INDEX idx_shopping_lists_category
  ON shopping_lists (category, status, created_at DESC);
