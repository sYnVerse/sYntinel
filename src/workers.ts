import * as Sentry from '@sentry/cloudflare';
import type { OutageDto } from './app/outage.models';
import { geolocateFromText, applyJitter } from './geolocation';
import { getLogoForName, getThumbnailUrl, statusToColor } from './providers/icons';
import { fetchPublicFeeds } from './providers/public-feeds';
import { fetchCustomProbes } from './providers/custom-probes';
import { queryRegionalProbeMetrics, runScheduledGlobalpingBatch } from './providers/globalping';
import {
  clampHistoryHours,
  createSimulatedHistoryResponse,
  getLatestSnapshotTimestamp,
  queryServiceHistory,
  recordOutageSnapshots,
  type D1Database,
} from './history';
import {
  hasConfiguredWebhook,
  loadLatestStatusesMap,
  processAlertTransitions,
  resolveAlertConfig,
  type AlertWebhookConfig,
} from './alerting';
import {
  buildBadgeResponse,
  normalizeBadgeStyle,
  queryBadgeData,
  renderStatusBadgeSvg,
  sanitizeBadgeLabel,
} from './badge';
import {
  MCP_MANIFEST_PATH,
  MCP_SERVER_CARD_PATH,
  handleMcpManifestRequest,
  handleMcpRequest,
  handleMcpServerCardRequest,
} from './mcp';
import type { ServiceHistoryResponseDto, ServiceStatus } from './app/history.models';
import {
  RESTRICTIVE_DATA_COLLECTION,
  scrubBreadcrumb,
  scrubEvent,
  scrubSpan,
} from './sentry-scrub';

export type { OutageDto } from './app/outage.models';

const PUBLIC_FEEDS_CACHE_URL = 'https://syntinel.internal/api/outages/public-feeds';
const CUSTOM_PROBES_CACHE_URL = 'https://syntinel.internal/api/outages/custom-probes';
const PUBLIC_FEEDS_CACHE_TTL_SECONDS = 60;
const PUBLIC_FEEDS_STALE_TTL_SECONDS = 600;
const PUBLIC_FEEDS_CLIENT_CACHE_CONTROL = `public, max-age=${PUBLIC_FEEDS_CACHE_TTL_SECONDS}, stale-while-revalidate=300`;
const CACHED_AT_HEADER = 'X-sYntinel-Cached-At';
const HISTORY_CACHE_TTL_SECONDS = 60;
const WARM_SEED_CHECK_INTERVAL_MS = 60 * 1000;
const WARM_SEED_MIN_AGE_MS = 5 * 60 * 1000;
const STATUSGATOR_BASE_URL = 'https://statusgator.com/api/v3';
const OPERATIONAL_DESCRIPTION = 'System operational. All health checks passing.';

let lastWarmSeedCheckAt = 0;
let publicFeedsRefreshInFlight: Promise<void> | null = null;
let customProbesRefreshInFlight: Promise<void> | null = null;

export interface ScheduledController {
  readonly scheduledTime: number;
  readonly cron: string;
}

export interface Env {
  PINGDOM_API_KEY?: string;
  PINGDOM_API_TOKEN?: string;
  STATUSGATOR_API_KEY?: string;
  STATUSGATOR_API_TOKEN?: string;
  CUSTOM_PROBES_JSON?: string;
  DISCORD_WEBHOOK_URL?: string;
  SLACK_WEBHOOK_URL?: string;
  NTFY_TOPIC_URL?: string;
  ALERT_SERVICE_ALLOWLIST?: string;
  ALERT_COOLDOWN_SECONDS?: string;
  GLOBALPING_API_TOKEN?: string;
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  CF_VERSION_METADATA?: {
    readonly id?: string;
    readonly tag?: string;
    readonly timestamp?: string;
  };
  DB?: D1Database;
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>;
  };
}

interface OutageBatch {
  outages: OutageDto[];
  provider: string;
}

interface GeolocationOptions {
  fallbackLat: number;
  fallbackLng: number;
  fallbackRadiusKm: number;
  matchRadiusKm: number;
}

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return undefined;
}

function resolveMonitoringCredentials(env: Env): {
  pingdom?: string;
  statusGator?: string;
} {
  return {
    pingdom: firstNonEmpty(env.PINGDOM_API_KEY, env.PINGDOM_API_TOKEN),
    statusGator: firstNonEmpty(env.STATUSGATOR_API_KEY, env.STATUSGATOR_API_TOKEN),
  };
}

const MOCK_SERVICES = [
  {
    id: 'github',
    name: 'GitHub',
    service: 'github',
    baseLat: 37.7749,
    baseLng: -122.4194,
    link: 'https://www.githubstatus.com',
    logo: 'github',
  },
  {
    id: 'slack',
    name: 'Slack',
    service: 'slack',
    baseLat: 51.5074,
    baseLng: -0.1278,
    link: 'https://status.slack.com',
    logo: 'slack',
  },
  {
    id: 'aws-us-east',
    name: 'AWS us-east-1',
    service: 'aws',
    baseLat: 38.0336,
    baseLng: -78.508,
    link: 'https://health.aws.amazon.com',
    logo: 'amazonaws',
  },
  {
    id: 'aws-eu-west',
    name: 'AWS eu-west-1',
    service: 'aws',
    baseLat: 53.3498,
    baseLng: -6.2603,
    link: 'https://health.aws.amazon.com',
    logo: 'amazonaws',
  },
  {
    id: 'aws-ap-ne',
    name: 'AWS ap-northeast-1',
    service: 'aws',
    baseLat: 35.6762,
    baseLng: 139.6503,
    link: 'https://health.aws.amazon.com',
    logo: 'amazonaws',
  },
  {
    id: 'cloudflare-frankfurt',
    name: 'Cloudflare (FRA)',
    service: 'cloudflare',
    baseLat: 50.1109,
    baseLng: 8.6821,
    link: 'https://www.cloudflarestatus.com',
    logo: 'cloudflare',
  },
  {
    id: 'cloudflare-tokyo',
    name: 'Cloudflare (NRT)',
    service: 'cloudflare',
    baseLat: 35.772,
    baseLng: 140.3929,
    link: 'https://www.cloudflarestatus.com',
    logo: 'cloudflare',
  },
  {
    id: 'openai',
    name: 'OpenAI API',
    service: 'openai',
    baseLat: 37.7624,
    baseLng: -122.4348,
    link: 'https://status.openai.com',
    logo: 'openai',
  },
  {
    id: 'zoom',
    name: 'Zoom Video',
    service: 'zoom',
    baseLat: 39.7392,
    baseLng: -104.9903,
    link: 'https://status.zoom.us',
    logo: 'zoom',
  },
  {
    id: 'vercel',
    name: 'Vercel Edge',
    service: 'vercel',
    baseLat: 52.52,
    baseLng: 13.405,
    link: 'https://www.vercel-status.com',
    logo: 'vercel',
  },
  {
    id: 'heroku',
    name: 'Heroku Cloud',
    service: 'heroku',
    baseLat: 44.0521,
    baseLng: -123.0868,
    link: 'https://status.heroku.com',
    logo: 'heroku',
  },
];

