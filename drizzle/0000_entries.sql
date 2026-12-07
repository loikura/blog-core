CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  work TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('动画截图','插画','壁纸')),
  note TEXT NOT NULL,
  image TEXT NOT NULL,
  mime TEXT NOT NULL,
  image_revision TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS entries_created_at ON entries (created_at DESC, id DESC);
