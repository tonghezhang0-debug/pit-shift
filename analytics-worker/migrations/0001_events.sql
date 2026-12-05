-- One row per event name. The counter is the only thing stored: no country, no IP, no player data.
CREATE TABLE IF NOT EXISTS events (
	name TEXT PRIMARY KEY NOT NULL,
	count INTEGER NOT NULL DEFAULT 0
);
