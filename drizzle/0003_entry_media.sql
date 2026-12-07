ALTER TABLE entries ADD COLUMN body_blocks TEXT;

CREATE TABLE entry_body_images (
  id TEXT PRIMARY KEY NOT NULL,
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  bytes BLOB NOT NULL,
  mime TEXT NOT NULL
);
CREATE INDEX entry_body_images_entry ON entry_body_images (entry_id);

CREATE TABLE entry_audio (
  entry_id TEXT PRIMARY KEY NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  bytes BLOB NOT NULL,
  mime TEXT NOT NULL,
  name TEXT NOT NULL
);
