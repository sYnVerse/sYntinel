-- Tracks last alerted status per service for D1-backed webhook deduplication and cooldown.
-- Apply locally:  npx wrangler d1 migrations apply syntinel-history --local
-- Apply remotely: npx wrangler d1 migrations apply syntinel-history --remote

CREATE TABLE IF NOT EXISTS service_alert_state (
  service_id TEXT PRIMARY KEY,
  last_alerted_status TEXT NOT NULL CHECK (last_alerted_status IN ('up', 'degraded', 'down')),
  last_alerted_at INTEGER NOT NULL
);
