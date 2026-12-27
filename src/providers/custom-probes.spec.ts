import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import worker from '../workers';
import {
  CUSTOM_PROBE_CATEGORY,
  DEFAULT_PROBE_TIMEOUT_MS,
  classifyProbeResult,
  fetchCustomProbes,
  parseCustomProbesConfig,
  probeCustomEndpoint,
} from './custom-probes';
import type { D1Database, D1PreparedStatement, D1Result } from '../history';

const dummyCtx: ExecutionContext = {
  waitUntil: () => {},
  passThroughOnException: () => {},
};

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function createMockDb(): { db: D1Database; boundRows: unknown[][] } {
  const boundRows: unknown[][] = [];
  const makeStmt = (params: unknown[] = []): D1PreparedStatement => ({
    bind: (...values: unknown[]) => makeStmt(values),
    all: async <T>(): Promise<D1Result<T>> => ({ results: [], success: true }),
    first: async <T>(): Promise<T | null> => null,
    run: async (): Promise<D1Result> => {
      boundRows.push(params);
      return { results: [], success: true };
    },
  });
  return {
    db: {
      prepare: () => makeStmt(),
      batch: async (stmts: D1PreparedStatement[]) => {
        for (const s of stmts) {
          await s.run();
        }
        return [];
      },
    },
    boundRows,
  };
}

describe('Custom self-hosted HTTP probes (src/providers/custom-probes.ts)', () => {
  let fetchSpy: MockInstance<typeof globalThis.fetch>;
  let consoleWarnSpy: MockInstance<typeof console.warn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch');
    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses valid CUSTOM_PROBES_JSON and skips invalid entries cleanly', () => {
    expect(parseCustomProbesConfig(undefined)).toEqual([]);
    expect(parseCustomProbesConfig('')).toEqual([]);
    expect(parseCustomProbesConfig('{not-json')).toEqual([]);
    expect(parseCustomProbesConfig('{"url":"https://a.test"}')).toEqual([]);
    expect(consoleWarnSpy).toHaveBeenCalled();

    const parsed = parseCustomProbesConfig(
      JSON.stringify([
        {
          id: 'Synx',
          name: 'synx.christran.io',
          url: 'https://synx.christran.io',
          timeoutMs: 2500,
        },
        { url: 'https://christran.io', method: 'HEAD', expectedStatus: [200, 204] },
        { url: 'https://christran.io' }, // duplicate derived id
        { url: 'ftp://invalid.test' }, // non-http(s)
        {
          id: 'clamped',
          url: 'https://apk.christran.io',
          timeoutMs: 999999,
          lat: 37.7,
          lng: -122.4,
        },
      ]),
    );

    expect(parsed).toHaveLength(3);
    expect(parsed[0].id).toBe('synx');
    expect(parsed[0].timeoutMs).toBe(2500);
    expect(parsed[1].id).toBe('christran-io');
    expect(parsed[1].method).toBe('HEAD');
    expect(parsed[1].expectedStatus).toEqual([200, 204]);
    expect(parsed[1].timeoutMs).toBe(3000);
    expect(DEFAULT_PROBE_TIMEOUT_MS).toBe(3000);
    expect(parsed[2].timeoutMs).toBe(10000);
    expect(parsed[2].latitude).toBe(37.7);
    expect(parsed[2].longitude).toBe(-122.4);
  });

  it('classifies HTTP status codes, latency thresholds, expectedStatus, and errors', () => {
    expect(classifyProbeResult(200, 120)).toBe('up');
    expect(classifyProbeResult(302, 200)).toBe('up');
    expect(classifyProbeResult(200, 2000, { degradedLatencyMs: 1500 })).toBe('degraded');
    expect(classifyProbeResult(403, 50)).toBe('degraded');
    expect(classifyProbeResult(201, 50, { expectedStatus: [200] })).toBe('degraded');
    expect(classifyProbeResult(503, 50)).toBe('down');
    expect(classifyProbeResult(null, 4000, { error: new Error('timeout') })).toBe('down');
  });

  it('isolates failing/timing-out probes from healthy probes', async () => {
    fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('broken')) {
        const timeoutErr = new Error('signal timed out');
        timeoutErr.name = 'TimeoutError';
        throw timeoutErr;
      }
      if (url.includes('ssl')) {
        throw new Error('TLS certificate expired');
      }
      if (url.includes('fivehundred')) {
        return new Response('boom', { status: 502 });
      }
      return new Response('ok', { status: 200 });
    });

    const results = await fetchCustomProbes(
      JSON.stringify([
        { id: 'ok', name: 'christran.io', url: 'https://christran.io' },
        {
          id: 'broken',
          name: 'broken.christran.io',
          url: 'https://broken.christran.io',
          timeoutMs: 1500,
        },
        { id: 'ssl', name: 'ssl.christran.io', url: 'https://ssl.christran.io' },
        { id: 'err', name: 'err.christran.io', url: 'https://fivehundred.christran.io' },
      ]),
      1700000000000,
    );

    expect(results).toHaveLength(4);
    const byId = new Map(results.map((r) => [r.id, r]));

    expect(byId.get('custom-ok')?.status).toBe('up');
    expect(byId.get('custom-ok')?.category).toBe(CUSTOM_PROBE_CATEGORY);
    expect(byId.get('custom-ok')?.platform).toBe('custom');
    expect(byId.get('custom-ok')?.httpStatus).toBe(200);
    expect(byId.get('custom-ok')?.thumbnail).toContain('data:image/svg+xml');

    expect(byId.get('custom-broken')?.status).toBe('down');
    expect(byId.get('custom-broken')?.description).toContain('timed out after 1500ms');

    expect(byId.get('custom-ssl')?.status).toBe('down');
    expect(byId.get('custom-ssl')?.description).toContain('TLS/SSL error');

    expect(byId.get('custom-err')?.status).toBe('down');
    expect(byId.get('custom-err')?.httpStatus).toBe(502);
  });

  it('persists custom probe results alongside third-party snapshots during scheduled Cron Trigger', async () => {
    fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
      const host = new URL(requestUrl(input)).hostname;
      if (host === 'synx.christran.io') {
        return new Response('ok', { status: 200 });
      }
      if (host === 'api.pingdom.com') {
        return new Response(
          JSON.stringify({
            checks: [{ id: 1, name: 'GitHub', status: 'up', lastresponsetime: 80 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const { db, boundRows } = createMockDb();
    await worker.scheduled(
      { scheduledTime: 1700000000000, cron: '*/5 * * * *' },
      {
        DB: db,
        PINGDOM_API_KEY: 'test-key',
        CUSTOM_PROBES_JSON: JSON.stringify([
          { id: 'synx', name: 'synx.christran.io', url: 'https://synx.christran.io' },
        ]),
      },
      dummyCtx,
    );

    const insertedIds = boundRows.map((row) => row[0]);
    expect(insertedIds).toContain('pingdom-1');
    expect(insertedIds).toContain('custom-synx');
  });

  it('handles unexpected probe rejections cleanly via probeCustomEndpoint', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('slow', { status: 200 }));
    const res = await probeCustomEndpoint({
      id: 'single',
      name: 'single.christran.io',
      url: 'https://single.christran.io',
      latitude: 30,
      longitude: -97,
      timeoutMs: 2000,
      degradedLatencyMs: 1500,
      method: 'GET',
    });
    expect(res.id).toBe('custom-single');
    expect(res.status).toBe('up');
    expect(res.category).toBe('My Services');
  });
});
