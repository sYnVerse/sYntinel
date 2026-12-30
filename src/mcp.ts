import { clampHistoryHours, queryServiceHistory, type D1Database } from './history';
import type { ServiceStatus } from './app/history.models';

export const MCP_SERVER_NAME = 'syntinel-mcp';
export const MCP_SERVER_VERSION = '1.0.0';
export const MCP_DEFAULT_PROTOCOL_VERSION = '2025-03-26';
export const MCP_PUBLIC_ORIGIN = 'https://syntinel.christran.io';
export const MCP_ENDPOINT_URL = `${MCP_PUBLIC_ORIGIN}/mcp`;
export const MCP_SERVER_CARD_PATH = '/.well-known/mcp/server-card.json';
export const MCP_SERVER_CARD_URL = `${MCP_PUBLIC_ORIGIN}${MCP_SERVER_CARD_PATH}`;
export const MCP_MANIFEST_PATH = '/.well-known/mcp';

export interface McpServerIcon {
  readonly src: string;
  readonly mimeType: string;
  readonly sizes: readonly string[];
}

export interface McpServerInfo {
  readonly name: string;
  readonly title: string;
  readonly version: string;
  readonly description: string;
  readonly websiteUrl: string;
  readonly icons: readonly McpServerIcon[];
}

export const SERVER_INFO: McpServerInfo = {
  name: MCP_SERVER_NAME,
  title: 'sYntinel MCP Server',
  version: MCP_SERVER_VERSION,
  description:
    'Public, read-only MCP server exposing live global service health, status transitions, and 24-hour uptime/latency history from sYntinel.',
  websiteUrl: MCP_PUBLIC_ORIGIN,
  icons: [
    {
      src: `${MCP_PUBLIC_ORIGIN}/icon-192.png`,
      mimeType: 'image/png',
      sizes: ['192x192'],
    },
    {
      src: `${MCP_PUBLIC_ORIGIN}/icon-512.png`,
      mimeType: 'image/png',
      sizes: ['512x512'],
    },
    {
      src: `${MCP_PUBLIC_ORIGIN}/favicon.svg`,
      mimeType: 'image/svg+xml',
      sizes: ['any'],
    },
  ],
};

const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2024-11-05', '2025-03-26']);
const DISCOVERY_CACHE_CONTROL = 'public, max-age=300';
const DISCOVERY_ALLOW_METHODS = 'GET, HEAD, OPTIONS';
const DISCOVERY_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': DISCOVERY_ALLOW_METHODS,
};

