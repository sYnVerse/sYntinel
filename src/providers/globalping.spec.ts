import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import worker from '../workers';
import {
  getGlobalpingTargets,
  mapProbeLocationToRegion,
  parseGlobalpingMeasurement,
  persistRegionalProbeMetrics,
  pickGlobalpingBatch,
  queryRegionalProbeMetrics,
  runGlobalpingMeasurement,
  runScheduledGlobalpingBatch,
  shouldRunGlobalpingCycle,
} from './globalping';
import type { D1Database, D1PreparedStatement, D1Result } from '../history';
import type { RegionalProbeMetricDto } from '../app/history.models';

const dummyCtx: ExecutionContext = {
  waitUntil: () => {},
  passThroughOnException: () => {},
};

const T0 = Date.UTC(2026, 11, 24, 12, 0, 0); // divisible by 10m
const T5 = T0 + 5 * 60_000; // not divisible by 10m

function createMockRegionalDb(options?: { throwOnQuery?: Error }) {
  const store = new Map<string, RegionalProbeMetricDto>();

  const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatement => ({
    bind: (...values: unknown[]) => makeStmt(sql, values),
    all: async <T>(): Promise<D1Result<T>> => {
      if (options?.throwOnQuery) throw options.throwOnQuery;
      if (sql.includes('FROM regional_probe_metrics')) {
        const svcFilter = sql.includes('WHERE service_id = ?') ? String(params[0]) : null;
        const rows = Array.from(store.values())
          .filter((r) => (!svcFilter ? true : r.serviceId === svcFilter))
          .map((r) => ({
            service_id: r.serviceId,
            region: r.region,
            target: r.target,
            protocol: r.protocol,
            rtt_ms: r.rttMs,
            packet_loss: r.packetLoss,
            status: r.status,
            measured_at: r.measuredAt,
          }));
        return { results: rows as unknown as T[], success: true };
      }
      return { results: [], success: true };
    },
    first: async <T>(): Promise<T | null> => null,
    run: async (): Promise<D1Result> => {
      if (sql.includes('INSERT INTO regional_probe_metrics')) {
        const [serviceId, region, target, protocol, rttMs, packetLoss, status, measuredAt] = params;
        store.set(`${String(serviceId)}:${String(region)}`, {
          serviceId: String(serviceId),
          region: region as 'NA' | 'EU' | 'APAC',
          target: String(target),
          protocol: protocol as 'ping' | 'http',
          rttMs: rttMs === null ? null : Number(rttMs),
          packetLoss: packetLoss === null ? null : Number(packetLoss),
          status: status as 'ok' | 'degraded' | 'failed',
          measuredAt: Number(measuredAt),
        });
      }
      return { results: [], success: true };
    },
  });

  const db: D1Database = {
    prepare: (sql: string) => makeStmt(sql),
    batch: async (stmts) => {
      for (const s of stmts) {
        await s.run();
      }
      return [];
    },
  };

  return { db, store };
}

