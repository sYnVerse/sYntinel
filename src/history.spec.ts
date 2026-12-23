import { describe, expect, it } from 'vitest';
import type { OutageDto } from './app/outage.models';
import {
  MAX_LATENCY_SERIES_POINTS,
  MAX_TRANSITIONS,
  RETENTION_MS,
  downsampleLatencySeries,
  queryServiceHistory,
  recordOutageSnapshots,
  type D1Database,
  type D1PreparedStatement,
  type D1Result,
} from './history';

interface SnapshotRecord {
  id: number;
  service_id: string;
  service_name: string;
  provider: string;
  status: 'up' | 'degraded' | 'down';
  latency_ms: number;
  recorded_at: number;
}

interface TransitionRecord {
  id: number;
  service_id: string;
  service_name: string;
  provider: string;
  previous_status: 'up' | 'degraded' | 'down' | null;
  next_status: 'up' | 'degraded' | 'down';
  latency_ms: number;
  summary: string;
  transitioned_at: number;
}

interface LatestStatusRecord {
  service_id: string;
  status: 'up' | 'degraded' | 'down';
  recorded_at: number;
}

function createInMemoryD1(): {
  db: D1Database;
  snapshots: SnapshotRecord[];
  latestStatuses: Map<string, LatestStatusRecord>;
  transitions: TransitionRecord[];
  queries: string[];
} {
  let snapshots: SnapshotRecord[] = [];
  const latestStatuses = new Map<string, LatestStatusRecord>();
  let transitions: TransitionRecord[] = [];
  const queries: string[] = [];
  let nextSnapshotId = 1;
  let nextTransitionId = 1;

  const execute = (query: string, params: unknown[]): D1Result<any> => {
    const normalized = query.replace(/\s+/g, ' ').trim();
    queries.push(normalized);

    if (normalized === 'SELECT service_id, status FROM service_latest_status') {
      const results = Array.from(latestStatuses.values()).map((r) => ({
        service_id: r.service_id,
        status: r.status,
      }));
      return { success: true, results };
    }

    if (
      normalized.startsWith(
        'INSERT INTO service_latest_status (service_id, status, recorded_at) VALUES (?, ?, ?) ON CONFLICT(service_id) DO UPDATE',
      )
    ) {
      const [service_id, status, recorded_at] = params as [
        string,
        'up' | 'degraded' | 'down',
        number,
      ];
      latestStatuses.set(service_id, { service_id, status, recorded_at });
      return { success: true, results: [] };
    }

    if (normalized.startsWith('INSERT INTO status_snapshots')) {
      const [service_id, service_name, provider, status, latency_ms, recorded_at] = params as [
        string,
        string,
        string,
        'up' | 'degraded' | 'down',
        number,
        number,
      ];
      snapshots.push({
        id: nextSnapshotId++,
        service_id,
        service_name,
        provider,
        status,
        latency_ms,
        recorded_at,
      });
      return { success: true, results: [] };
    }

    if (normalized.startsWith('INSERT INTO status_transitions')) {
      const [
        service_id,
        service_name,
        provider,
        previous_status,
        next_status,
        latency_ms,
        summary,
        transitioned_at,
      ] = params as [
        string,
        string,
        string,
        'up' | 'degraded' | 'down' | null,
        'up' | 'degraded' | 'down',
        number,
        string,
        number,
      ];
      transitions.push({
        id: nextTransitionId++,
        service_id,
        service_name,
        provider,
        previous_status,
        next_status,
        latency_ms,
        summary,
        transitioned_at,
      });
      return { success: true, results: [] };
    }

    if (normalized.startsWith('DELETE FROM status_snapshots WHERE recorded_at < ?')) {
      const [cutoff] = params as [number];
      snapshots = snapshots.filter((row) => row.recorded_at >= cutoff);
      return { success: true, results: [] };
    }

    if (normalized.startsWith('DELETE FROM status_transitions WHERE transitioned_at < ?')) {
      const [cutoff] = params as [number];
      transitions = transitions.filter((row) => row.transitioned_at >= cutoff);
      return { success: true, results: [] };
    }

    if (normalized.includes('FROM status_snapshots WHERE service_id = ?')) {
      const [serviceId, startMs, endMs] = params as [string, number, number];
      const results = snapshots
        .filter(
          (row) =>
            row.service_id === serviceId &&
            row.recorded_at >= startMs &&
            row.recorded_at <= endMs,
        )
        .sort((a, b) => a.recorded_at - b.recorded_at || a.id - b.id);
      return { success: true, results };
    }

    if (normalized.includes('FROM status_snapshots WHERE recorded_at >= ?')) {
      const [startMs, endMs] = params as [number, number];
      const results = snapshots
        .filter((row) => row.recorded_at >= startMs && row.recorded_at <= endMs)
        .sort((a, b) => a.recorded_at - b.recorded_at || a.id - b.id);
      return { success: true, results };
    }

    if (normalized.includes('FROM status_transitions WHERE service_id = ?')) {
      const [serviceId, startMs, endMs, limit] = params as [string, number, number, number];
      const results = transitions
        .filter(
          (row) =>
            row.service_id === serviceId &&
            row.transitioned_at >= startMs &&
            row.transitioned_at <= endMs,
        )
        .sort((a, b) => b.transitioned_at - a.transitioned_at || b.id - a.id)
        .slice(0, limit);
      return { success: true, results };
    }

    if (normalized.includes('FROM status_transitions WHERE transitioned_at >= ?')) {
      const [startMs, endMs, limit] = params as [number, number, number];
      const results = transitions
        .filter((row) => row.transitioned_at >= startMs && row.transitioned_at <= endMs)
        .sort((a, b) => b.transitioned_at - a.transitioned_at || b.id - a.id)
        .slice(0, limit);
      return { success: true, results };
    }

    throw new Error(`Unexpected query in mock D1: ${normalized}`);
  };

  const makeStmt = (query: string, params: unknown[] = []): D1PreparedStatement => ({
    bind: (...values: unknown[]) => makeStmt(query, values),
    all: async <T = Record<string, unknown>>() => execute(query, params) as D1Result<T>,
    first: async <T = Record<string, unknown>>() =>
      ((execute(query, params).results[0] ?? null) as T | null),
    run: async () => execute(query, params),
  });

  const db: D1Database = {
    prepare: (query: string) => makeStmt(query),
    batch: async <T = Record<string, unknown>>(statements: D1PreparedStatement[]) => {
      const results: D1Result<T>[] = [];
      for (const stmt of statements) {
        results.push((await stmt.run()) as D1Result<T>);
      }
      return results;
    },
  };

  return {
    db,
    get snapshots() {
      return snapshots;
    },
    latestStatuses,
    get transitions() {
      return transitions;
    },
    queries,
  };
}

