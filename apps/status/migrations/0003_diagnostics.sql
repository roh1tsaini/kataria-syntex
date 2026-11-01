CREATE TABLE diagnostic_budget (id INTEGER PRIMARY KEY CHECK (id = 1), day INTEGER NOT NULL, actions INTEGER NOT NULL, rows INTEGER NOT NULL);
INSERT INTO diagnostic_budget VALUES (1, 0, 0, 0);
CREATE TABLE diagnostics (
  id TEXT PRIMARY KEY, code TEXT NOT NULL, category TEXT NOT NULL, platform TEXT NOT NULL,
  route TEXT NOT NULL, version TEXT NOT NULL, correlation_id TEXT NOT NULL,
  first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, occurrences INTEGER NOT NULL,
  alert_at INTEGER NOT NULL, alert_token TEXT NOT NULL, frames TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX diagnostics_expiry ON diagnostics(first_seen, id);
CREATE TRIGGER diagnostic_admit BEFORE INSERT ON diagnostics BEGIN
  SELECT CASE WHEN (SELECT CASE WHEN day = NEW.first_seen / 86400000 THEN actions ELSE 0 END FROM diagnostic_budget WHERE id = 1) >= 1000 THEN RAISE(IGNORE) END;
  SELECT CASE WHEN (SELECT rows FROM diagnostic_budget WHERE id = 1) >= 10000 AND NOT EXISTS (SELECT 1 FROM diagnostics WHERE id = NEW.id) THEN RAISE(IGNORE) END;
  UPDATE diagnostic_budget SET actions = CASE WHEN day = NEW.first_seen / 86400000 THEN actions + 1 ELSE 1 END, day = NEW.first_seen / 86400000, rows = rows + CASE WHEN EXISTS (SELECT 1 FROM diagnostics WHERE id = NEW.id) THEN 0 ELSE 1 END WHERE id = 1;
END;
CREATE TRIGGER diagnostic_deleted AFTER DELETE ON diagnostics BEGIN
  UPDATE diagnostic_budget SET rows = rows - 1 WHERE id = 1;
END;