describe('Globalping multi-region latency probes (src/providers/globalping.ts)', () => {
  let fetchSpy: MockInstance<typeof globalThis.fetch>;
  let consoleWarnSpy: MockInstance<typeof console.warn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch');
    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defines real-service probe targets and rotates batches on a staggered schedule', () => {
    const targets = getGlobalpingTargets();
    expect(targets.some((t) => t.target === 'api.github.com')).toBe(true);
    expect(targets.some((t) => t.target === '1.1.1.1')).toBe(true);
    expect(targets.some((t) => t.target === 'api.stripe.com')).toBe(true);

    expect(shouldRunGlobalpingCycle(T0, 10)).toBe(true);
    expect(shouldRunGlobalpingCycle(T5, 10)).toBe(false);

    const b1 = pickGlobalpingBatch(targets, T0, { intervalMinutes: 10, batchSize: 2 });
    const b2 = pickGlobalpingBatch(targets, T0 + 10 * 60_000, {
      intervalMinutes: 10,
      batchSize: 2,
    });
    expect(b1).toHaveLength(2);
    expect(b2).toHaveLength(2);
    expect(b1[0].serviceId).not.toBe(b2[0].serviceId);
  });

  it('maps probe locations and parses ping and http measurement payloads', () => {
    expect(mapProbeLocationToRegion({ region: 'Northern America' })).toBe('NA');
    expect(mapProbeLocationToRegion({ region: 'Western Europe' })).toBe('EU');
    expect(mapProbeLocationToRegion({ region: 'Eastern Asia' })).toBe('APAC');
    expect(mapProbeLocationToRegion({ continent: 'OC' })).toBe('APAC');
    expect(mapProbeLocationToRegion({ continent: 'AF' })).toBeNull();

    const pingMetrics = parseGlobalpingMeasurement(
      { serviceId: 'statuspage-cloudflare', target: '1.1.1.1', protocol: 'ping' },
      {
        status: 'finished',
        results: [
          {
            probe: { region: 'Northern America' },
            result: { status: 'finished', stats: { avg: 14.6, loss: 0 } },
          },
          {
            probe: { region: 'Western Europe' },
            result: { status: 'finished', stats: { avg: 420, loss: 25 } },
          },
          {
            probe: { region: 'Eastern Asia' },
            result: { status: 'failed', stats: { avg: null, loss: 100 } },
          },
        ],
      },
      T0,
    );

    expect(pingMetrics).toEqual([
      {
        serviceId: 'statuspage-cloudflare',
        region: 'NA',
        target: '1.1.1.1',
        protocol: 'ping',
        rttMs: 15,
        packetLoss: 0,
        status: 'ok',
        measuredAt: T0,
      },
      {
        serviceId: 'statuspage-cloudflare',
        region: 'EU',
        target: '1.1.1.1',
        protocol: 'ping',
        rttMs: 420,
        packetLoss: 25,
        status: 'degraded',
        measuredAt: T0,
      },
      {
        serviceId: 'statuspage-cloudflare',
        region: 'APAC',
        target: '1.1.1.1',
        protocol: 'ping',
        rttMs: null,
        packetLoss: 100,
        status: 'failed',
        measuredAt: T0,
      },
    ]);

    const httpMetrics = parseGlobalpingMeasurement(
      { serviceId: 'statuspage-github', target: 'api.github.com', protocol: 'http' },
      {
        status: 'finished',
        results: [
          {
            probe: { continent: 'NA' },
            result: { status: 'finished', statusCode: 200, timings: { firstByte: 95.2 } },
          },
          {
            probe: { continent: 'EU' },
            result: { status: 'finished', statusCode: 503, timings: { total: 600 } },
          },
        ],
      },
      T0,
    );

    expect(httpMetrics[0]).toMatchObject({ region: 'NA', rttMs: 95, status: 'ok' });
    expect(httpMetrics[1]).toMatchObject({ region: 'EU', rttMs: 600, status: 'failed' });
  });

  it('polls in-progress measurements and sends optional Authorization token', async () => {
    fetchSpy
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'meas-1', status: 'in-progress' }), { status: 202 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'meas-1',
            status: 'finished',
            results: [
              {
                probe: { region: 'Northern America' },
                result: { status: 'finished', stats: { avg: 18, loss: 0 } },
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const metrics = await runGlobalpingMeasurement(
      { serviceId: 'statuspage-cloudflare', target: '1.1.1.1', protocol: 'ping' },
      { apiToken: 'gp-secret', nowMs: T0, pollDelayMs: 0 },
    );

    expect(metrics).toHaveLength(1);
    expect(metrics[0].rttMs).toBe(18);
    const firstCallInit = fetchSpy.mock.calls[0][1] as RequestInit;
    expect((firstCallInit.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer gp-secret',
    );
  });

  it('falls back cleanly on HTTP 429 rate limits and network errors', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('Too Many Requests', { status: 429 }));
    const rateLimited = await runGlobalpingMeasurement(
      { serviceId: 'statuspage-github', target: 'api.github.com', protocol: 'http' },
      { pollDelayMs: 0 },
    );
    expect(rateLimited).toEqual([]);
    expect(consoleWarnSpy).toHaveBeenCalled();

    fetchSpy.mockRejectedValueOnce(new Error('network down'));
    const failed = await runGlobalpingMeasurement(
      { serviceId: 'statuspage-github', target: 'api.github.com', protocol: 'http' },
      { pollDelayMs: 0 },
    );
    expect(failed).toEqual([]);
  });

  it('persists and queries regional metrics in D1 and exposes /api/regional-latency', async () => {
    const { db } = createMockRegionalDb();
    await persistRegionalProbeMetrics(db, [
      {
        serviceId: 'statuspage-github',
        region: 'APAC',
        target: 'api.github.com',
        protocol: 'http',
        rttMs: 180,
        packetLoss: null,
        status: 'ok',
        measuredAt: T0,
      },
      {
        serviceId: 'statuspage-github',
        region: 'NA',
        target: 'api.github.com',
        protocol: 'http',
        rttMs: 55,
        packetLoss: null,
        status: 'ok',
        measuredAt: T0,
      },
    ]);

    const queried = await queryRegionalProbeMetrics(db, 'statuspage-github');
    expect(queried.map((m) => m.region)).toEqual(['NA', 'APAC']);

    const apiRes = await worker.fetch(
      new Request('https://syntinel.christran.io/api/regional-latency?service=statuspage-github'),
      { DB: db },
      dummyCtx,
    );
    expect(apiRes.status).toBe(200);
    const json = (await apiRes.json()) as { mode: string; metrics: RegionalProbeMetricDto[] };
    expect(json.mode).toBe('live');
    expect(json.metrics).toHaveLength(2);

    const { db: brokenDb } = createMockRegionalDb({ throwOnQuery: new Error('no such table') });
    const fallbackRes = await worker.fetch(
      new Request('https://syntinel.christran.io/api/regional-latency?service=statuspage-github'),
      { DB: brokenDb },
      dummyCtx,
    );
    expect(fallbackRes.status).toBe(200);
    expect(((await fallbackRes.json()) as { mode: string }).mode).toBe('unavailable');
  });

  it('skips off-cycle runs and persists on-cycle batches cleanly', async () => {
    const { db, store } = createMockRegionalDb();
    const skipped = await runScheduledGlobalpingBatch(db, { scheduledTimeMs: T5, pollDelayMs: 0 });
    expect(skipped).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            status: 'finished',
            results: [
              {
                probe: { region: 'Northern America' },
                result: {
                  status: 'finished',
                  stats: { avg: 22, loss: 0 },
                  timings: { firstByte: 90 },
                  statusCode: 200,
                },
              },
            ],
          }),
          { status: 200 },
        ),
    );
    const count = await runScheduledGlobalpingBatch(db, { scheduledTimeMs: T0, pollDelayMs: 0 });
    expect(count).toBe(2);
    expect(store.size).toBe(2);
  });
});