type MockService = (typeof MOCK_SERVICES)[number];

const AWS_COLLAPSE_SERVICES = new Set(['aws', 'vercel', 'heroku', 'slack']);

interface RequestContext {
  request: Request;
  url: URL;
  env: Env;
  ctx: ExecutionContext;
  origin: string;
}

export const SYNTINEL_CRON_MONITOR_SLUGS: Readonly<Record<string, string>> = {
  '*/5 * * * *': 'syntinel-status-poll',
};

export function resolveCronMonitorSlug(cron: string): string | undefined {
  return SYNTINEL_CRON_MONITOR_SLUGS[cron];
}

export function resolveServerSentryRelease(env: Env): string | undefined {
  return env.SENTRY_RELEASE?.trim() || env.CF_VERSION_METADATA?.id;
}

export default Sentry.withSentry(
  (env: Env) => ({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT,
    release: resolveServerSentryRelease(env),
    enabled: Boolean(env.SENTRY_DSN),
    integrations: [
      Sentry.cronTriggersIntegration({
        monitorSlug: resolveCronMonitorSlug,
      }),
    ],
    tracesSampleRate: env.SENTRY_ENVIRONMENT === 'development' ? 1.0 : 0.1,
    dataCollection: RESTRICTIVE_DATA_COLLECTION,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSendSpan: scrubSpan,
  }),
  {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const origin = request.headers.get('Origin') || '*';
      const url = new URL(request.url);
      return routeRequest({ request, url, env, ctx, origin });
    },

    async scheduled(
      controller: ScheduledController,
      env: Env,
      ctx: ExecutionContext,
    ): Promise<void> {
      if (!env.DB) {
        console.warn('Scheduled history ingestion skipped: D1 DB binding is not configured.');
        return;
      }

      const ingestionTask = runScheduledIngestion(controller, env, env.DB);
      runInBackground(ctx, ingestionTask);
      await ingestionTask;
    },
  },
);

function runInBackground(ctx: ExecutionContext, task: Promise<unknown>): void {
  if (typeof ctx?.waitUntil === 'function') {
    ctx.waitUntil(task);
  }
}

function isBadgeSvgGetRequest(request: Request, url: URL): boolean {
  return (
    request.method === 'GET' &&
    url.pathname.startsWith('/api/badge/') &&
    url.pathname.endsWith('.svg')
  );
}

function buildCorsPreflightResponse(url: URL, origin: string): Response {
  const isMcp = url.pathname === '/mcp';
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': isMcp ? 'GET, POST, DELETE, OPTIONS' : 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': isMcp
        ? 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version'
        : 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
    },
  });
}

function isGetPath(request: Request, url: URL, pathname: string): boolean {
  return request.method === 'GET' && url.pathname === pathname;
}

async function routeApiRequest(reqCtx: RequestContext): Promise<Response | null> {
  const { request, url, env, ctx, origin } = reqCtx;
  if (url.pathname === '/mcp') {
    return addCorsHeaders(await handleMcpRequest(request, env.DB), origin, { mcp: true });
  }
  if (url.pathname === '/api/outages') {
    const simulateParam = url.searchParams.get('simulate') || 'none';
    return addCorsHeaders(await handleGetOutages(env, simulateParam, ctx), origin);
  }
  if (isGetPath(request, url, '/api/history')) {
    return addCorsHeaders(await handleGetHistory(env, url), origin);
  }
  if (isBadgeSvgGetRequest(request, url)) {
    return addCorsHeaders(await handleGetBadge(env, url), origin);
  }
  if (isGetPath(request, url, '/api/regional-latency')) {
    return addCorsHeaders(await handleGetRegionalLatency(env, url), origin);
  }
  return null;
}

async function handleServiceWorkerRequest(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: {
        Allow: 'GET, HEAD',
        'Cache-Control': 'no-cache',
      },
    });
  }
  if (!env.ASSETS) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'Cache-Control': 'no-cache' },
    });
  }

  const assetResponse = await env.ASSETS.fetch(request);
  const contentType = assetResponse.headers.get('Content-Type') || '';
  if (!assetResponse.ok || contentType.toLowerCase().includes('text/html')) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'Cache-Control': 'no-cache' },
    });
  }

  const headers = new Headers(assetResponse.headers);
  headers.set('Content-Type', 'application/javascript; charset=utf-8');
  headers.set('Cache-Control', 'no-cache');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
}

