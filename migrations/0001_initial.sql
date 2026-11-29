PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  project_key TEXT NOT NULL,
  project_name TEXT NOT NULL,
  project_description TEXT NOT NULL DEFAULT '',
  next_issue INTEGER NOT NULL DEFAULT 1
);

INSERT OR IGNORE INTO app_settings (id, project_key, project_name, next_issue)
VALUES (1, 'PROJ', 'My Project', 1);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS board_columns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  position INTEGER NOT NULL
);

INSERT OR IGNORE INTO board_columns (id, name, color, position) VALUES
  ('backlog', 'Backlog', '#9298a5', 0),
  ('todo', 'To do', '#5673e8', 1),
  ('progress', 'In progress', '#e5a43b', 2),
  ('done', 'Done', '#35a77b', 3);

CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY,
  sequence INTEGER NOT NULL UNIQUE,
  title TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Task', 'Story', 'Bug', 'Epic')),
  priority TEXT NOT NULL CHECK (priority IN ('Highest', 'High', 'Medium', 'Low', 'Lowest')),
  status TEXT NOT NULL REFERENCES board_columns(id) ON UPDATE CASCADE,
  assignee TEXT NOT NULL DEFAULT '',
  labels TEXT NOT NULL DEFAULT '[]',
  description TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS issues_status_sequence ON issues(status, sequence DESC);
CREATE INDEX IF NOT EXISTS issues_assignee ON issues(assignee);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  created TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS comments_issue_created ON comments(issue_id, created);
