CREATE TABLE site_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  tagline TEXT NOT NULL,
  about TEXT NOT NULL,
  owner TEXT NOT NULL DEFAULT '',
  interests TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',
  banner TEXT,
  banner_mime TEXT,
  banner_revision TEXT
);

INSERT INTO site_profile (id, tagline, about)
VALUES (1, '聊动漫、晒图片，也分享最近在玩和在听的东西。', '这是我放动漫杂谈、图片、游戏和音乐的地方。看到什么喜欢的，就记在这里。');
