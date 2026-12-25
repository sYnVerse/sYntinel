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
  latestRows?: Array<{ service_id: string; status: 'up' | 'degraded' | 'down'; recorded_at: number }>;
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

  const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatement => ({
    bind: (...values: unknown[]) => makeStmt(sql, values),
    all: async <T>(): Promise<D1Result<T>> => {
      queries.push({ sql, params });
      if (options?.throwError) throw options.throwError;
      if (sql.includes('FROM service_latest_status')) {
        return { results: latestRows as unknown as T[], success: true };
      }
      if (sql.includes('FROM status_transitions')) {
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
        return { results: filtered.slice(0, limit) as unknown as T[], success: true };
      }
      if (sql.includes('FROM status_snapshots')) {
        let filtered = snapshots.slice();
        if (sql.includes('WHERE service_id = ?')) {
          filtered = filtered.filter((s) => s.service_id === params[0]);
        }
        return { results: filtered as unknown as T[], success: true };
      }
      return { results: [], success: true };
    },
    first: async <T>(): Promise<T | null> => {
      queries.push({ sql, params });
      if (options?.throwError) throw options.throwError;
      if (sql.includes('FROM service_latest_status')) {
        const hit = latestRows.find((r) => r.service_id === params[0]) ?? null;
        return hit as unknown as T | null;
      }
      if (sql.includes('FROM status_transitions')) {
        const hit = transitions.find((t) => t.service_id === params[0]) ?? null;
        return hit as unknown as T | null;
      }
      return null;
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
      result: { protocolVersion: string; serverInfo: { name: string }; capabilities: { tools: object } };
    };
    expect(initJson.result.protocolVersion).toBe('2024-11-05');
    expect(initJson.result.serverInfo.name).toBe(MCP_SERVER_NAME);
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
    const getRes = await worker.fetch(new Request('https://syntinel.christran.io/mcp'), {}, dummyCtx);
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

    const globalRes = await handleMcpRequest(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: { name: 'get_global_status' },
      }),
      db,
      NOW_MS,
    );
    const globalRpc = (await globalRes.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(globalRpc.result.isError).toBe(false);
    const globalData = JSON.parse(globalRpc.result.content[0].text);
    expect(globalData.overallStatus).toBe('down');
    expect(globalData.counts).toEqual({ total: 3, up: 1, degraded: 1, down: 1 });
    expect(globalData.latestRecordedAt).toBe(NOW_MS);
    expect(globalData.impactedServices).toHaveLength(2);

    const svcRes = await handleMcpRequest(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: { name: 'get_service_status', arguments: { service_id: 'statuspage-github' } },
      }),
      db,
      NOW_MS,
    );
    const svcData = JSON.parse(
      ((await svcRes.json()) as { result: { content: Array<{ text: string }> } }).result.content[0].text,
    );
    expect(svcData.found).toBe(true);
    expect(svcData.status).toBe('down');
    expect(svcData.latestTransition.summary).toBe('GitHub Actions outage');

    const unknownRes = await handleMcpRequest(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: { name: 'get_service_status', arguments: { service_id: 'missing-svc' } },
      }),
      db,
      NOW_MS,
    );
    const unknownData = JSON.parse(
      ((await unknownRes.json()) as { result: { content: Array<{ text: string }> } }).result.content[0].text,
    );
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

    const transRes = await handleMcpRequest(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: {
          name: 'get_recent_transitions',
          arguments: { limit: 999, hours: 12, status: 'down' },
        },
      }),
      db,
      NOW_MS,
    );
    const transData = JSON.parse(
      ((await transRes.json()) as { result: { content: Array<{ text: string }> } }).result.content[0].text,
    );
    expect(transData.limit).toBe(50);
    expect(transData.hours).toBe(12);
    expect(transData.count).toBe(1);
    expect(transData.transitions[0].serviceId).toBe('statuspage-github');

    const histRes = await handleMcpRequest(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: {
          name: 'get_service_history',
          arguments: { service_id: 'statuspage-github', hours: 6 },
        },
      }),
      db,
      NOW_MS,
    );
    const histData = JSON.parse(
      ((await histRes.json()) as { result: { content: Array<{ text: string }> } }).result.content[0].text,
    );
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
    expect(
      ((await badStatusArg.json()) as { result: { isError: boolean } }).result.isError,
    ).toBe(true);

    const noDb = await handleMcpRequest(
      makeMcpRequest({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_global_status' } }),
      undefined,
      NOW_MS,
    );
    expect(((await noDb.json()) as { result: { isError: boolean } }).result.isError).toBe(true);
    expect(consoleErrorSpy).toHaveBeenCalled();

    const { db: failingDb } = createMockMcpDb({ throwError: new Error('D1 down') });
    const d1Err = await handleMcpRequest(
      makeMcpRequest({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_global_status' } }),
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
    fetch: vi.fn(async () => new Response('<html>SPA</html>', { status: 200 })),
  };

  function assertDiscoveryHeaders(response: Response, expectedCacheControl = 'public, max-age=300') {
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Cache-Control')).toBe(expectedCacheControl);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
  }

  afterEach(() => {
    assetsFallbackStub.fetch.mockClear();
  });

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
      serverInfo: { name: string; version: string };
      transport: { type: string; endpoint: string };
      authentication: { required: boolean; type: string };
      capabilities: { tools: { listChanged: boolean } };
      tools: Array<{ name: string }>;
    };
    expect(card.name).toBe(MCP_SERVER_NAME);
    expect(card.version).toBe(MCP_SERVER_VERSION);
    expect(card.protocolVersion).toBe(MCP_DEFAULT_PROTOCOL_VERSION);
    expect(card.serverInfo.name).toBe(MCP_SERVER_NAME);
    expect(card.serverInfo.version).toBe(MCP_SERVER_VERSION);
    expect(card.transport).toEqual({
      type: 'streamable-http',
      endpoint: MCP_ENDPOINT_URL,
    });
    expect(card.authentication.required).toBe(false);
    expect(card.authentication.type).toBe('none');
    expect(card.capabilities).toEqual({ tools: { listChanged: false } });
    expect(card.tools.map((t) => t.name)).toEqual(MCP_TOOLS.map((t) => t.name));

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
  });

  it('serves SEP-1960 manifest at /.well-known/mcp for GET, HEAD, OPTIONS, and 405 on unsupported methods', async () => {
    const url = `https://syntinel.christran.io${MCP_MANIFEST_PATH}`;
    const env = { ASSETS: assetsFallbackStub };

    const getRes = await worker.fetch(new Request(url, { method: 'GET' }), env, dummyCtx);
    expect(getRes.status).toBe(200);
    assertDiscoveryHeaders(getRes);
    const manifest = (await getRes.json()) as {
      name: string;
      version: string;
      protocolVersion: string;
      endpoint: string;
      transport: string;
      authentication: { required: boolean; type: string };
      capabilities: { tools: { listChanged: boolean } };
      server_card: string;
      tools: Array<{ name: string }>;
    };
    expect(manifest.name).toBe(MCP_SERVER_NAME);
    expect(manifest.version).toBe(MCP_SERVER_VERSION);
    expect(manifest.protocolVersion).toBe(MCP_DEFAULT_PROTOCOL_VERSION);
    expect(manifest.endpoint).toBe(MCP_ENDPOINT_URL);
    expect(manifest.transport).toBe('streamable-http');
    expect(manifest.authentication).toEqual({ required: false, type: 'none' });
    expect(manifest.capabilities).toEqual({ tools: { listChanged: false } });
    expect(manifest.server_card).toBe(MCP_SERVER_CARD_URL);
    expect(manifest.tools.map((t) => t.name)).toEqual(MCP_TOOLS.map((t) => t.name));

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