async function routeRequest(reqCtx: RequestContext): Promise<Response> {
  const { request, url, env, origin } = reqCtx;
  // MCP discovery endpoints (SEP-1649 Server Card & SEP-1960 Manifest)
  // Handled before global OPTIONS and static asset/SPA fallbacks so CORS,
  // Allow, nosniff, and Cache-Control headers stay exact.
  if (url.pathname === MCP_SERVER_CARD_PATH) {
    return handleMcpServerCardRequest(request);
  }
  if (url.pathname === MCP_MANIFEST_PATH) {
    return handleMcpManifestRequest(request);
  }
  if (url.pathname === '/sw.js') {
    return handleServiceWorkerRequest(request, env);
  }
  if (request.method === 'OPTIONS') {
    return buildCorsPreflightResponse(url, origin);
  }

  const apiResponse = await routeApiRequest(reqCtx);
  if (apiResponse) {
    return apiResponse;
  }

  if (env.ASSETS) {
    return env.ASSETS.fetch(request);
  }
  return new Response('Not Found', { status: 404 });
}

function resolveScheduledTimeMs(controller: ScheduledController): number {
  const value = controller?.scheduledTime;
  return typeof value === 'number' && Number.isFinite(value) ? value : Date.now();
}

async function collectScheduledOutages(
  env: Env,
  nowMs: number,
): Promise<{ combined: OutageDto[]; provider: string }> {
  const [feedsOutcome, probesOutcome] = await Promise.allSettled([
    fetchLiveOutagesForIngestion(env),
    fetchCustomProbes(env.CUSTOM_PROBES_JSON, nowMs),
  ]);
  const result = feedsOutcome.status === 'fulfilled' ? feedsOutcome.value : null;
  const customProbes = probesOutcome.status === 'fulfilled' ? probesOutcome.value : [];
  if (probesOutcome.status === 'rejected') {
    console.warn('Scheduled custom probes failed:', probesOutcome.reason);
  }
  return {
    combined: [...(result?.outages ?? []), ...customProbes],
    provider: result?.provider ?? 'custom',
  };
}

async function loadPreviousStatusesSafely(
  db: D1Database,
): Promise<Map<string, ServiceStatus> | null> {
  try {
    return await loadLatestStatusesMap(db);
  } catch (err) {
    console.error('Failed to load prior statuses for alerting:', err);
    Sentry.captureException(err);
    return null;
  }
}

async function dispatchAlertsSafely(params: {
  db: D1Database;
  previousStatuses: Map<string, ServiceStatus>;
  combined: OutageDto[];
  provider: string;
  alertConfig: AlertWebhookConfig;
  nowMs: number;
}): Promise<void> {
  try {
    await processAlertTransitions(
      params.db,
      params.previousStatuses,
      params.combined,
      params.provider,
      params.alertConfig,
      params.nowMs,
    );
  } catch (alertErr) {
    console.error('Alert webhook processing failed (cron continues):', alertErr);
    Sentry.captureException(alertErr);
  }
}

async function runGlobalpingSafely(db: D1Database, env: Env, nowMs: number): Promise<void> {
  try {
    await runScheduledGlobalpingBatch(db, {
      apiToken: env.GLOBALPING_API_TOKEN,
      scheduledTimeMs: nowMs,
    });
  } catch (gpErr) {
    console.warn('Scheduled Globalping batch failed (cron continues):', gpErr);
  }
}

async function runScheduledIngestion(
  controller: ScheduledController,
  env: Env,
  db: D1Database,
): Promise<void> {
  try {
    const nowMs = resolveScheduledTimeMs(controller);
    const { combined, provider } = await collectScheduledOutages(env, nowMs);
    if (combined.length === 0) {
      console.warn('Scheduled history ingestion skipped: no live outages returned.');
      return;
    }

    const alertConfig = resolveAlertConfig(env);
    const alertsEnabled = hasConfiguredWebhook(alertConfig);
    const previousStatuses = alertsEnabled ? await loadPreviousStatusesSafely(db) : null;

    await recordOutageSnapshots(db, combined, provider, nowMs);
    if (alertsEnabled && previousStatuses) {
      await dispatchAlertsSafely({
        db,
        previousStatuses,
        combined,
        provider,
        alertConfig,
        nowMs,
      });
    }
    await runGlobalpingSafely(db, env, nowMs);
  } catch (err) {
    console.error('Scheduled history ingestion failed:', err);
    Sentry.captureException(err);
  }
}

