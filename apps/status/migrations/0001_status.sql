CREATE TABLE status_observations (component TEXT NOT NULL, slot INTEGER NOT NULL, healthy INTEGER NOT NULL, PRIMARY KEY (component, slot));
CREATE INDEX status_observations_slot ON status_observations(slot);
CREATE TABLE status_daily (component TEXT NOT NULL, day TEXT NOT NULL, healthy INTEGER NOT NULL, observed INTEGER NOT NULL, PRIMARY KEY (component, day));
CREATE INDEX status_daily_day ON status_daily(day);
CREATE TABLE status_incidents (id TEXT PRIMARY KEY, component TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER, previous_slot INTEGER);
CREATE INDEX status_incidents_start ON status_incidents(started_at);
CREATE TABLE status_summary (id INTEGER PRIMARY KEY, generated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE status_meta (id INTEGER PRIMARY KEY, started_at INTEGER NOT NULL);