const DEFAULT_TRANSITIONS_LIMIT = 20;
const MAX_TRANSITIONS_LIMIT = 50;
const MIN_TRANSITIONS_LIMIT = 1;
const HOUR_MS = 60 * 60 * 1000;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: true;
    destructiveHint: false;
    idempotentHint: true;
    openWorldHint: false;
  };
}

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'get_global_status',
    description:
      'Returns the current fleet-wide status summary (up, degraded, down counts, overall status, impacted services, and latest recorded timestamp) from service_latest_status.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'get_service_status',
    description:
      'Returns the latest recorded status and most recent transition for a single monitored service ID using an indexed primary-key lookup.',
    inputSchema: {
      type: 'object',
      properties: {
        service_id: {
          type: 'string',
          description:
            'Monitored service identifier (e.g. statuspage-cloudflare, statuspage-github).',
        },
      },
      required: ['service_id'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'get_recent_transitions',
    description:
      'Returns recent status transitions within a bounded trailing time window using indexed status_transitions queries.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: MIN_TRANSITIONS_LIMIT,
          maximum: MAX_TRANSITIONS_LIMIT,
          default: DEFAULT_TRANSITIONS_LIMIT,
          description: 'Maximum number of transitions to return (1-50).',
        },
        hours: {
          type: 'integer',
          minimum: 1,
          maximum: 168,
          default: 24,
          description: 'Trailing window in hours (1-168).',
        },
        status: {
          type: 'string',
          enum: ['up', 'degraded', 'down'],
          description: 'Optional filter matching next_status.',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'get_service_history',
    description:
      'Returns uptime buckets, downsampled latency series, uptime percentage, and recent transitions for a service (or the fleet when service_id is omitted) over a trailing hour window.',
    inputSchema: {
      type: 'object',
      properties: {
        service_id: {
          type: 'string',
          description: 'Optional monitored service identifier. Omit for fleet-wide history.',
        },
        hours: {
          type: 'integer',
          minimum: 1,
          maximum: 168,
          default: 24,
          description: 'Trailing window in hours (1-168).',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

interface LatestStatusEntryRow {
  service_id: string;
  status: ServiceStatus;
  recorded_at: number;
}

interface TransitionEntryRow {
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

function isServiceStatus(value: unknown): value is ServiceStatus {
  return value === 'up' || value === 'degraded' || value === 'down';
}

function clampTransitionsLimit(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TRANSITIONS_LIMIT;
  }
  return Math.min(MAX_TRANSITIONS_LIMIT, Math.max(MIN_TRANSITIONS_LIMIT, Math.trunc(value)));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function assertOptionalFiniteNumber(value: unknown, message: string): void {
  if (value === undefined) {
    return;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new InvalidToolArgsError(message);
  }
}

function buildJsonRpcResponse(
  id: string | number | null,
  body: Record<string, unknown>,
  status = 200,
): Response {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, ...body }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function jsonRpcResult(id: string | number | null, result: unknown, status = 200): Response {
  return buildJsonRpcResponse(id, { result }, status);
}

function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  status = 200,
): Response {
  return buildJsonRpcResponse(id, { error: { code, message } }, status);
}

function buildToolResponse(id: string | number | null, text: string, isError: boolean): Response {
  return jsonRpcResult(id, {
    content: [{ type: 'text', text }],
    isError,
  });
}

function toolSuccess(id: string | number | null, payload: unknown): Response {
  return buildToolResponse(id, JSON.stringify(payload, null, 2), false);
}

function toolError(id: string | number | null, message: string): Response {
  return buildToolResponse(id, message, true);
}

function requireDb(db: D1Database | undefined): D1Database {
  if (!db) {
    throw new Error('D1 DB binding is not configured.');
  }
  return db;
}

function computeOverallStatus(
  total: number,
  down: number,
  degraded: number,
): ServiceStatus | 'unknown' {
  if (total === 0) return 'unknown';
  if (down > 0) return 'down';
  return degraded > 0 ? 'degraded' : 'up';
}

function mapTransitionRow(row: TransitionEntryRow) {
  return {
    id: row.id,
    serviceId: row.service_id,
    serviceName: row.service_name,
    provider: row.provider,
    previousStatus: row.previous_status,
    nextStatus: row.next_status,
    latencyMs: row.latency_ms,
    summary: row.summary,
    transitionedAt: row.transitioned_at,
  };
}

async function runGetGlobalStatus(db: D1Database) {
  const res = await db
    .prepare(
      `SELECT service_id, status, recorded_at
       FROM service_latest_status
       ORDER BY service_id ASC`,
    )
    .all<LatestStatusEntryRow>();

  const rows = res.results ?? [];
  const summary = { up: 0, degraded: 0, down: 0 };
  let latestRecordedAt: number | null = null;
  const impacted: Array<{ serviceId: string; status: ServiceStatus; recordedAt: number }> = [];

  for (const row of rows) {
    summary[row.status] += 1;
    if (row.status !== 'up') {
      impacted.push({
        serviceId: row.service_id,
        status: row.status,
        recordedAt: row.recorded_at,
      });
    }
    if (latestRecordedAt === null || row.recorded_at > latestRecordedAt) {
      latestRecordedAt = row.recorded_at;
    }
  }

  return {
    overallStatus: computeOverallStatus(rows.length, summary.down, summary.degraded),
    counts: {
      total: rows.length,
      ...summary,
    },
    latestRecordedAt,
    impactedServices: impacted,
  };
}

async function runGetServiceStatus(db: D1Database | undefined, args: Record<string, unknown>) {
  const rawServiceId = args['service_id'];
  if (typeof rawServiceId !== 'string' || !rawServiceId.trim()) {
    throw new InvalidToolArgsError('service_id must be a non-empty string.');
  }
  const serviceId = rawServiceId.trim();
  const database = requireDb(db);

  const [latestRow, transitionRow] = await Promise.all([
    database
      .prepare(
        `SELECT service_id, status, recorded_at
         FROM service_latest_status
         WHERE service_id = ?
         LIMIT 1`,
      )
      .bind(serviceId)
      .first<LatestStatusEntryRow>(),
    database
      .prepare(
        `SELECT id, service_id, service_name, provider, previous_status, next_status, latency_ms, summary, transitioned_at
         FROM status_transitions
         WHERE service_id = ?
         ORDER BY transitioned_at DESC, id DESC
         LIMIT 1`,
      )
      .bind(serviceId)
      .first<TransitionEntryRow>(),
  ]);

  if (!latestRow) {
    return {
      found: false,
      serviceId,
      status: 'unknown',
      recordedAt: null,
      latestTransition: null,
    };
  }

  return {
    found: true,
    serviceId: latestRow.service_id,
    status: latestRow.status,
    recordedAt: latestRow.recorded_at,
    latestTransition: transitionRow ? mapTransitionRow(transitionRow) : null,
  };
}

async function queryTransitionRows(
  database: D1Database,
  sinceMs: number,
  statusFilter: ServiceStatus | undefined,
  limit: number,
): Promise<TransitionEntryRow[]> {
  const stmt = statusFilter
    ? database
        .prepare(
          `SELECT id, service_id, service_name, provider, previous_status, next_status, latency_ms, summary, transitioned_at
           FROM status_transitions
           WHERE transitioned_at >= ? AND next_status = ?
           ORDER BY transitioned_at DESC, id DESC
           LIMIT ?`,
        )
        .bind(sinceMs, statusFilter, limit)
    : database
        .prepare(
          `SELECT id, service_id, service_name, provider, previous_status, next_status, latency_ms, summary, transitioned_at
           FROM status_transitions
           WHERE transitioned_at >= ?
           ORDER BY transitioned_at DESC, id DESC
           LIMIT ?`,
        )
        .bind(sinceMs, limit);

  const res = await stmt.all<TransitionEntryRow>();
  return res.results ?? [];
}

async function runGetRecentTransitions(
  db: D1Database | undefined,
  args: Record<string, unknown>,
  nowMs = Date.now(),
) {
  const rawLimit = args['limit'];
  const rawHours = args['hours'];
  const rawStatus = args['status'];

  assertOptionalFiniteNumber(rawLimit, 'limit must be a finite number between 1 and 50.');
  assertOptionalFiniteNumber(rawHours, 'hours must be a finite number between 1 and 168.');
  if (rawStatus !== undefined && !isServiceStatus(rawStatus)) {
    throw new InvalidToolArgsError('status must be one of: up, degraded, down.');
  }

  const limit = clampTransitionsLimit(rawLimit);
  const hours = clampHistoryHours(rawHours as number | undefined);
  const rows = await queryTransitionRows(requireDb(db), nowMs - hours * HOUR_MS, rawStatus, limit);
  const transitions = rows.map(mapTransitionRow);

  return {
    hours,
    limit,
    statusFilter: rawStatus ?? null,
    count: transitions.length,
    transitions,
  };
}

async function runGetServiceHistory(
  db: D1Database | undefined,
  args: Record<string, unknown>,
  nowMs = Date.now(),
) {
  const rawServiceId = args['service_id'];
  if (rawServiceId !== undefined && typeof rawServiceId !== 'string') {
    throw new InvalidToolArgsError('service_id must be a string when provided.');
  }
  const rawHours = args['hours'];
  assertOptionalFiniteNumber(rawHours, 'hours must be a finite number between 1 and 168.');

  const serviceId = rawServiceId?.trim() || null;
  const hours = clampHistoryHours(rawHours as number | undefined);
  return queryServiceHistory(requireDb(db), { serviceId, hours, nowMs });
}

class InvalidToolArgsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidToolArgsError';
  }
}

export function buildMcpServerCard() {
  return {
    serverInfo: SERVER_INFO,
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
    protocolVersion: MCP_DEFAULT_PROTOCOL_VERSION,
    supportedProtocolVersions: Array.from(SUPPORTED_PROTOCOL_VERSIONS),
    transport: {
      type: 'streamable-http',
      endpoint: MCP_ENDPOINT_URL,
    },
    authentication: {
      required: false,
      type: 'none',
      description: 'Public read-only endpoint; no authentication required.',
    },
    capabilities: {
      tools: {
        listChanged: false,
      },
    },
    tools: MCP_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.annotations,
    })),
    documentation: MCP_PUBLIC_ORIGIN,
    repository: 'https://github.com/sYnVerse/sYntinel',
  };
}

