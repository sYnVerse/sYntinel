import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import worker from './workers';
import {
  MCP_DEFAULT_PROTOCOL_VERSION,
  MCP_ENDPOINT_URL,
  MCP_MANIFEST_PATH,
  MCP_SERVER_CARD_PATH,
  MCP_SERVER_CARD_URL,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  MCP_TOOLS,
  SERVER_INFO,
  handleMcpRequest,
} from './mcp';
import type { D1Database, D1PreparedStatement, D1Result } from './history';

const dummyCtx: ExecutionContext = {
  waitUntil: () => {},
  passThroughOnException: () => {},
};

const NOW_MS = Date.UTC(2026, 11, 24, 12, 0, 0);

function makeMcpRequest(body: unknown, init?: RequestInit): Request {
  return new Request('https://syntinel.christran.io/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...init,
  });
}

function createMockMcpDb(options?: {
  latestRows?: Array<{
    service_id: string;
    status: 'up' | 'degraded' | 'down';
    recorded_at: number;
  }>;
  transitions?: Array<{
    id: number;
    service_id: string;
    service_name: string;
    provider: string;
    previous_status: 'up' | 'degraded' | 'down' | null;
    next_status: 'up' | 'degraded' | 'down';
    latency_ms: number;
    summary: string;
    transitioned_at: number;
  }>;
  snapshots?: Array<{
    service_id: string;
    provider: string;
    status: 'up' | 'degraded' | 'down';
    latency_ms: number;
    recorded_at: number;
  }>;
  throwError?: Error;
}): { db: D1Database; queries: Array<{ sql: string; params: unknown[] }> } {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const latestRows = options?.latestRows ?? [];
  const transitions = options?.transitions ?? [];
  const snapshots = options?.snapshots ?? [];

  const queryLatestRows = <T>(_sql: string, _params: unknown[]): T[] => {
    return latestRows as unknown as T[];
  };

  const queryTransitionRows = <T>(sql: string, params: unknown[]): T[] => {
    let filtered = transitions.slice();
    if (sql.includes('WHERE service_id = ?')) {
      filtered = filtered.filter((t) => t.service_id === params[0]);
    } else {
      const sinceMs = Number(params[0] ?? 0);
      filtered = filtered.filter((t) => t.transitioned_at >= sinceMs);
      if (sql.includes('AND next_status = ?')) {
        filtered = filtered.filter((t) => t.next_status === params[1]);
      }
    }
    const limit = Number(params[params.length - 1] ?? 25);
    return filtered.slice(0, limit) as unknown as T[];
  };

  const querySnapshotRows = <T>(sql: string, params: unknown[]): T[] => {
    const filtered = sql.includes('WHERE service_id = ?')
      ? snapshots.filter((s) => s.service_id === params[0])
      : snapshots.slice();
    return filtered as unknown as T[];
  };

  const resolveAllRows = <T>(sql: string, params: unknown[]): T[] => {
    if (sql.includes('FROM service_latest_status')) return queryLatestRows<T>(sql, params);
    if (sql.includes('FROM status_transitions')) return queryTransitionRows<T>(sql, params);
    if (sql.includes('FROM status_snapshots')) return querySnapshotRows<T>(sql, params);
    return [];
  };

  const resolveFirstRow = <T>(sql: string, params: unknown[]): T | null => {
    if (sql.includes('FROM service_latest_status')) {
      return (latestRows.find((r) => r.service_id === params[0]) ?? null) as unknown as T | null;
    }
    if (sql.includes('FROM status_transitions')) {
      return (transitions.find((t) => t.service_id === params[0]) ?? null) as unknown as T | null;
    }
    return null;
  };

  const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatement => ({
    bind: (...values: unknown[]) => makeStmt(sql, values),
    all: async <T>(): Promise<D1Result<T>> => {
      queries.push({ sql, params });
      if (options?.throwError) throw options.throwError;
      return { results: resolveAllRows<T>(sql, params), success: true };
    },
    first: async <T>(): Promise<T | null> => {
      queries.push({ sql, params });
      if (options?.throwError) throw options.throwError;
      return resolveFirstRow<T>(sql, params);
    },
    run: async (): Promise<D1Result> => ({ results: [], success: true }),
  });

  return {
    db: {
      prepare: (sql: string) => makeStmt(sql),
      batch: async () => [],
    },
    queries,
  };
}

