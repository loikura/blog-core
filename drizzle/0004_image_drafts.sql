ALTER TABLE entries ADD COLUMN body_cover_id TEXT;

CREATE TABLE entry_image_drafts (
  id TEXT PRIMARY KEY NOT NULL,
  bytes BLOB NOT NULL,
  mime TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX entry_image_drafts_created_at ON entry_image_drafts (created_at);
