import type { OutageDto } from './app/outage.models';
import type {
  HistoryBucketDto,
  LatencyPointDto,
  ServiceHistoryResponseDto,
  ServiceStatus,
  StatusTransitionDto,
  UptimeBucketStatus,
} from './app/history.models';
import { truncateText } from './providers/icons';

export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_HISTORY_HOURS = 24;
export const MIN_HISTORY_HOURS = 1;
export const MAX_HISTORY_HOURS = 168;
export const DEFAULT_BUCKET_COUNT = 30;
export const MAX_LATENCY_SERIES_POINTS = 48;
export const MAX_TRANSITIONS = 25;
export const MAX_TRANSITION_SUMMARY_LENGTH = 240;

const HOUR_MS = 60 * 60 * 1000;

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta?: Record<string, unknown>;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

interface SnapshotRow {
  service_id: string;
  provider: string;
  status: ServiceStatus;
  latency_ms: number;
  recorded_at: number;
}

interface LatestStatusRow {
  service_id: string;
  status: ServiceStatus;
}

interface TransitionRow {
  id: number;
  service_id: string;
  service_name: string;
  provider: string;
  previous_status: ServiceStatus | null;
  next_status: ServiceStatus;
  latency_ms: number;
  summary: string;
  transitioned_at: number;
}

const STATUS_SEVERITY: Record<UptimeBucketStatus, number> = {
  unknown: 0,
  up: 1,
  degraded: 2,
  down: 3,
};

function sanitizeLatency(latencyMs: number): number {
  if (!Number.isFinite(latencyMs)) {
    return 0;
  }
  return Math.max(0, Math.round(latencyMs));
}

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function pickWorstStatus(current: UptimeBucketStatus, candidate: ServiceStatus): UptimeBucketStatus {
  return STATUS_SEVERITY[candidate] >= STATUS_SEVERITY[current] ? candidate : current;
}

function pickWorstServiceStatus(current: ServiceStatus, candidate: ServiceStatus): ServiceStatus {
  return STATUS_SEVERITY[candidate] >= STATUS_SEVERITY[current] ? candidate : current;
}

export function clampHistoryHours(hours?: number): number {
  return clampInt(hours, MIN_HISTORY_HOURS, MAX_HISTORY_HOURS, DEFAULT_HISTORY_HOURS);
}

export function createSimulatedHistoryResponse(options?: {
  serviceId?: string | null;
  hours?: number;
  provider?: string;
  nowMs?: number;
}): ServiceHistoryResponseDto {
  const hours = clampHistoryHours(options?.hours);
  return {
    mode: 'simulated',
    provider: options?.provider ?? 'simulated',
    serviceId: options?.serviceId?.trim() || null,
    hours,
    generatedAt: options?.nowMs ?? Date.now(),
    uptimePercent: null,
    totalSamples: 0,
    buckets: [],
    latencySeries: [],
    transitions: [],
  };
}

export function downsampleLatencySeries(
  points: LatencyPointDto[],
  maxPoints = MAX_LATENCY_SERIES_POINTS,
): LatencyPointDto[] {
  const limit = Math.max(1, Math.trunc(maxPoints));
  if (points.length <= limit) {
    return points;
  }

  const sampled: LatencyPointDto[] = [];
  for (let i = 0; i < limit; i++) {
    const startIdx = Math.floor((i * points.length) / limit);
    const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) * points.length) / limit));
    let latencySum = 0;
    let count = 0;
    let status: ServiceStatus = points[startIdx].status;
    let timestamp = points[endIdx - 1].timestamp;

    for (let j = startIdx; j < endIdx; j++) {
      const point = points[j];
      latencySum += point.latencyMs;
      count += 1;
      status = pickWorstServiceStatus(status, point.status);
      timestamp = point.timestamp;
    }

    sampled.push({
      timestamp,
      latencyMs: Math.round(latencySum / count),
      status,
    });
  }

  return sampled;
}

/**
 * Returns the most recent recorded_at epoch timestamp in status_snapshots, or null if empty.
 */
export async function getLatestSnapshotTimestamp(db: D1Database): Promise<number | null> {
  const row = await db
    .prepare(`SELECT MAX(recorded_at) AS latest FROM status_snapshots`)
    .first<{ latest: number | null }>();
  if (!row || typeof row.latest !== 'number' || !Number.isFinite(row.latest)) {
    return null;
  }
  return row.latest;
}

/**
 * Persists a point-in-time snapshot for each outage, records any status transitions
 * relative to the latest stored status per service, updates service_latest_status,
 * and prunes historical records older than 7 days.
 */