export function buildMcpManifest() {
  return {
    name: SERVER_INFO.name,
    title: SERVER_INFO.title,
    version: SERVER_INFO.version,
    description: SERVER_INFO.description,
    websiteUrl: SERVER_INFO.websiteUrl,
    icons: SERVER_INFO.icons,
    protocolVersion: MCP_DEFAULT_PROTOCOL_VERSION,
    endpoint: MCP_ENDPOINT_URL,
    transport: 'streamable-http',
    authentication: {
      required: false,
      type: 'none',
    },
    capabilities: {
      tools: {
        listChanged: false,
      },
    },
    server_card: MCP_SERVER_CARD_URL,
    tools: MCP_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.annotations,
    })),
  };
}

function buildDiscoveryResponse(request: Request, payload: unknown): Response {
  const baseHeaders: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    ...DISCOVERY_CORS_HEADERS,
  };

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': DISCOVERY_CACHE_CONTROL,
        'Access-Control-Allow-Headers': 'Content-Type, Accept',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: {
        ...baseHeaders,
        Allow: DISCOVERY_ALLOW_METHODS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  return new Response(request.method === 'HEAD' ? null : JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': DISCOVERY_CACHE_CONTROL,
    },
  });
}

export function handleMcpServerCardRequest(request: Request): Response {
  return buildDiscoveryResponse(request, buildMcpServerCard());
}

