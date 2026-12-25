-- Multi-region Globalping latency probe metrics (one latest row per service and region).
-- Apply locally:  npx wrangler d1 migrations apply syntinel-history --local
-- Apply remotely: npx wrangler d1 migrations apply syntinel-history --remote

CREATE TABLE IF NOT EXISTS regional_probe_metrics (
  service_id TEXT NOT NULL,
  region TEXT NOT NULL CHECK (region IN ('NA', 'EU', 'APAC')),
  target TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('ping', 'http')),
  rtt_ms INTEGER,
  packet_loss REAL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'degraded', 'failed')),
  measured_at INTEGER NOT NULL,
  PRIMARY KEY (service_id, region)
);

CREATE INDEX IF NOT EXISTS idx_regional_probe_metrics_measured_at
  ON regional_probe_metrics (measured_at DESC);