export async function recordOutageSnapshots(
  db: D1Database,
  outages: OutageDto[],
  provider: string,
  nowMs = Date.now(),
): Promise<{ snapshotsInserted: number; transitionsInserted: number }> {
  const cutoffMs = nowMs - RETENTION_MS;
  const latestResult = await db
    .prepare(`SELECT service_id, status FROM service_latest_status`)
    .all<LatestStatusRow>();

  const previousByService = new Map<string, ServiceStatus>();
  for (const row of latestResult.results ?? []) {
    previousByService.set(row.service_id, row.status);
  }

  const insertSnapshotSql = `INSERT INTO status_snapshots (service_id, service_name, provider, status, latency_ms, recorded_at) VALUES (?, ?, ?, ?, ?, ?)`;
  const upsertLatestStatusSql = `INSERT INTO service_latest_status (service_id, status, recorded_at) VALUES (?, ?, ?) ON CONFLICT(service_id) DO UPDATE SET status = excluded.status, recorded_at = excluded.recorded_at`;
  const insertTransitionSql = `INSERT INTO status_transitions (service_id, service_name, provider, previous_status, next_status, latency_ms, summary, transitioned_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

  const statements: D1PreparedStatement[] = [];
  let snapshotsInserted = 0;
  let transitionsInserted = 0;

  for (const outage of outages) {
    const latencyMs = sanitizeLatency(outage.latencyMs);
    const serviceName = outage.title || outage.id;
    const effectiveProvider = provider || outage.platform || 'unknown';

    statements.push(
      db
        .prepare(insertSnapshotSql)
        .bind(outage.id, serviceName, effectiveProvider, outage.status, latencyMs, nowMs),
    );
    snapshotsInserted += 1;

    const prevStatus = previousByService.get(outage.id) ?? null;
    if (prevStatus !== outage.status) {
      statements.push(db.prepare(upsertLatestStatusSql).bind(outage.id, outage.status, nowMs));
    }

    const hasChanged =
      prevStatus === null ? outage.status !== 'up' : prevStatus !== outage.status;

    if (hasChanged) {
      const summary = truncateText(
        outage.description || `Status changed to ${outage.status.toUpperCase()}.`,
        MAX_TRANSITION_SUMMARY_LENGTH,
      );
      statements.push(
        db
          .prepare(insertTransitionSql)
          .bind(
            outage.id,
            serviceName,
            effectiveProvider,
            prevStatus,
            outage.status,
            latencyMs,
            summary,
            nowMs,
          ),
      );
      transitionsInserted += 1;
    }

    previousByService.set(outage.id, outage.status);
  }

  statements.push(
    db.prepare(`DELETE FROM status_snapshots WHERE recorded_at < ?`).bind(cutoffMs),
    db.prepare(`DELETE FROM status_transitions WHERE transitioned_at < ?`).bind(cutoffMs),
  );

  await db.batch(statements);
  return { snapshotsInserted, transitionsInserted };
}

/**
 * Queries persisted snapshots and transitions over the trailing window and aggregates
 * them into chronological uptime buckets and a downsampled latency series.
 */
export async function queryServiceHistory(
  db: D1Database,
  options: {
    serviceId?: string | null;
    hours?: number;
    bucketCount?: number;
    nowMs?: number;
  } = {},
): Promise<ServiceHistoryResponseDto> {
  const hours = clampHistoryHours(options.hours);
  const bucketCount = clampInt(options.bucketCount, 1, DEFAULT_BUCKET_COUNT, DEFAULT_BUCKET_COUNT);
  const nowMs = options.nowMs ?? Date.now();
  const windowMs = hours * HOUR_MS;
  const windowStartMs = nowMs - windowMs;
  const normalizedServiceId = options.serviceId?.trim() || null;

  const snapshotsStmt = normalizedServiceId
    ? db
        .prepare(
          `SELECT service_id, provider, status, latency_ms, recorded_at
           FROM status_snapshots
           WHERE service_id = ? AND recorded_at >= ? AND recorded_at <= ?
           ORDER BY recorded_at ASC, id ASC`,
        )
        .bind(normalizedServiceId, windowStartMs, nowMs)
    : db
        .prepare(
          `SELECT service_id, provider, status, latency_ms, recorded_at
           FROM status_snapshots
           WHERE recorded_at >= ? AND recorded_at <= ?
           ORDER BY recorded_at ASC, id ASC`,
        )
        .bind(windowStartMs, nowMs);

  const transitionsStmt = normalizedServiceId
    ? db
        .prepare(
          `SELECT id, service_id, service_name, provider, previous_status, next_status, latency_ms, summary, transitioned_at
           FROM status_transitions
           WHERE service_id = ? AND transitioned_at >= ? AND transitioned_at <= ?
           ORDER BY transitioned_at DESC, id DESC
           LIMIT ?`,
        )
        .bind(normalizedServiceId, windowStartMs, nowMs, MAX_TRANSITIONS)
    : db
        .prepare(
          `SELECT id, service_id, service_name, provider, previous_status, next_status, latency_ms, summary, transitioned_at
           FROM status_transitions
           WHERE transitioned_at >= ? AND transitioned_at <= ?
           ORDER BY transitioned_at DESC, id DESC
           LIMIT ?`,
        )
        .bind(windowStartMs, nowMs, MAX_TRANSITIONS);

  const [snapshotsRes, transitionsRes] = await Promise.all([
    snapshotsStmt.all<SnapshotRow>(),
    transitionsStmt.all<TransitionRow>(),
  ]);

  const snapshots = snapshotsRes.results ?? [];
  if (snapshots.length === 0) {
    return createSimulatedHistoryResponse({
      serviceId: normalizedServiceId,
      hours,
      provider: 'simulated',
      nowMs,
    });
  }

  const bucketDurationMs = windowMs / bucketCount;
  const bucketAcc = Array.from({ length: bucketCount }, (_, index) => ({
    startMs: Math.round(windowStartMs + index * bucketDurationMs),
    endMs: Math.round(windowStartMs + (index + 1) * bucketDurationMs),
    status: 'unknown' as UptimeBucketStatus,
    latencySum: 0,
    maxLatencyMs: null as number | null,
    sampleCount: 0,
    upCount: 0,
  }));

  let upSamples = 0;

  for (const row of snapshots) {
    const rawIdx = Math.floor((row.recorded_at - windowStartMs) / bucketDurationMs);
    const idx = Math.min(bucketCount - 1, Math.max(0, rawIdx));
    const bucket = bucketAcc[idx];
    const latency = sanitizeLatency(row.latency_ms);

    bucket.status = pickWorstStatus(bucket.status, row.status);
    bucket.latencySum += latency;
    bucket.maxLatencyMs =
      bucket.maxLatencyMs === null ? latency : Math.max(bucket.maxLatencyMs, latency);
    bucket.sampleCount += 1;
    if (row.status === 'up') {
      bucket.upCount += 1;
      upSamples += 1;
    }
  }

  const buckets: HistoryBucketDto[] = bucketAcc.map((bucket) => ({
    startMs: bucket.startMs,
    endMs: bucket.endMs,
    status: bucket.status,
    avgLatencyMs:
      bucket.sampleCount > 0 ? Math.round(bucket.latencySum / bucket.sampleCount) : null,
    maxLatencyMs: bucket.maxLatencyMs,
    sampleCount: bucket.sampleCount,
    upCount: bucket.upCount,
  }));

  let rawLatencySeries: LatencyPointDto[];
  if (normalizedServiceId) {
    rawLatencySeries = snapshots.map((row) => ({
      timestamp: row.recorded_at,
      latencyMs: sanitizeLatency(row.latency_ms),
      status: row.status,
    }));
  } else {
    // Group fleet-wide snapshots by timestamp so each sparkline point reflects one poll cycle.
    const byTimestamp = new Map<
      number,
      { latencySum: number; count: number; status: ServiceStatus }
    >();
    for (const row of snapshots) {
      const latency = sanitizeLatency(row.latency_ms);
      const existing = byTimestamp.get(row.recorded_at);
      if (existing) {
        existing.latencySum += latency;
        existing.count += 1;
        existing.status = pickWorstServiceStatus(existing.status, row.status);
      } else {
        byTimestamp.set(row.recorded_at, {
          latencySum: latency,
          count: 1,
          status: row.status,
        });
      }
    }
    rawLatencySeries = Array.from(byTimestamp.entries())
      .sort(([a], [b]) => a - b)
      .map(([timestamp, agg]) => ({
        timestamp,
        latencyMs: Math.round(agg.latencySum / agg.count),
        status: agg.status,
      }));
  }

  const latencySeries = downsampleLatencySeries(rawLatencySeries, MAX_LATENCY_SERIES_POINTS);

  const transitions: StatusTransitionDto[] = (transitionsRes.results ?? []).map((row) => ({
    id: row.id,
    serviceId: row.service_id,
    serviceName: row.service_name,
    provider: row.provider,
    previousStatus: row.previous_status,
    nextStatus: row.next_status,
    latencyMs: sanitizeLatency(row.latency_ms),
    summary: row.summary,
    transitionedAt: row.transitioned_at,
  }));

  const totalSamples = snapshots.length;
  const uptimePercent = Math.round((upSamples / totalSamples) * 1000) / 10;
  const latestProvider = snapshots[snapshots.length - 1]?.provider || 'd1';

  return {
    mode: 'live',
    provider: latestProvider,
    serviceId: normalizedServiceId,
    hours,
    generatedAt: nowMs,
    uptimePercent,
    totalSamples,
    buckets,
    latencySeries,
    transitions,
  };
}