function addCorsHeaders(response: Response, origin: string, options?: { mcp?: boolean }): Response {
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set(
    'Access-Control-Allow-Methods',
    options?.mcp ? 'GET, POST, DELETE, OPTIONS' : 'GET, POST, OPTIONS',
  );
  headers.set(
    'Access-Control-Allow-Headers',
    options?.mcp
      ? 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version'
      : 'Content-Type, Authorization',
  );
  headers.set(
    'Access-Control-Expose-Headers',
    'X-sYntinel-Mode, X-sYntinel-Provider, X-sYntinel-History-Mode',
  );

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function getDefaultCache(): Cache | null {
  if (typeof caches !== 'undefined' && 'default' in caches) {
    return (caches as unknown as { default: Cache }).default;
  }
  return null;
}

async function matchCacheEntry(
  cache: Cache | null,
  cacheKey: Request,
  label: string,
): Promise<Response | undefined> {
  if (!cache) {
    return undefined;
  }
  try {
    return await cache.match(cacheKey);
  } catch (err) {
    console.warn(`${label} cache.match failed:`, err);
    return undefined;
  }
}

interface CacheWriteParams {
  cache: Cache | null;
  cacheKey: Request;
  response: Response;
  ctx: ExecutionContext;
  label: string;
}

function storeCacheEntry(params: CacheWriteParams): void {
  const { cache, cacheKey, response, ctx, label } = params;
  if (!cache) {
    return;
  }
  try {
    const putPromise = cache.put(cacheKey, response).catch((err) => {
      console.warn(`${label} cache.put failed:`, err);
    });
    runInBackground(ctx, putPromise);
  } catch (err) {
    console.warn(`${label} cache.put failed:`, err);
  }
}

function shouldCheckWarmSeed(env: Env, now = Date.now()): boolean {
  if (!env.DB) {
    return false;
  }
  return !(lastWarmSeedCheckAt > 0 && now - lastWarmSeedCheckAt < WARM_SEED_CHECK_INTERVAL_MS);
}

function isSnapshotFresh(latest: number | null, now: number): boolean {
  return latest !== null && now - latest < WARM_SEED_MIN_AGE_MS;
}

function isSeedablePayload(payload: OutageBatch | null): payload is OutageBatch {
  return Boolean(payload && payload.provider !== 'simulated' && payload.outages.length > 0);
}

async function runWarmSeedTask(
  db: D1Database,
  now: number,
  loadOutages: () => Promise<OutageBatch | null>,
  onCleanup?: () => void | Promise<void>,
): Promise<void> {
  try {
    const latest = await getLatestSnapshotTimestamp(db);
    if (isSnapshotFresh(latest, now)) {
      return;
    }
    const payload = await loadOutages();
    if (!isSeedablePayload(payload)) {
      return;
    }
    await recordOutageSnapshots(db, payload.outages, payload.provider, now);
  } catch (err) {
    console.error('Cold-start D1 warm-seed failed:', err);
  } finally {
    try {
      await onCleanup?.();
    } catch {
      // Ignore cleanup errors so ctx.waitUntil never rejects.
    }
  }
}

function scheduleWarmSeed(
  env: Env,
  ctx: ExecutionContext,
  loadOutages: () => Promise<OutageBatch | null>,
  onCleanup?: () => void | Promise<void>,
): void {
  const now = Date.now();
  if (!shouldCheckWarmSeed(env, now) || !env.DB) {
    void Promise.resolve(onCleanup?.()).catch(() => {});
    return;
  }
  lastWarmSeedCheckAt = now;
  runInBackground(ctx, runWarmSeedTask(env.DB, now, loadOutages, onCleanup));
}

function isCacheEntryStale(response: Response, nowMs = Date.now()): boolean {
  const cachedAtRaw = response.headers.get(CACHED_AT_HEADER);
  if (!cachedAtRaw) {
    return true;
  }
  const cachedAt = Number(cachedAtRaw);
  if (!Number.isFinite(cachedAt)) {
    return true;
  }
  return nowMs - cachedAt > PUBLIC_FEEDS_CACHE_TTL_SECONDS * 1000;
}

function buildPublicFeedsCacheResponse(body: string, nowMs = Date.now()): Response {
  return new Response(body, {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${PUBLIC_FEEDS_STALE_TTL_SECONDS}`,
      [CACHED_AT_HEADER]: String(nowMs),
      'X-sYntinel-Mode': 'live',
      'X-sYntinel-Provider': 'public-feeds',
    },
  });
}

function buildPublicFeedsClientResponse(body: string): Response {
  return new Response(body, {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': PUBLIC_FEEDS_CLIENT_CACHE_CONTROL,
      'X-sYntinel-Mode': 'live',
      'X-sYntinel-Provider': 'public-feeds',
    },
  });
}

function toPublicFeedsClientResponse(response: Response): Response {
  if (
    !response.headers.has(CACHED_AT_HEADER) &&
    response.headers.get('Cache-Control') === PUBLIC_FEEDS_CLIENT_CACHE_CONTROL
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', PUBLIC_FEEDS_CLIENT_CACHE_CONTROL);
  headers.delete(CACHED_AT_HEADER);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function schedulePublicFeedsRefresh(
  cache: Cache | null,
  cacheKey: Request,
  ctx: ExecutionContext,
): void {
  if (!cache || publicFeedsRefreshInFlight) {
    return;
  }
  const task = (async () => {
    try {
      const outages = await fetchPublicFeeds();
      await cache.put(cacheKey, buildPublicFeedsCacheResponse(JSON.stringify(outages)));
    } catch (err) {
      console.warn('Public feeds background refresh failed:', err);
    } finally {
      publicFeedsRefreshInFlight = null;
    }
  })();
  publicFeedsRefreshInFlight = task;
  runInBackground(ctx, task);
}

async function fetchCachedPublicFeeds(
  ctx: ExecutionContext,
): Promise<{ response: Response; outages: OutageDto[] | null }> {
  const cache = getDefaultCache();
  const cacheKey = new Request(PUBLIC_FEEDS_CACHE_URL, { method: 'GET' });
  const cached = await matchCacheEntry(cache, cacheKey, 'Public feeds');
  if (cached) {
    if (isCacheEntryStale(cached)) {
      schedulePublicFeedsRefresh(cache, cacheKey, ctx);
    }
    return { response: cached, outages: null };
  }

  const outages = await fetchPublicFeeds();
  const body = JSON.stringify(outages);
  storeCacheEntry({
    cache,
    cacheKey,
    response: buildPublicFeedsCacheResponse(body),
    ctx,
    label: 'Public feeds',
  });
  return { response: buildPublicFeedsClientResponse(body), outages };
}

function buildJsonResponse(
  outages: OutageDto[],
  mode: 'live' | 'simulated',
  provider: string,
  maxAgeSeconds = 10,
): Response {
  return new Response(JSON.stringify(outages), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${maxAgeSeconds}`,
      'X-sYntinel-Mode': mode,
      'X-sYntinel-Provider': provider,
    },
  });
}

