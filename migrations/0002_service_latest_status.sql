-- Lightweight lookup table tracking each service's latest recorded status.
-- Avoids full-table GROUP BY scans of status_snapshots on every 5-minute cron tick.
-- Apply locally:  npx wrangler d1 migrations apply syntinel-history --local
-- Apply remotely: npx wrangler d1 migrations apply syntinel-history --remote

CREATE TABLE IF NOT EXISTS service_latest_status (
  service_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('up', 'degraded', 'down')),
  recorded_at INTEGER NOT NULL
);

-- Backfill from existing status_snapshots so deployments do not emit spurious transitions.
-- On ties for (service_id, recorded_at), the highest id wins (matching prior ORDER BY s.id ASC behavior).
INSERT OR REPLACE INTO service_latest_status (service_id, status, recorded_at)
SELECT s.service_id, s.status, s.recorded_at
FROM status_snapshots s
INNER JOIN (
  SELECT s2.service_id, MAX(s2.id) AS max_id
  FROM status_snapshots s2
  INNER JOIN (
    SELECT service_id, MAX(recorded_at) AS max_recorded_at
    FROM status_snapshots
    GROUP BY service_id
  ) latest
    ON latest.service_id = s2.service_id
   AND latest.max_recorded_at = s2.recorded_at
  GROUP BY s2.service_id
) winning
  ON winning.max_id = s.id;
