CREATE TABLE studio_workspace (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision TEXT NOT NULL,
  data TEXT NOT NULL
);

CREATE TABLE studio_media (
  id TEXT PRIMARY KEY,
  bytes BLOB NOT NULL,
  mime TEXT NOT NULL
);
