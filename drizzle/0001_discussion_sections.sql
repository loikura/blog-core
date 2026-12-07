CREATE TABLE entries_v2 (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  work TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('动漫杂谈','图片分享','游戏分享','音乐分享')),
  note TEXT NOT NULL,
  image TEXT NOT NULL,
  mime TEXT NOT NULL,
  image_revision TEXT NOT NULL,
  created_at TEXT NOT NULL
);
INSERT INTO entries_v2 (id, title, work, category, note, image, mime, image_revision, created_at)
SELECT id, title, work, CASE category WHEN '动画截图' THEN '动漫杂谈' ELSE '图片分享' END,
       note, image, mime, image_revision, created_at
FROM entries;
DROP TABLE entries;
ALTER TABLE entries_v2 RENAME TO entries;
CREATE INDEX entries_created_at ON entries (created_at DESC, id DESC);
