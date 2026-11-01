ALTER TABLE status_meta ADD COLUMN last_slot INTEGER;
ALTER TABLE status_meta ADD COLUMN checked_at INTEGER;
CREATE TABLE status_states (
  component TEXT PRIMARY KEY,
  slot INTEGER NOT NULL,
  checked_at INTEGER NOT NULL,
  healthy INTEGER NOT NULL,
  open_incident TEXT
);
DROP INDEX status_incidents_start;
CREATE INDEX status_incidents_start ON status_incidents(started_at, id);
