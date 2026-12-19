-- Cloudflare D1 schema for persisted sYntinel uptime and latency history.
-- Apply locally:  npx wrangler d1 migrations apply syntinel-history --local
-- Apply remotely: npx wrangler d1 migrations apply syntinel-history --remote

CREATE TABLE IF NOT EXISTS status_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id TEXT NOT NULL,
  service_name TEXT NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('up', 'degraded', 'down')),
  latency_ms INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_status_snapshots_service_time
  ON status_snapshots (service_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_status_snapshots_recorded_at
  ON status_snapshots (recorded_at);

CREATE TABLE IF NOT EXISTS status_transitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id TEXT NOT NULL,
  service_name TEXT NOT NULL,
  provider TEXT NOT NULL,
  previous_status TEXT CHECK (previous_status IS NULL OR previous_status IN ('up', 'degraded', 'down')),
  next_status TEXT NOT NULL CHECK (next_status IN ('up', 'degraded', 'down')),
  latency_ms INTEGER NOT NULL,
  summary TEXT NOT NULL,
  transitioned_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_status_transitions_service_time
  ON status_transitions (service_id, transitioned_at DESC);

CREATE INDEX IF NOT EXISTS idx_status_transitions_time
  ON status_transitions (transitioned_at DESC);