function buildHistoryJsonResponse(payload: ServiceHistoryResponseDto): Response {
  return new Response(JSON.stringify(payload), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${HISTORY_CACHE_TTL_SECONDS}`,
      'X-sYntinel-History-Mode': payload.mode,
    },
  });
}

async function tryFetchProviderBatch(
  provider: string,
  fetcher: () => Promise<OutageDto[]>,
  failureMessage: string,
): Promise<OutageBatch | null> {
  try {
    return { outages: await fetcher(), provider };
  } catch (err) {
    console.error(failureMessage, err);
    return null;
  }
}

async function fetchLiveOutagesForIngestion(env: Env): Promise<OutageBatch | null> {
  const credentials = resolveMonitoringCredentials(env);
  const attempts: Array<() => Promise<OutageBatch | null>> = [];

  if (credentials.pingdom) {
    const apiKey = credentials.pingdom;
    attempts.push(() =>
      tryFetchProviderBatch(
        'pingdom',
        () => fetchPingdomOutages(apiKey),
        'Failed to fetch Pingdom outages for history ingestion, falling back:',
      ),
    );
  }
  if (credentials.statusGator) {
    const apiKey = credentials.statusGator;
    attempts.push(() =>
      tryFetchProviderBatch(
        'statusgator',
        () => fetchStatusGatorOutages(apiKey),
        'Failed to fetch StatusGator outages for history ingestion, falling back to public feeds:',
      ),
    );
  }
  attempts.push(() =>
    tryFetchProviderBatch(
      'public-feeds',
      fetchPublicFeeds,
      'Failed to fetch public feeds for history ingestion:',
    ),
  );

  for (const attempt of attempts) {
    const batch = await attempt();
    if (batch) {
      return batch;
    }
  }
  return null;
}

function buildUnknownBadgeResponse(
  customLabel: string | null,
  fallbackLabel: string,
  style: ReturnType<typeof normalizeBadgeStyle>,
): Response {
  const svg = renderStatusBadgeSvg({
    label: sanitizeBadgeLabel(customLabel, fallbackLabel),
    status: 'unknown',
    message: 'unknown',
    style,
  });
  return buildBadgeResponse(svg);
}

function decodeBadgeServiceId(rawSlug: string): string | null {
  try {
    return decodeURIComponent(rawSlug).trim() || null;
  } catch {
    return null;
  }
}

async function handleGetBadge(env: Env, url: URL): Promise<Response> {
  const rawSlug = url.pathname.slice('/api/badge/'.length, -'.svg'.length);
  const style = normalizeBadgeStyle(url.searchParams.get('style'));
  const customLabel = url.searchParams.get('label');
  const serviceId = decodeBadgeServiceId(rawSlug);
  if (!serviceId) {
    return buildUnknownBadgeResponse(customLabel, 'syntinel', style);
  }

  try {
    const badge = await queryBadgeData(env.DB, serviceId);
    const svg = renderStatusBadgeSvg({
      label: sanitizeBadgeLabel(customLabel, badge.label),
      status: badge.status,
      message: badge.message,
      style,
    });
    return buildBadgeResponse(svg);
  } catch (err) {
    console.error('Failed to query badge status from D1:', err);
    const fallbackLabel = serviceId.toLowerCase() === 'global' ? 'syntinel' : serviceId;
    return buildUnknownBadgeResponse(customLabel, fallbackLabel, style);
  }
}

function buildRegionalLatencyResponse(mode: string, metrics: unknown[]): Response {
  return new Response(JSON.stringify({ mode, metrics }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' },
  });
}

async function handleGetRegionalLatency(env: Env, url: URL): Promise<Response> {
  const serviceId = url.searchParams.get('service')?.trim() || null;
  if (!env.DB) {
    return buildRegionalLatencyResponse('unavailable', []);
  }
  try {
    const metrics = await queryRegionalProbeMetrics(env.DB, serviceId);
    return buildRegionalLatencyResponse(metrics.length > 0 ? 'live' : 'empty', metrics);
  } catch (err) {
    console.warn('Failed to query regional probe metrics:', err);
    return buildRegionalLatencyResponse('unavailable', []);
  }
}

function parseHistoryHours(url: URL): number {
  const rawHours = url.searchParams.get('hours');
  const parsed = rawHours !== null && rawHours.trim() !== '' ? Number(rawHours) : undefined;
  return clampHistoryHours(parsed);
}

async function attachRegionalLatency(
  db: D1Database,
  history: ServiceHistoryResponseDto,
  serviceId: string | null,
): Promise<void> {
  try {
    const regionalLatency = await queryRegionalProbeMetrics(db, serviceId);
    if (regionalLatency.length > 0) {
      history.regionalLatency = regionalLatency;
    }
  } catch (err) {
    console.warn('Regional latency lookup unavailable, falling back to feed TTFB:', err);
  }
}

async function handleGetHistory(env: Env, url: URL): Promise<Response> {
  const simulateParam = url.searchParams.get('simulate') || 'none';
  const serviceId = url.searchParams.get('service')?.trim() || null;
  const hours = parseHistoryHours(url);

  if (simulateParam !== 'none' || !env.DB) {
    return buildHistoryJsonResponse(createSimulatedHistoryResponse({ serviceId, hours }));
  }

  try {
    const history = await queryServiceHistory(env.DB, { serviceId, hours });
    await attachRegionalLatency(env.DB, history, serviceId);
    return buildHistoryJsonResponse(history);
  } catch (err) {
    console.error('Failed to query service history from D1, falling back to simulated mode:', err);
    return buildHistoryJsonResponse(createSimulatedHistoryResponse({ serviceId, hours }));
  }
}

async function readCachedProbes(cached: Response | undefined): Promise<OutageDto[] | null> {
  if (!cached) {
    return null;
  }
  try {
    const parsed = (await cached.json()) as OutageDto[];
    return Array.isArray(parsed) ? parsed : null;
  } catch (err) {
    console.warn('Custom probes cache.match failed:', err);
    return null;
  }
}

function buildCustomProbesCacheResponse(probes: OutageDto[], nowMs = Date.now()): Response {
  return new Response(JSON.stringify(probes), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${PUBLIC_FEEDS_STALE_TTL_SECONDS}`,
      [CACHED_AT_HEADER]: String(nowMs),
    },
  });
}