export function handleMcpManifestRequest(request: Request): Response {
  return buildDiscoveryResponse(request, buildMcpManifest());
}

function checkMcpMethodAllowed(method: string): Response | null {
  if (method === 'GET') {
    return new Response('Method Not Allowed: use POST for stateless MCP JSON-RPC requests.', {
      status: 405,
      headers: {
        Allow: 'POST, OPTIONS, DELETE',
        'Content-Type': 'text/plain; charset=utf-8',
      },
    });
  }
  if (method === 'DELETE') {
    return new Response(null, { status: 204 });
  }
  if (method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST, OPTIONS, DELETE' },
    });
  }
  return null;
}

interface ParsedRpcCall {
  id: string | number | null;
  hasId: boolean;
  method: string;
  params: Record<string, unknown>;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidRpcEnvelope(rpc: Partial<JsonRpcRequest>): boolean {
  return rpc.jsonrpc === '2.0' && isNonEmptyString(rpc.method);
}

async function parseJsonRpcPayload(request: Request): Promise<ParsedRpcCall | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonRpcError(null, -32700, 'Parse error: invalid JSON payload.', 400);
  }
  if (!isPlainObject(body)) {
    return jsonRpcError(null, -32600, 'Invalid Request: expected a JSON-RPC 2.0 object.', 400);
  }

  const rpc = body as Partial<JsonRpcRequest>;
  const hasId = Object.prototype.hasOwnProperty.call(rpc, 'id') && rpc.id !== undefined;
  const id = (rpc.id ?? null) as string | number | null;

  if (!isValidRpcEnvelope(rpc)) {
    return jsonRpcError(id, -32600, 'Invalid Request: missing jsonrpc "2.0" or method.', 400);
  }

  return {
    id,
    hasId,
    method: rpc.method!.trim(),
    params: isPlainObject(rpc.params) ? rpc.params : {},
  };
}