const EXPECTED_SERVER_ICONS = [
  {
    src: 'https://syntinel.christran.io/icon-192.png',
    mimeType: 'image/png',
    sizes: ['192x192'],
  },
  {
    src: 'https://syntinel.christran.io/icon-512.png',
    mimeType: 'image/png',
    sizes: ['512x512'],
  },
  {
    src: 'https://syntinel.christran.io/favicon.svg',
    mimeType: 'image/svg+xml',
    sizes: ['any'],
  },
];

function assertValidServerInfo(serverInfo: {
  name: string;
  title: string;
  version: string;
  description: string;
  websiteUrl: string;
  icons: Array<{ src: string; mimeType: string; sizes: string[] }>;
}): void {
  expect(serverInfo).toEqual(SERVER_INFO);
  expect(serverInfo.name).toBe(MCP_SERVER_NAME);
  expect(serverInfo.title).toBe('sYntinel MCP Server');
  expect(serverInfo.version).toBe(MCP_SERVER_VERSION);
  expect(serverInfo.description.length).toBeGreaterThan(0);
  expect(serverInfo.websiteUrl).toBe('https://syntinel.christran.io');
  expect(new URL(serverInfo.websiteUrl).protocol).toBe('https:');
  expect(serverInfo.icons).toEqual(EXPECTED_SERVER_ICONS);
  for (const icon of serverInfo.icons) {
    expect(new URL(icon.src).protocol).toBe('https:');
    expect(icon.mimeType).toMatch(/^image\/[a-z0-9.+-]+$/i);
    expect(icon.sizes.length).toBeGreaterThan(0);
    expect(icon.sizes.every((size) => size === 'any' || /^\d+x\d+$/.test(size))).toBe(true);
  }
}

