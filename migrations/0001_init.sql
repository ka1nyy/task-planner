CREATE TABLE documents (
  date     TEXT PRIMARY KEY, -- 'YYYY-MM-DD' or 'inbox'
  markdown TEXT NOT NULL,
  version  INTEGER NOT NULL
);

-- A writer sends the version it read plus one. If someone else wrote in between, the statement
-- fails, and D1 rolls back the whole batch it belongs to.
CREATE TRIGGER documents_reject_stale_write
BEFORE UPDATE ON documents
WHEN NEW.version <> OLD.version + 1
BEGIN
  SELECT RAISE(ABORT, 'stale document');
END;

-- AUTOINCREMENT: the id of an undone change must never be given to a new one, or a late
-- "undo 5" could revert something the user has not seen.
CREATE TABLE changes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT NOT NULL CHECK (actor IN ('web', 'mcp')),
  summary    TEXT NOT NULL,
  before     TEXT NOT NULL, -- JSON: { date: markdown before the change }
  created_at TEXT NOT NULL
);