function scheduleCustomProbesRefresh(
  cache: Cache | null,
  cacheKey: Request,
  rawConfig: string | undefined,
  ctx: ExecutionContext,
): void {
  if (!cache || customProbesRefreshInFlight) {
    return;
  }
  const task = (async () => {
    try {
      const probes = await fetchCustomProbes(rawConfig);
      if (probes.length > 0) {
        await cache.put(cacheKey, buildCustomProbesCacheResponse(probes));
      }
    } catch (err) {
      console.warn('Custom probes background refresh failed:', err);
    } finally {
      customProbesRefreshInFlight = null;
    }
  })();
  customProbesRefreshInFlight = task;
  runInBackground(ctx, task);
}

async function fetchCachedCustomProbes(env: Env, ctx: ExecutionContext): Promise<OutageDto[]> {
  if (!env.CUSTOM_PROBES_JSON?.trim()) {
    return [];
  }
  const cache = getDefaultCache();
  const cacheKey = new Request(CUSTOM_PROBES_CACHE_URL, { method: 'GET' });
  const cached = await matchCacheEntry(cache, cacheKey, 'Custom probes');
  const stale = cached ? isCacheEntryStale(cached) : false;
  const cachedProbes = await readCachedProbes(cached);
  if (cachedProbes) {
    if (stale) {
      scheduleCustomProbesRefresh(cache, cacheKey, env.CUSTOM_PROBES_JSON, ctx);
    }
    return cachedProbes;
  }

  const probes = await fetchCustomProbes(env.CUSTOM_PROBES_JSON);
  if (probes.length > 0) {
    storeCacheEntry({
      cache,
      cacheKey,
      response: buildCustomProbesCacheResponse(probes),
      ctx,
      label: 'Custom probes',
    });
  }
  return probes;
}