describe('MCP server endpoint (/mcp & src/mcp.ts)', () => {
  let consoleErrorSpy: MockInstance<typeof console.error>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('handles initialize, notifications/initialized, ping, and tools/list via /mcp', async () => {
    const initRes = await worker.fetch(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05' },
      }),
      {},
      dummyCtx,
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as {
      result: {
        protocolVersion: string;
        serverInfo: {
          name: string;
          title: string;
          version: string;
          description: string;
          websiteUrl: string;
          icons: Array<{ src: string; mimeType: string; sizes: string[] }>;
        };
        capabilities: { tools: object };
      };
    };
    expect(initJson.result.protocolVersion).toBe('2024-11-05');
    assertValidServerInfo(initJson.result.serverInfo);
    expect(initJson.result.capabilities.tools).toEqual({});

    const notifRes = await worker.fetch(
      makeMcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      {},
      dummyCtx,
    );
    expect(notifRes.status).toBe(202);

    const pingRes = await worker.fetch(
      makeMcpRequest({ jsonrpc: '2.0', id: 2, method: 'ping' }),
      {},
      dummyCtx,
    );
    expect(await pingRes.json()).toEqual({ jsonrpc: '2.0', id: 2, result: {} });

    const listRes = await worker.fetch(
      makeMcpRequest({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
      {},
      dummyCtx,
    );
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name)).toEqual([
      'get_global_status',
      'get_service_status',
      'get_recent_transitions',
      'get_service_history',
    ]);
    expect(MCP_TOOLS.every((t) => t.annotations.readOnlyHint === true)).toBe(true);
  });

  it('returns 405 on GET /mcp, 204 on DELETE /mcp, and CORS headers on OPTIONS', async () => {
    const getRes = await worker.fetch(
      new Request('https://syntinel.christran.io/mcp'),
      {},
      dummyCtx,
    );
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get('Allow')).toContain('POST');

    const delRes = await worker.fetch(
      new Request('https://syntinel.christran.io/mcp', { method: 'DELETE' }),
      {},
      dummyCtx,
    );
    expect(delRes.status).toBe(204);

    const optRes = await worker.fetch(
      new Request('https://syntinel.christran.io/mcp', { method: 'OPTIONS' }),
      {},
      dummyCtx,
    );
    expect(optRes.status).toBe(200);
    expect(optRes.headers.get('Access-Control-Allow-Methods')).toContain('DELETE');
    expect(optRes.headers.get('Access-Control-Allow-Headers')).toContain('MCP-Protocol-Version');
  });

  async function callMcpTool(
    db: D1Database,
    id: number,
    name: string,
    toolArgs?: Record<string, unknown>,
  ) {
    const res = await handleMcpRequest(
      makeMcpRequest({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: toolArgs ? { name, arguments: toolArgs } : { name },
      }),
      db,
      NOW_MS,
    );
    const rpc = (await res.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    return { rpc, data: JSON.parse(rpc.result.content[0].text) };
  }

  it('executes get_global_status and get_service_status with indexed D1 queries', async () => {
    const { db, queries } = createMockMcpDb({
      latestRows: [
        { service_id: 'statuspage-cloudflare', status: 'up', recorded_at: NOW_MS - 60_000 },
        { service_id: 'statuspage-github', status: 'down', recorded_at: NOW_MS },
        { service_id: 'statuspage-openai', status: 'degraded', recorded_at: NOW_MS - 10_000 },
      ],
      transitions: [
        {
          id: 7,
          service_id: 'statuspage-github',
          service_name: 'GitHub',
          provider: 'public-feeds',
          previous_status: 'up',
          next_status: 'down',
          latency_ms: 4200,
          summary: 'GitHub Actions outage',
          transitioned_at: NOW_MS,
        },
      ],
    });

    const { rpc: globalRpc, data: globalData } = await callMcpTool(db, 10, 'get_global_status');
    expect(globalRpc.result.isError).toBe(false);
    expect(globalData.overallStatus).toBe('down');
    expect(globalData.counts).toEqual({ total: 3, up: 1, degraded: 1, down: 1 });
    expect(globalData.latestRecordedAt).toBe(NOW_MS);
    expect(globalData.impactedServices).toHaveLength(2);

    const { data: svcData } = await callMcpTool(db, 11, 'get_service_status', {
      service_id: 'statuspage-github',
    });
    expect(svcData.found).toBe(true);
    expect(svcData.status).toBe('down');
    expect(svcData.latestTransition.summary).toBe('GitHub Actions outage');

    const { data: unknownData } = await callMcpTool(db, 12, 'get_service_status', {
      service_id: 'missing-svc',
    });
    expect(unknownData.found).toBe(false);
    expect(unknownData.status).toBe('unknown');

    expect(queries.some((q) => q.sql.includes('status_snapshots'))).toBe(false);
  });

  it('executes get_recent_transitions and get_service_history with bounded limits', async () => {
    const { db } = createMockMcpDb({
      transitions: [
        {
          id: 1,
          service_id: 'statuspage-github',
          service_name: 'GitHub',
          provider: 'public-feeds',
          previous_status: 'up',
          next_status: 'down',
          latency_ms: 4000,
          summary: 'Outage detected',
          transitioned_at: NOW_MS - 30 * 60_000,
        },
        {
          id: 2,
          service_id: 'statuspage-slack',
          service_name: 'Slack',
          provider: 'public-feeds',
          previous_status: 'up',
          next_status: 'degraded',
          latency_ms: 900,
          summary: 'Slow messages',
          transitioned_at: NOW_MS - 10 * 60_000,
        },
      ],
      snapshots: [
        {
          service_id: 'statuspage-github',
          provider: 'public-feeds',
          status: 'up',
          latency_ms: 120,
          recorded_at: NOW_MS - 60 * 60_000,
        },
        {
          service_id: 'statuspage-github',
          provider: 'public-feeds',
          status: 'down',
          latency_ms: 4000,
          recorded_at: NOW_MS - 30 * 60_000,
        },
      ],
    });

    const { data: transData } = await callMcpTool(db, 20, 'get_recent_transitions', {
      limit: 999,
      hours: 12,
      status: 'down',
    });
    expect(transData.limit).toBe(50);
    expect(transData.hours).toBe(12);
    expect(transData.count).toBe(1);
    expect(transData.transitions[0].serviceId).toBe('statuspage-github');

    const { data: histData } = await callMcpTool(db, 21, 'get_service_history', {
      service_id: 'statuspage-github',
      hours: 6,
    });
    expect(histData.mode).toBe('live');
    expect(histData.totalSamples).toBe(2);
    expect(histData.uptimePercent).toBe(50);
  });

  it('rejects invalid JSON-RPC payloads, unknown methods/tools, bad arguments, and handles D1 errors', async () => {
    const parseErr = await handleMcpRequest(makeMcpRequest('{bad json'), undefined, NOW_MS);
    expect(parseErr.status).toBe(400);
    expect(((await parseErr.json()) as { error: { code: number } }).error.code).toBe(-32700);

    const badReq = await handleMcpRequest(makeMcpRequest([]), undefined, NOW_MS);
    expect(badReq.status).toBe(400);

    const unknownMethod = await handleMcpRequest(
      makeMcpRequest({ jsonrpc: '2.0', id: 1, method: 'resources/list' }),
      undefined,
      NOW_MS,
    );
    expect(((await unknownMethod.json()) as { error: { code: number } }).error.code).toBe(-32601);

    const unknownTool = await handleMcpRequest(
      makeMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'drop_db' } }),
      undefined,
      NOW_MS,
    );
    expect(((await unknownTool.json()) as { error: { code: number } }).error.code).toBe(-32601);

    const badArgs = await handleMcpRequest(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'get_service_status', arguments: { service_id: '' } },
      }),
      undefined,
      NOW_MS,
    );
    const badArgsJson = (await badArgs.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(badArgsJson.result.isError).toBe(true);
    expect(badArgsJson.result.content[0].text).toContain('service_id');

    const badStatusArg = await handleMcpRequest(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'get_recent_transitions', arguments: { status: 'critical' } },
      }),
      undefined,
      NOW_MS,
    );
    expect(((await badStatusArg.json()) as { result: { isError: boolean } }).result.isError).toBe(
      true,
    );

    const noDb = await handleMcpRequest(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'get_global_status' },
      }),
      undefined,
      NOW_MS,
    );
    expect(((await noDb.json()) as { result: { isError: boolean } }).result.isError).toBe(true);
    expect(consoleErrorSpy).toHaveBeenCalled();

    const { db: failingDb } = createMockMcpDb({ throwError: new Error('D1 down') });
    const d1Err = await handleMcpRequest(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'get_global_status' },
      }),
      failingDb,
      NOW_MS,
    );
    const d1ErrJson = (await d1Err.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(d1ErrJson.result.isError).toBe(true);
    expect(d1ErrJson.result.content[0].text).toContain('database query unavailable');
  });
});