function makeOutage(overrides: Partial<OutageDto> = {}): OutageDto {
  return {
    id: 'github',
    title: 'GitHub',
    description: 'System operational.',
    link: 'https://www.githubstatus.com',
    thumbnail: 'https://cdn.simpleicons.org/github/10B981',
    latencyMs: 85,
    latitude: 37.77,
    longitude: -122.41,
    platform: 'public-feeds',
    status: 'up',
    service: 'github',
    timestamp: 1_700_000_000_000,
    ...overrides,
  };
}

describe('history persistence and aggregation (src/history.ts)', () => {
  const baseNow = Date.UTC(2026, 11, 19, 12, 0, 0);

  it('inserts snapshots, sanitizes latency, detects state transitions without duplicates, and truncates summaries', async () => {
    const store = createInMemoryD1();
    const longDesc = 'Elevated error rate on API gateway '.repeat(12);

    // First poll: github is up (no transition), aws is down (emits INIT -> down transition)
    const first = await recordOutageSnapshots(
      store.db,
      [
        makeOutage({ id: 'github', title: 'GitHub', status: 'up', latencyMs: 82.6 }),
        makeOutage({
          id: 'aws',
          title: 'AWS us-east-1',
          status: 'down',
          latencyMs: -50,
          description: longDesc,
        }),
      ],
      'public-feeds',
      baseNow,
    );

    expect(first).toEqual({ snapshotsInserted: 2, transitionsInserted: 1 });
    expect(store.snapshots[0].latency_ms).toBe(83);
    expect(store.snapshots[1].latency_ms).toBe(0);
    expect(store.transitions[0].previous_status).toBeNull();
    expect(store.transitions[0].next_status).toBe('down');
    expect(store.transitions[0].summary.length).toBeLessThanOrEqual(240);

    // Second poll: statuses unchanged -> no new transitions
    const second = await recordOutageSnapshots(
      store.db,
      [
        makeOutage({ id: 'github', title: 'GitHub', status: 'up', latencyMs: 90 }),
        makeOutage({ id: 'aws', title: 'AWS us-east-1', status: 'down', latencyMs: 4200 }),
      ],
      'public-feeds',
      baseNow + 5 * 60_000,
    );

    expect(second).toEqual({ snapshotsInserted: 2, transitionsInserted: 0 });
    expect(store.transitions.length).toBe(1);

    // Third poll: github degrades, aws recovers to up -> 2 transitions
    const third = await recordOutageSnapshots(
      store.db,
      [
        makeOutage({
          id: 'github',
          title: 'GitHub',
          status: 'degraded',
          latencyMs: 950,
          description: 'Actions delayed.',
        }),
        makeOutage({
          id: 'aws',
          title: 'AWS us-east-1',
          status: 'up',
          latencyMs: 70,
          description: 'Recovered.',
        }),
      ],
      'public-feeds',
      baseNow + 10 * 60_000,
    );

    expect(third).toEqual({ snapshotsInserted: 2, transitionsInserted: 2 });
    expect(store.transitions.length).toBe(3);
    expect(store.transitions[1].previous_status).toBe('up');
    expect(store.transitions[1].next_status).toBe('degraded');
    expect(store.transitions[2].previous_status).toBe('down');
    expect(store.transitions[2].next_status).toBe('up');
  });

  it('prunes snapshots and transitions older than 7 days', async () => {
    const store = createInMemoryD1();
    const expiredTime = baseNow - RETENTION_MS - 1_000;

    await recordOutageSnapshots(
      store.db,
      [makeOutage({ id: 'old-svc', status: 'down', description: 'Old outage' })],
      'public-feeds',
      expiredTime,
    );
    expect(store.snapshots.length).toBe(1);
    expect(store.transitions.length).toBe(1);

    await recordOutageSnapshots(
      store.db,
      [makeOutage({ id: 'new-svc', status: 'degraded', description: 'Recent degradation' })],
      'public-feeds',
      baseNow,
    );

    expect(store.snapshots.length).toBe(1);
    expect(store.snapshots[0].service_id).toBe('new-svc');
    expect(store.transitions.length).toBe(1);
    expect(store.transitions[0].service_id).toBe('new-svc');
    // service_latest_status is never pruned by retention deletes
    expect(store.latestStatuses.get('old-svc')).toEqual({
      service_id: 'old-svc',
      status: 'down',
      recorded_at: expiredTime,
    });
    expect(store.latestStatuses.get('new-svc')).toEqual({
      service_id: 'new-svc',
      status: 'degraded',
      recorded_at: baseNow,
    });
  });

  it('reads previous status from service_latest_status (not status_snapshots) and upserts it on subsequent runs', async () => {
    const store = createInMemoryD1();
    // Seed conflicting state: status_snapshots says 'up', service_latest_status says 'down'
    store.snapshots.push({
      id: 1,
      service_id: 'github',
      service_name: 'GitHub',
      provider: 'public-feeds',
      status: 'up',
      latency_ms: 80,
      recorded_at: baseNow - 60_000,
    });
    store.latestStatuses.set('github', {
      service_id: 'github',
      status: 'down',
      recorded_at: baseNow - 60_000,
    });

    const first = await recordOutageSnapshots(
      store.db,
      [makeOutage({ id: 'github', title: 'GitHub', status: 'down', latencyMs: 1200 })],
      'public-feeds',
      baseNow,
    );

    // No transition and no service_latest_status write because status is unchanged ('down' -> 'down')
    expect(first).toEqual({ snapshotsInserted: 1, transitionsInserted: 0 });
    expect(store.queries.some((q) => q.startsWith('SELECT') && q.includes('status_snapshots'))).toBe(
      false,
    );
    expect(store.queries).toContain('SELECT service_id, status FROM service_latest_status');
    expect(store.queries.some((q) => q.startsWith('INSERT INTO service_latest_status'))).toBe(
      false,
    );
    expect(store.latestStatuses.get('github')).toEqual({
      service_id: 'github',
      status: 'down',
      recorded_at: baseNow - 60_000,
    });

    // Next run: brand-new service with status 'up' is upserted into service_latest_status (no transition)
    const queriesBeforeBrandNew = store.queries.length;
    const brandNew = await recordOutageSnapshots(
      store.db,
      [makeOutage({ id: 'cloudflare', title: 'Cloudflare', status: 'up', latencyMs: 45 })],
      'public-feeds',
      baseNow + 2 * 60_000,
    );
    expect(brandNew).toEqual({ snapshotsInserted: 1, transitionsInserted: 0 });
    expect(
      store.queries
        .slice(queriesBeforeBrandNew)
        .filter((q) => q.startsWith('INSERT INTO service_latest_status')).length,
    ).toBe(1);
    expect(store.latestStatuses.get('cloudflare')).toEqual({
      service_id: 'cloudflare',
      status: 'up',
      recorded_at: baseNow + 2 * 60_000,
    });

    // Next run transitions down -> degraded -> up within a single batch (duplicate service ID)
    const queriesBeforeSecond = store.queries.length;
    const second = await recordOutageSnapshots(
      store.db,
      [
        makeOutage({ id: 'github', title: 'GitHub', status: 'degraded', latencyMs: 600 }),
        makeOutage({ id: 'github', title: 'GitHub', status: 'up', latencyMs: 95 }),
      ],
      'public-feeds',
      baseNow + 5 * 60_000,
    );

    expect(second).toEqual({ snapshotsInserted: 2, transitionsInserted: 2 });
    expect(
      store.queries
        .slice(queriesBeforeSecond)
        .filter((q) => q.startsWith('INSERT INTO service_latest_status')).length,
    ).toBe(2);
    expect(store.transitions[0].previous_status).toBe('down');
    expect(store.transitions[0].next_status).toBe('degraded');
    expect(store.transitions[1].previous_status).toBe('degraded');
    expect(store.transitions[1].next_status).toBe('up');
    expect(store.latestStatuses.get('github')).toEqual({
      service_id: 'github',
      status: 'up',
      recorded_at: baseNow + 5 * 60_000,
    });

    // Following run with unchanged 'up' -> 'up' emits no transition and skips service_latest_status write
    const queriesBeforeThird = store.queries.length;
    const third = await recordOutageSnapshots(
      store.db,
      [makeOutage({ id: 'github', title: 'GitHub', status: 'up', latencyMs: 90 })],
      'public-feeds',
      baseNow + 10 * 60_000,
    );
    expect(third).toEqual({ snapshotsInserted: 1, transitionsInserted: 0 });
    expect(
      store.queries
        .slice(queriesBeforeThird)
        .some((q) => q.startsWith('INSERT INTO service_latest_status')),
    ).toBe(false);
    expect(store.latestStatuses.get('github')).toEqual({
      service_id: 'github',
      status: 'up',
      recorded_at: baseNow + 5 * 60_000,
    });
  });

  it('returns simulated fallback when no snapshots exist in the queried window', async () => {
    const store = createInMemoryD1();
    const res = await queryServiceHistory(store.db, {
      serviceId: 'github',
      hours: 24,
      nowMs: baseNow,
    });

    expect(res.mode).toBe('simulated');
    expect(res.serviceId).toBe('github');
    expect(res.totalSamples).toBe(0);
    expect(res.uptimePercent).toBeNull();
    expect(res.buckets).toEqual([]);
    expect(res.latencySeries).toEqual([]);
    expect(res.transitions).toEqual([]);
  });

  it('aggregates 30 chronological buckets with worst-status rollup, accurate uptimePercent, and service filtering', async () => {
    const store = createInMemoryD1();
    const hourMs = 60 * 60 * 1000;

    // Seed snapshots across the trailing 24h window for two services
    await recordOutageSnapshots(
      store.db,
      [
        makeOutage({ id: 'svc-a', status: 'up', latencyMs: 100 }),
        makeOutage({ id: 'svc-b', status: 'up', latencyMs: 50 }),
      ],
      'public-feeds',
      baseNow - 20 * hourMs,
    );
    await recordOutageSnapshots(
      store.db,
      [
        makeOutage({ id: 'svc-a', status: 'degraded', latencyMs: 600 }),
        makeOutage({ id: 'svc-b', status: 'up', latencyMs: 60 }),
      ],
      'public-feeds',
      baseNow - 10 * hourMs,
    );
    // Same bucket as the degraded sample (within 48m window) -> worst status down wins
    await recordOutageSnapshots(
      store.db,
      [
        makeOutage({ id: 'svc-a', status: 'down', latencyMs: 3000 }),
        makeOutage({ id: 'svc-b', status: 'up', latencyMs: 55 }),
      ],
      'public-feeds',
      baseNow - 10 * hourMs + 5 * 60_000,
    );
    await recordOutageSnapshots(
      store.db,
      [
        makeOutage({ id: 'svc-a', status: 'up', latencyMs: 120 }),
        makeOutage({ id: 'svc-b', status: 'up', latencyMs: 52 }),
      ],
      'public-feeds',
      baseNow - 10 * 60_000,
    );

    const historyA = await queryServiceHistory(store.db, {
      serviceId: 'svc-a',
      hours: 24,
      nowMs: baseNow,
    });

    expect(historyA.mode).toBe('live');
    expect(historyA.provider).toBe('public-feeds');
    expect(historyA.serviceId).toBe('svc-a');
    expect(historyA.totalSamples).toBe(4);
    expect(historyA.uptimePercent).toBe(50);
    expect(historyA.buckets.length).toBe(30);

    // Most buckets have no samples and are marked unknown
    expect(historyA.buckets.filter((b) => b.status === 'unknown').length).toBe(27);

    // Bucket with both degraded (600ms) and down (3000ms) rolls up to down with avg 1800ms / max 3000ms
    const worstBucket = historyA.buckets.find((b) => b.sampleCount === 2)!;
    expect(worstBucket.status).toBe('down');
    expect(worstBucket.avgLatencyMs).toBe(1800);
    expect(worstBucket.maxLatencyMs).toBe(3000);
    expect(worstBucket.upCount).toBe(0);

    // Transitions are scoped to svc-a and ordered newest first
    expect(historyA.transitions.length).toBe(3);
    expect(historyA.transitions.every((t) => t.serviceId === 'svc-a')).toBe(true);
    expect(historyA.transitions[0].nextStatus).toBe('up');
    expect(historyA.transitions[1].nextStatus).toBe('down');
    expect(historyA.transitions[2].nextStatus).toBe('degraded');

    // Fleet-wide query combines both services and groups latencySeries by timestamp
    const fleet = await queryServiceHistory(store.db, {
      hours: 999, // clamped to 168
      nowMs: baseNow,
    });
    expect(fleet.hours).toBe(168);
    expect(fleet.serviceId).toBeNull();
    expect(fleet.totalSamples).toBe(8);
    expect(fleet.uptimePercent).toBe(75);
    expect(fleet.latencySeries.length).toBe(4);
  });

  it('downsamples latencySeries to at most 48 chronological points and caps transitions at 25', async () => {
    const rawPoints = Array.from({ length: 120 }, (_, i) => ({
      timestamp: baseNow - (120 - i) * 60_000,
      latencyMs: 50 + i * 2,
      status: (i === 50 ? 'down' : i === 90 ? 'degraded' : 'up') as 'up' | 'degraded' | 'down',
    }));

    const sampled = downsampleLatencySeries(rawPoints, MAX_LATENCY_SERIES_POINTS);
    expect(sampled.length).toBe(MAX_LATENCY_SERIES_POINTS);
    for (let i = 1; i < sampled.length; i++) {
      expect(sampled[i].timestamp).toBeGreaterThanOrEqual(sampled[i - 1].timestamp);
    }
    expect(sampled.some((p) => p.status === 'down')).toBe(true);
    expect(sampled.some((p) => p.status === 'degraded')).toBe(true);

    // Confirm transition limit of 25 on queryServiceHistory
    const store = createInMemoryD1();
    for (let i = 0; i < 30; i++) {
      await recordOutageSnapshots(
        store.db,
        [makeOutage({ id: 'flapper', status: i % 2 === 0 ? 'down' : 'up', latencyMs: 100 + i })],
        'public-feeds',
        baseNow - (30 - i) * 60_000,
      );
    }
    const history = await queryServiceHistory(store.db, {
      serviceId: 'flapper',
      hours: 24,
      nowMs: baseNow,
    });
    expect(history.transitions.length).toBe(MAX_TRANSITIONS);
  });
});