function mergeCustomProbesIntoResponse(
  response: Response,
  customProbes: OutageDto[],
): Response | Promise<Response> {
  if (customProbes.length === 0) {
    return response;
  }
  return (async () => {
    const existing = (await response.json()) as OutageDto[];
    const merged = [...(Array.isArray(existing) ? existing : []), ...customProbes];
    return new Response(JSON.stringify(merged), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  })();
}

async function tryPaidMonitoringProvider(params: {
  provider: 'pingdom' | 'statusgator';
  fetcher: () => Promise<OutageDto[]>;
  customProbesPromise: Promise<OutageDto[]>;
  env: Env;
  ctx: ExecutionContext;
  failureMessage: string;
}): Promise<Response | null> {
  try {
    const [outages, customProbes] = await Promise.all([
      params.fetcher(),
      params.customProbesPromise,
    ]);
    const combined = [...outages, ...customProbes];
    if (combined.length > 0) {
      scheduleWarmSeed(params.env, params.ctx, async () => ({
        outages: combined,
        provider: params.provider,
      }));
    }
    return buildJsonResponse(combined, 'live', params.provider);
  } catch (err) {
    console.error(params.failureMessage, err);
    return null;
  }
}

async function tryConfiguredMonitoringProviders(
  env: Env,
  ctx: ExecutionContext,
  customProbesPromise: Promise<OutageDto[]>,
): Promise<Response | null> {
  const credentials = resolveMonitoringCredentials(env);
  if (credentials.pingdom) {
    const pingdomRes = await tryPaidMonitoringProvider({
      provider: 'pingdom',
      fetcher: () => fetchPingdomOutages(credentials.pingdom!),
      customProbesPromise,
      env,
      ctx,
      failureMessage: 'Failed to fetch Pingdom outages, falling back:',
    });
    if (pingdomRes) {
      return pingdomRes;
    }
  }
  if (credentials.statusGator) {
    return tryPaidMonitoringProvider({
      provider: 'statusgator',
      fetcher: () => fetchStatusGatorOutages(credentials.statusGator!),
      customProbesPromise,
      env,
      ctx,
      failureMessage: 'Failed to fetch StatusGator outages, falling back to public feeds:',
    });
  }
  return null;
}

interface PublicFeedsWarmSeedParams {
  env: Env;
  ctx: ExecutionContext;
  response: Response;
  outages: OutageDto[] | null;
  customProbes: OutageDto[];
}

function scheduleWarmSeedFromCachedResponse(
  params: PublicFeedsWarmSeedParams,
  provider: string,
): void {
  if (!shouldCheckWarmSeed(params.env)) {
    return;
  }
  let consumed = false;
  const cloned = params.response.clone();
  scheduleWarmSeed(
    params.env,
    params.ctx,
    async () => {
      consumed = true;
      const parsed = (await cloned.json()) as OutageDto[];
      if (!Array.isArray(parsed) || parsed.length === 0) {
        return null;
      }
      return { outages: [...parsed, ...params.customProbes], provider };
    },
    () => (!consumed ? cloned.body?.cancel() : undefined),
  );
}

function schedulePublicFeedsWarmSeed(params: PublicFeedsWarmSeedParams): void {
  const provider = params.response.headers.get('X-sYntinel-Provider') || 'public-feeds';
  if (provider === 'simulated') {
    return;
  }
  if (!params.outages) {
    scheduleWarmSeedFromCachedResponse(params, provider);
    return;
  }
  const combined = [...params.outages, ...params.customProbes];
  if (combined.length > 0) {
    scheduleWarmSeed(params.env, params.ctx, async () => ({ outages: combined, provider }));
  }
}

async function handleGetOutages(
  env: Env,
  simulateParam: string,
  ctx: ExecutionContext,
): Promise<Response> {
  // 1. Explicit disaster simulation override takes top precedence
  if (simulateParam !== 'none') {
    return buildJsonResponse(generateSimulatedOutages(simulateParam), 'simulated', 'simulated');
  }

  const customProbesPromise = fetchCachedCustomProbes(env, ctx).catch((err) => {
    console.warn('Custom probes fetch failed:', err);
    return [] as OutageDto[];
  });

  // 2. Paid monitoring providers if credentials are configured
  const paidResponse = await tryConfiguredMonitoringProviders(env, ctx, customProbesPromise);
  if (paidResponse) {
    return paidResponse;
  }

  // 3. Free live public feeds (Statuspage v2 + GCP Status + IODA), edge-cached for 60s
  try {
    const [{ response, outages }, customProbes] = await Promise.all([
      fetchCachedPublicFeeds(ctx),
      customProbesPromise,
    ]);
    schedulePublicFeedsWarmSeed({ env, ctx, response, outages, customProbes });
    const merged = await mergeCustomProbesIntoResponse(response, customProbes);
    return toPublicFeedsClientResponse(merged);
  } catch (err) {
    console.error('Failed to fetch public feeds, falling back to simulation:', err);
    return buildJsonResponse(generateSimulatedOutages('none'), 'simulated', 'simulated');
  }
}

function resolveGeolocation(name: string, options: GeolocationOptions) {
  const matched = geolocateFromText(name);
  if (!matched) {
    return applyJitter(options.fallbackLat, options.fallbackLng, options.fallbackRadiusKm);
  }
  return applyJitter(matched.latitude, matched.longitude, options.matchRadiusKm);
}

function normalizePingdomStatus(rawStatus: string): 'down' | 'degraded' | 'up' {
  if (rawStatus === 'down') return 'down';
  if (rawStatus === 'unconfirmed') return 'degraded';
  return 'up';
}

function formatPingdomDescription(check: any, status: 'down' | 'degraded' | 'up'): string {
  if (status === 'up') {
    return OPERATIONAL_DESCRIPTION;
  }
  return `Pingdom check reported ${check.status.toUpperCase()}. Target: ${check.hostname || 'N/A'}.`;
}

function defaultPingdomLatency(status: 'down' | 'degraded' | 'up'): number {
  if (status === 'down') return 5000;
  return status === 'degraded' ? 800 : 75;
}

function mapPingdomCheck(check: any): OutageDto | null {
  if (check.status === 'paused') {
    return null;
  }
  const name = check.name || 'Unknown Site';
  const loc = resolveGeolocation(name, {
    fallbackLat: 37.0902,
    fallbackLng: -95.7129,
    fallbackRadiusKm: 1000,
    matchRadiusKm: 20,
  });
  const logo = getLogoForName(name);
  const status = normalizePingdomStatus(check.status);

  return {
    id: `pingdom-${check.id}`,
    title: name,
    description: formatPingdomDescription(check, status),
    link: 'https://my.pingdom.com/',
    thumbnail: getThumbnailUrl(logo, statusToColor(status)),
    latencyMs: check.lastresponsetime || defaultPingdomLatency(status),
    latitude: loc.latitude,
    longitude: loc.longitude,
    uncertaintyKm: loc.uncertaintyKm,
    platform: 'pingdom',
    status,
    service: logo,
    timestamp: check.laststatuschangetime ? check.laststatuschangetime * 1000 : Date.now(),
  };
}

async function fetchPingdomOutages(apiKey: string): Promise<OutageDto[]> {
  const res = await fetch('https://api.pingdom.com/api/3.1/checks', {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) {
    throw new Error(`Pingdom returned HTTP ${res.status}`);
  }

  const data = (await res.json()) as any;
  const checks: any[] = data.checks || [];
  return checks.map(mapPingdomCheck).filter((item): item is OutageDto => item !== null);
}

async function fetchStatusGatorBoardMonitors(
  headers: Record<string, string>,
  boardId: string,
): Promise<any[]> {
  try {
    const res = await fetch(
      `${STATUSGATOR_BASE_URL}/boards/${encodeURIComponent(boardId)}/monitors`,
      { headers },
    );
    if (!res.ok) {
      console.warn(`StatusGator monitors API for board ${boardId} returned HTTP ${res.status}`);
      return [];
    }
    const json = (await res.json()) as any;
    return Array.isArray(json?.data) ? json.data : [];
  } catch (err) {
    console.warn(`Failed to fetch StatusGator monitors for board ${boardId}:`, err);
    return [];
  }
}

function deduplicateMonitorsById(rawMonitors: any[]): any[] {
  const seenIds = new Set<string>();
  const monitors: any[] = [];
  for (const item of rawMonitors) {
    const id = item?.id;
    if (!id || seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);
    monitors.push(item);
  }
  return monitors;
}

function normalizeStatusGatorStatus(rawStatus: string): 'down' | 'degraded' | 'up' {
  if (rawStatus === 'down') return 'down';
  if (rawStatus === 'warn' || rawStatus === 'maintenance') return 'degraded';
  return 'up';
}

function resolveStatusGatorDescription(monitor: any, status: string, rawStatus: string): string {
  return (
    firstNonEmpty(
      monitor.last_details,
      monitor.last_message,
      monitor.description,
      monitor.attributes?.description,
    ) ??
    (status === 'up'
      ? OPERATIONAL_DESCRIPTION
      : `StatusGator monitor reported service as ${rawStatus.toUpperCase()}.`)
  );
}

function resolveStatusGatorTimestamp(monitor: any): number {
  const rawTimestamp =
    firstNonEmpty(monitor.updated_at, monitor.checked_at, monitor.attributes?.updated_at) ??
    new Date().toISOString();
  return Date.parse(rawTimestamp) || Date.now();
}

function mapStatusGatorMonitor(monitor: any): OutageDto {
  const serviceName =
    firstNonEmpty(monitor.display_name, monitor.name, monitor.attributes?.name) ?? 'Service';
  const rawStatus = (
    firstNonEmpty(monitor.filtered_status, monitor.unfiltered_status, monitor.attributes?.status) ??
    'up'
  ).toLowerCase();
  const status = normalizeStatusGatorStatus(rawStatus);
  const logo = getLogoForName(serviceName);
  const loc = resolveGeolocation(serviceName, {
    fallbackLat: 37.7749,
    fallbackLng: -122.4194,
    fallbackRadiusKm: 1200,
    matchRadiusKm: 50,
  });
  const latency = status === 'down' ? 4500 : status === 'degraded' ? 1200 : 75;

  return {
    id: `statusgator-${monitor.id}`,
    title: serviceName,
    description: resolveStatusGatorDescription(monitor, status, rawStatus),
    link:
      firstNonEmpty(monitor.home_url, monitor.url, monitor.attributes?.home_url) ??
      'https://statusgator.com',
    thumbnail: monitor.icon_url || getThumbnailUrl(logo, statusToColor(status)),
    latencyMs: latency,
    latitude: loc.latitude,
    longitude: loc.longitude,
    uncertaintyKm: loc.uncertaintyKm ?? 200,
    platform: 'statusgator',
    status,
    service: logo,
    timestamp: resolveStatusGatorTimestamp(monitor),
  };
}

async function fetchStatusGatorOutages(apiKey: string): Promise<OutageDto[]> {
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  };
  const boardsRes = await fetch(`${STATUSGATOR_BASE_URL}/boards`, { headers });
  if (!boardsRes.ok) {
    throw new Error(`StatusGator boards API returned HTTP ${boardsRes.status}`);
  }

  const boardsData = (await boardsRes.json()) as any;
  const boards: any[] = Array.isArray(boardsData?.data) ? boardsData.data : [];
  const monitorArrays = await Promise.all(
    boards.map((board: any) => fetchStatusGatorBoardMonitors(headers, board.id)),
  );
  return deduplicateMonitorsById(monitorArrays.flat()).map(mapStatusGatorMonitor);
}

interface SimulatedState {
  status: 'up' | 'degraded' | 'down';
  latency: number;
  desc: string;
}

function simulateSolarFlare(seed: number, index: number): SimulatedState {
  return {
    status: 'down',
    latency: 5500 + Math.floor((seed * (index + 1)) % 3000),
    desc: 'Solar storm magnetic interference. Global uplink carrier signal lost.',
  };
}

function simulateGlobalDns(item: MockService, seed: number, index: number): SimulatedState {
  if (item.service === 'cloudflare' || item.service === 'aws') {
    return {
      status: 'down',
      latency: 4800 + Math.floor((seed * (index + 2)) % 1500),
      desc: 'Recursive DNS queries timing out. Root nameservers unreachable.',
    };
  }
  return {
    status: 'degraded',
    latency: 1200 + Math.floor((seed * (index + 1)) % 800),
    desc: 'Connection degraded. Domain names resolving slowly via fallback gateways.',
  };
}

function simulateAwsCollapse(
  item: MockService,
  seed: number,
  index: number,
): SimulatedState | null {
  if (!AWS_COLLAPSE_SERVICES.has(item.service)) {
    return null;
  }
  const isAws = item.service === 'aws';
  return {
    status: isAws ? 'down' : 'degraded',
    latency: (isAws ? 4200 : 2200) + Math.floor((seed * (index + 4)) % 1000),
    desc: isAws
      ? 'EBS Storage Volume degraded performance. EC2 API unavailable.'
      : 'Degraded network connectivity. Downstream hosting provider AWS experiencing issues.',
  };
}

function simulateDefaultState(seed: number, index: number): SimulatedState {
  if ((seed + index * 7) % 11 === 0) {
    return {
      status: 'down',
      latency: 3000 + Math.floor((seed * 19) % 2500),
      desc: 'Connection timeout: Server failed to respond within 3000ms. Tested from geo-probe.',
    };
  }
  if ((seed + index * 3) % 7 === 0) {
    return {
      status: 'degraded',
      latency: 600 + Math.floor((seed * 13) % 900),
      desc: 'Response times elevated: Server response is significantly slower than 200ms baseline.',
    };
  }
  return {
    status: 'up',
    latency: 40 + Math.floor((seed * (index + 3)) % 80),
    desc: OPERATIONAL_DESCRIPTION,
  };
}

function resolveSimulatedState(
  disaster: string,
  item: MockService,
  seed: number,
  index: number,
): SimulatedState {
  if (disaster === 'solar-flare') return simulateSolarFlare(seed, index);
  if (disaster === 'global-dns') return simulateGlobalDns(item, seed, index);
  if (disaster === 'aws-collapse') {
    return (
      simulateAwsCollapse(item, seed, index) ?? {
        status: 'up',
        latency: 40 + Math.floor((seed * (index + 3)) % 80),
        desc: OPERATIONAL_DESCRIPTION,
      }
    );
  }
  return simulateDefaultState(seed, index);
}

function generateSimulatedOutages(disaster: string): OutageDto[] {
  const seed = Math.floor(Date.now() / 60000); // 1-minute seed rotation
  const timestamp = Date.now() - (seed % 10) * 1000 * 60;

  return MOCK_SERVICES.map((item, index) => {
    const state = resolveSimulatedState(disaster, item, seed, index);
    const jittered = applyJitter(item.baseLat, item.baseLng, 80);
    const color =
      state.status === 'down' ? 'EF4444' : state.status === 'degraded' ? 'F59E0B' : '10B981';

    return {
      id: `simulated-${item.id}`,
      title: item.name,
      description: state.desc,
      link: item.link,
      thumbnail: getThumbnailUrl(item.logo, color),
      latencyMs: state.latency,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      uncertaintyKm: 80,
      platform: 'simulated',
      status: state.status,
      service: item.service,
      timestamp,
    };
  });
}