function handleInitializeMethod(
  id: string | number | null,
  params: Record<string, unknown>,
): Response {
  const requestedVersion =
    typeof params['protocolVersion'] === 'string' ? params['protocolVersion'] : '';
  const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
    ? requestedVersion
    : MCP_DEFAULT_PROTOCOL_VERSION;

  return jsonRpcResult(id, {
    protocolVersion,
    capabilities: { tools: {} },
    serverInfo: SERVER_INFO,
  });
}

function parseToolArgs(rawArgs: unknown): Record<string, unknown> | null {
  if (rawArgs === undefined) return {};
  return isPlainObject(rawArgs) ? rawArgs : null;
}

async function dispatchToolCall(
  toolName: string,
  args: Record<string, unknown>,
  db: D1Database | undefined,
  nowMs: number,
): Promise<{ found: true; result: unknown } | { found: false }> {
  switch (toolName) {
    case 'get_global_status':
      return { found: true, result: await runGetGlobalStatus(requireDb(db)) };
    case 'get_service_status':
      return { found: true, result: await runGetServiceStatus(db, args) };
    case 'get_recent_transitions':
      return { found: true, result: await runGetRecentTransitions(db, args, nowMs) };
    case 'get_service_history':
      return { found: true, result: await runGetServiceHistory(db, args, nowMs) };
    default:
      return { found: false };
  }
}

async function handleToolsCallMethod(
  id: string | number | null,
  params: Record<string, unknown>,
  db: D1Database | undefined,
  nowMs: number,
): Promise<Response> {
  const toolName = typeof params['name'] === 'string' ? params['name'].trim() : '';
  if (!toolName) {
    return jsonRpcError(id, -32602, 'Invalid params: tool name is required.');
  }
  const args = parseToolArgs(params['arguments']);
  if (args === null) {
    return jsonRpcError(id, -32602, 'Invalid params: arguments must be an object.');
  }

  try {
    const outcome = await dispatchToolCall(toolName, args, db, nowMs);
    if (!outcome.found) {
      return jsonRpcError(id, -32601, `Unknown tool: ${toolName}`);
    }
    return toolSuccess(id, outcome.result);
  } catch (err) {
    if (err instanceof InvalidToolArgsError) {
      return toolError(id, err.message);
    }
    console.error(`MCP tool "${toolName}" failed:`, err);
    return toolError(id, `Tool "${toolName}" failed: database query unavailable.`);
  }
}

function isNotificationCall(call: ParsedRpcCall): boolean {
  return !call.hasId || call.method.startsWith('notifications/');
}

function dispatchRpcMethod(
  parsed: ParsedRpcCall,
  db: D1Database | undefined,
  nowMs: number,
): Response | Promise<Response> {
  const { id, method, params } = parsed;
  switch (method) {
    case 'initialize':
      return handleInitializeMethod(id, params);
    case 'ping':
      return jsonRpcResult(id, {});
    case 'tools/list':
      return jsonRpcResult(id, { tools: MCP_TOOLS });
    case 'tools/call':
      return handleToolsCallMethod(id, params, db, nowMs);
    default:
      return jsonRpcError(id, -32601, `Method not found: ${method}`);
  }
}

export async function handleMcpRequest(
  request: Request,
  db: D1Database | undefined,
  nowMs = Date.now(),
): Promise<Response> {
  const methodError = checkMcpMethodAllowed(request.method);
  if (methodError) {
    return methodError;
  }

  const parsed = await parseJsonRpcPayload(request);
  if (parsed instanceof Response) {
    return parsed;
  }

  // JSON-RPC notifications (no id) require no response payload.
  if (isNotificationCall(parsed)) {
    return new Response(null, { status: 202 });
  }

  return dispatchRpcMethod(parsed, db, nowMs);
}