describe('MCP discovery endpoints & registry metadata', () => {
  const assetsFallbackStub = {
    fetch: vi.fn<typeof fetch>(async () => new Response('<html>SPA</html>', { status: 200 })),
  };

  function assertDiscoveryHeaders(
    response: Response,
    expectedCacheControl = 'public, max-age=300',
  ) {
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Cache-Control')).toBe(expectedCacheControl);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
  }

  afterEach(() => {
    assetsFallbackStub.fetch.mockClear();
  });

  async function assertDiscoveryEndpointMethods(
    path: string,
    env: { ASSETS: typeof assetsFallbackStub },
  ) {
    const url = `https://syntinel.christran.io${path}`;
    const headRes = await worker.fetch(new Request(url, { method: 'HEAD' }), env, dummyCtx);
    expect(headRes.status).toBe(200);
    assertDiscoveryHeaders(headRes);
    expect(await headRes.text()).toBe('');

    const optRes = await worker.fetch(
      new Request(url, { method: 'OPTIONS', headers: { Origin: 'https://example.com' } }),
      env,
      dummyCtx,
    );
    expect(optRes.status).toBe(204);
    assertDiscoveryHeaders(optRes);

    for (const method of ['POST', 'PUT', 'DELETE']) {
      const badRes = await worker.fetch(new Request(url, { method }), env, dummyCtx);
      expect(badRes.status).toBe(405);
      expect(badRes.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');
      assertDiscoveryHeaders(badRes, 'no-store');
    }

    expect(assetsFallbackStub.fetch).not.toHaveBeenCalled();
  }

  it('serves SEP-1649 server card at /.well-known/mcp/server-card.json for GET, HEAD, OPTIONS, and 405 on unsupported methods', async () => {
    const url = `https://syntinel.christran.io${MCP_SERVER_CARD_PATH}`;
    const env = { ASSETS: assetsFallbackStub };

    const getRes = await worker.fetch(new Request(url, { method: 'GET' }), env, dummyCtx);
    expect(getRes.status).toBe(200);
    assertDiscoveryHeaders(getRes);
    const card = (await getRes.json()) as {
      name: string;
      version: string;
      protocolVersion: string;
      serverInfo: {
        name: string;
        title: string;
        version: string;
        description: string;
        websiteUrl: string;
        icons: Array<{ src: string; mimeType: string; sizes: string[] }>;
      };
      transport: { type: string; endpoint: string };
      authentication: { required: boolean; type: string };
      capabilities: { tools: { listChanged: boolean } };
      tools: Array<{ name: string }>;
    };
    expect(card.name).toBe(MCP_SERVER_NAME);
    expect(card.version).toBe(MCP_SERVER_VERSION);
    expect(card.protocolVersion).toBe(MCP_DEFAULT_PROTOCOL_VERSION);
    assertValidServerInfo(card.serverInfo);
    expect(card.transport).toEqual({
      type: 'streamable-http',
      endpoint: MCP_ENDPOINT_URL,
    });
    expect(card.authentication.required).toBe(false);
    expect(card.authentication.type).toBe('none');
    expect(card.capabilities).toEqual({ tools: { listChanged: false } });
    expect(card.tools.map((t) => t.name)).toEqual(MCP_TOOLS.map((t) => t.name));

    await assertDiscoveryEndpointMethods(MCP_SERVER_CARD_PATH, env);
  });

  it('serves SEP-1960 manifest at /.well-known/mcp for GET, HEAD, OPTIONS, and 405 on unsupported methods', async () => {
    const url = `https://syntinel.christran.io${MCP_MANIFEST_PATH}`;
    const env = { ASSETS: assetsFallbackStub };

    const getRes = await worker.fetch(new Request(url, { method: 'GET' }), env, dummyCtx);
    expect(getRes.status).toBe(200);
    assertDiscoveryHeaders(getRes);
    const manifest = (await getRes.json()) as {
      name: string;
      title: string;
      version: string;
      description: string;
      websiteUrl: string;
      icons: Array<{ src: string; mimeType: string; sizes: string[] }>;
      protocolVersion: string;
      endpoint: string;
      transport: string;
      authentication: { required: boolean; type: string };
      capabilities: { tools: { listChanged: boolean } };
      server_card: string;
      tools: Array<{ name: string }>;
    };
    assertValidServerInfo({
      name: manifest.name,
      title: manifest.title,
      version: manifest.version,
      description: manifest.description,
      websiteUrl: manifest.websiteUrl,
      icons: manifest.icons,
    });
    expect(manifest.protocolVersion).toBe(MCP_DEFAULT_PROTOCOL_VERSION);
    expect(manifest.endpoint).toBe(MCP_ENDPOINT_URL);
    expect(manifest.transport).toBe('streamable-http');
    expect(manifest.authentication).toEqual({ required: false, type: 'none' });
    expect(manifest.capabilities).toEqual({ tools: { listChanged: false } });
    expect(manifest.server_card).toBe(MCP_SERVER_CARD_URL);
    expect(manifest.tools.map((t) => t.name)).toEqual(MCP_TOOLS.map((t) => t.name));

    await assertDiscoveryEndpointMethods(MCP_MANIFEST_PATH, env);
  });

  it('validates repo-root server.json Official MCP Registry metadata', () => {
    const raw = readFileSync(resolve(process.cwd(), 'server.json'), 'utf8');
    const serverJson = JSON.parse(raw) as {
      $schema: string;
      name: string;
      title?: string;
      description: string;
      version: string;
      websiteUrl?: string;
      repository?: { url: string; source: string };
      remotes: Array<{ type: string; url: string }>;
    };

    expect(serverJson.$schema).toBe(
      'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
    );
    expect(serverJson.name).toBe('io.christran/syntinel');
    expect(serverJson.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    expect(serverJson.description.length).toBeGreaterThanOrEqual(1);
    expect(serverJson.description.length).toBeLessThanOrEqual(100);
    expect(serverJson.version).toBe(MCP_SERVER_VERSION);
    expect(serverJson.websiteUrl).toBe('https://syntinel.christran.io');
    expect(serverJson.repository).toEqual({
      url: 'https://github.com/sYnVerse/sYntinel',
      source: 'github',
    });
    expect(serverJson.remotes).toEqual([
      {
        type: 'streamable-http',
        url: MCP_ENDPOINT_URL,
      },
    ]);
  });
});
