import * as Sentry from '@sentry/cloudflare';
import type { OutageDto } from './app/outage.models';
import {
  geolocateFromText,
  applyJitter,
} from './geolocation';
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
import type { ServiceHistoryResponseDto } from './app/history.models';
import {
  RESTRICTIVE_DATA_COLLECTION,
  scrubBreadcrumb,
  scrubEvent,
  scrubSpan,
} from './sentry-scrub';

export type { OutageDto } from './app/outage.models';

const PUBLIC_FEEDS_CACHE_URL = 'https://syntinel.internal/api/outages/public-feeds';
const PUBLIC_FEEDS_CACHE_TTL_SECONDS = 60;
const HISTORY_CACHE_TTL_SECONDS = 60;
const WARM_SEED_CHECK_INTERVAL_MS = 60 * 1000;
const WARM_SEED_MIN_AGE_MS = 5 * 60 * 1000;

let lastWarmSeedCheckAt = 0;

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

function resolveMonitoringCredentials(env: Env): {
  pingdom?: string;
  statusGator?: string;
} {
  return {
    pingdom: env.PINGDOM_API_KEY?.trim() || env.PINGDOM_API_TOKEN?.trim() || undefined,
    statusGator:
      env.STATUSGATOR_API_KEY?.trim() || env.STATUSGATOR_API_TOKEN?.trim() || undefined,
  };
}

const MOCK_SERVICES = [
  { id: 'github', name: 'GitHub', service: 'github', baseLat: 37.7749, baseLng: -122.4194, link: 'https://www.githubstatus.com', logo: 'github' },
  { id: 'slack', name: 'Slack', service: 'slack', baseLat: 51.5074, baseLng: -0.1278, link: 'https://status.slack.com', logo: 'slack' },
  { id: 'aws-us-east', name: 'AWS us-east-1', service: 'aws', baseLat: 38.0336, baseLng: -78.5080, link: 'https://health.aws.amazon.com', logo: 'amazonaws' },
  { id: 'aws-eu-west', name: 'AWS eu-west-1', service: 'aws', baseLat: 53.3498, baseLng: -6.2603, link: 'https://health.aws.amazon.com', logo: 'amazonaws' },
  { id: 'aws-ap-ne', name: 'AWS ap-northeast-1', service: 'aws', baseLat: 35.6762, baseLng: 139.6503, link: 'https://health.aws.amazon.com', logo: 'amazonaws' },
  { id: 'cloudflare-frankfurt', name: 'Cloudflare (FRA)', service: 'cloudflare', baseLat: 50.1109, baseLng: 8.6821, link: 'https://www.cloudflarestatus.com', logo: 'cloudflare' },
  { id: 'cloudflare-tokyo', name: 'Cloudflare (NRT)', service: 'cloudflare', baseLat: 35.7720, baseLng: 140.3929, link: 'https://www.cloudflarestatus.com', logo: 'cloudflare' },
  { id: 'openai', name: 'OpenAI API', service: 'openai', baseLat: 37.7624, baseLng: -122.4348, link: 'https://status.openai.com', logo: 'openai' },
  { id: 'zoom', name: 'Zoom Video', service: 'zoom', baseLat: 39.7392, baseLng: -104.9903, link: 'https://status.zoom.us', logo: 'zoom' },
  { id: 'vercel', name: 'Vercel Edge', service: 'vercel', baseLat: 52.5200, baseLng: 13.4050, link: 'https://www.vercel-status.com', logo: 'vercel' },
  { id: 'heroku', name: 'Heroku Cloud', service: 'heroku', baseLat: 44.0521, baseLng: -123.0868, link: 'https://status.heroku.com', logo: 'heroku' }
];

export default Sentry.withSentry(
  (env: Env) => ({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT,
    release: env.CF_VERSION_METADATA?.id,
    enabled: Boolean(env.SENTRY_DSN),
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

    // MCP discovery endpoints (SEP-1649 Server Card & SEP-1960 Manifest)
    // Handled before global OPTIONS and static asset/SPA fallbacks so CORS,
    // Allow, nosniff, and Cache-Control headers stay exact.
    if (url.pathname === MCP_SERVER_CARD_PATH) {
      return handleMcpServerCardRequest(request);
    }

    if (url.pathname === MCP_MANIFEST_PATH) {
      return handleMcpManifestRequest(request);
    }

    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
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

    // MCP Streamable HTTP endpoint (read-only)
    if (url.pathname === '/mcp') {
      const response = await handleMcpRequest(request, env.DB);
      return addCorsHeaders(response, origin, { mcp: true });
    }

    // API Routing
    if (url.pathname === '/api/outages') {
      const simulateParam = url.searchParams.get('simulate') || 'none';
      const response = await handleGetOutages(env, simulateParam, ctx);
      return addCorsHeaders(response, origin);
    }

    if (url.pathname === '/api/history' && request.method === 'GET') {
      const response = await handleGetHistory(env, url);
      return addCorsHeaders(response, origin);
    }

    if (url.pathname.startsWith('/api/badge/') && url.pathname.endsWith('.svg') && request.method === 'GET') {
      const response = await handleGetBadge(env, url);
      return addCorsHeaders(response, origin);
    }

    if (url.pathname === '/api/regional-latency' && request.method === 'GET') {
      const response = await handleGetRegionalLatency(env, url);
      return addCorsHeaders(response, origin);
    }

    // Serve static assets
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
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

    const db = env.DB;
    const ingestionTask = (async () => {
      try {
        const nowMs =
          typeof controller?.scheduledTime === 'number' && Number.isFinite(controller.scheduledTime)
            ? controller.scheduledTime
            : Date.now();
        const [feedsOutcome, probesOutcome] = await Promise.allSettled([
          fetchLiveOutagesForIngestion(env),
          fetchCustomProbes(env.CUSTOM_PROBES_JSON, nowMs),
        ]);
        const result = feedsOutcome.status === 'fulfilled' ? feedsOutcome.value : null;
        const customProbes = probesOutcome.status === 'fulfilled' ? probesOutcome.value : [];
        if (probesOutcome.status === 'rejected') {
          console.warn('Scheduled custom probes failed:', probesOutcome.reason);
        }
        const combined = [...(result?.outages ?? []), ...customProbes];
        if (combined.length === 0) {
          console.warn('Scheduled history ingestion skipped: no live outages returned.');
          return;
        }
        const provider = result?.provider ?? 'custom';
        const alertConfig = resolveAlertConfig(env);
        const alertsEnabled = hasConfiguredWebhook(alertConfig);
        const previousStatuses = alertsEnabled
          ? await loadLatestStatusesMap(db).catch((err) => {
              console.error('Failed to load prior statuses for alerting:', err);
              Sentry.captureException(err);
              return null;
            })
          : null;

        await recordOutageSnapshots(db, combined, provider, nowMs);
        if (alertsEnabled && previousStatuses) {
          try {
            await processAlertTransitions(
              db,
              previousStatuses,
              combined,
              provider,
              alertConfig,
              nowMs,
            );
          } catch (alertErr) {
            console.error('Alert webhook processing failed (cron continues):', alertErr);
            Sentry.captureException(alertErr);
          }
        }
        try {
          await runScheduledGlobalpingBatch(db, {
            apiToken: env.GLOBALPING_API_TOKEN,
            scheduledTimeMs: nowMs,
          });
        } catch (gpErr) {
          console.warn('Scheduled Globalping batch failed (cron continues):', gpErr);
        }
      } catch (err) {
        console.error('Scheduled history ingestion failed:', err);
        Sentry.captureException(err);
      }
    })();

    if (typeof ctx?.waitUntil === 'function') {
      ctx.waitUntil(ingestionTask);
    }
    await ingestionTask;
  },
  },
);

function addCorsHeaders(response: Response, origin: string, options?: { mcp?: boolean }): Response {
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', options?.mcp ? 'GET, POST, DELETE, OPTIONS' : 'GET, POST, OPTIONS');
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

function shouldCheckWarmSeed(env: Env, now = Date.now()): boolean {
  if (!env.DB) {
    return false;
  }
  return !(lastWarmSeedCheckAt > 0 && now - lastWarmSeedCheckAt < WARM_SEED_CHECK_INTERVAL_MS);
}

function scheduleWarmSeed(
  env: Env,
  ctx: ExecutionContext,
  loadOutages: () => Promise<{ outages: OutageDto[]; provider: string } | null>,
  onCleanup?: () => void | Promise<void>,
): void {
  const now = Date.now();
  if (!shouldCheckWarmSeed(env, now) || !env.DB) {
    void Promise.resolve(onCleanup?.()).catch(() => {});
    return;
  }
  lastWarmSeedCheckAt = now;
  const db = env.DB;

  const task = (async () => {
    try {
      const latest = await getLatestSnapshotTimestamp(db);
      if (latest !== null && now - latest < WARM_SEED_MIN_AGE_MS) {
        return;
      }
      const payload = await loadOutages();
      if (!payload || payload.provider === 'simulated' || payload.outages.length === 0) {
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
  })();

  if (typeof ctx?.waitUntil === 'function') {
    ctx.waitUntil(task);
  }
}

async function fetchCachedPublicFeeds(
  ctx: ExecutionContext,
): Promise<{ response: Response; outages: OutageDto[] | null }> {
  const cache = getDefaultCache();
  const cacheKey = new Request(PUBLIC_FEEDS_CACHE_URL, { method: 'GET' });

  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        return { response: cached, outages: null };
      }
    } catch (err) {
      console.warn('Public feeds cache.match failed:', err);
    }
  }

  const outages = await fetchPublicFeeds();
  const response = new Response(JSON.stringify(outages), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${PUBLIC_FEEDS_CACHE_TTL_SECONDS}`,
      'X-sYntinel-Mode': 'live',
      'X-sYntinel-Provider': 'public-feeds',
    },
  });

  if (cache) {
    try {
      const putPromise = cache.put(cacheKey, response.clone()).catch((err) => {
        console.warn('Public feeds cache.put failed:', err);
      });
      if (typeof ctx?.waitUntil === 'function') {
        ctx.waitUntil(putPromise);
      }
    } catch (err) {
      console.warn('Public feeds cache.put failed:', err);
    }
  }

  return { response, outages };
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

async function fetchLiveOutagesForIngestion(
  env: Env,
): Promise<{ outages: OutageDto[]; provider: string } | null> {
  const credentials = resolveMonitoringCredentials(env);
  if (credentials.pingdom) {
    try {
      const outages = await fetchPingdomOutages(credentials.pingdom);
      return { outages, provider: 'pingdom' };
    } catch (err) {
      console.error('Failed to fetch Pingdom outages for history ingestion, falling back:', err);
    }
  }
  if (credentials.statusGator) {
    try {
      const outages = await fetchStatusGatorOutages(credentials.statusGator);
      return { outages, provider: 'statusgator' };
    } catch (err) {
      console.error(
        'Failed to fetch StatusGator outages for history ingestion, falling back to public feeds:',
        err,
      );
    }
  }
  try {
    const outages = await fetchPublicFeeds();
    return { outages, provider: 'public-feeds' };
  } catch (err) {
    console.error('Failed to fetch public feeds for history ingestion:', err);
    return null;
  }
}

async function handleGetBadge(env: Env, url: URL): Promise<Response> {
  const rawSlug = url.pathname.slice('/api/badge/'.length, -'.svg'.length);
  const style = normalizeBadgeStyle(url.searchParams.get('style'));
  const customLabel = url.searchParams.get('label');

  let serviceId: string;
  try {
    serviceId = decodeURIComponent(rawSlug).trim();
  } catch {
    const svg = renderStatusBadgeSvg({
      label: sanitizeBadgeLabel(customLabel, 'syntinel'),
      status: 'unknown',
      message: 'unknown',
      style,
    });
    return buildBadgeResponse(svg);
  }

  if (!serviceId) {
    const svg = renderStatusBadgeSvg({
      label: sanitizeBadgeLabel(customLabel, 'syntinel'),
      status: 'unknown',
      message: 'unknown',
      style,
    });
    return buildBadgeResponse(svg);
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
    const svg = renderStatusBadgeSvg({
      label: sanitizeBadgeLabel(customLabel, fallbackLabel),
      status: 'unknown',
      message: 'unknown',
      style,
    });
    return buildBadgeResponse(svg);
  }
}

async function handleGetRegionalLatency(env: Env, url: URL): Promise<Response> {
  const serviceId = url.searchParams.get('service')?.trim() || null;
  if (!env.DB) {
    return new Response(JSON.stringify({ mode: 'unavailable', metrics: [] }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' },
    });
  }
  try {
    const metrics = await queryRegionalProbeMetrics(env.DB, serviceId);
    return new Response(JSON.stringify({ mode: metrics.length > 0 ? 'live' : 'empty', metrics }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' },
    });
  } catch (err) {
    console.warn('Failed to query regional probe metrics:', err);
    return new Response(JSON.stringify({ mode: 'unavailable', metrics: [] }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' },
    });
  }
}

async function handleGetHistory(env: Env, url: URL): Promise<Response> {
  const simulateParam = url.searchParams.get('simulate') || 'none';
  const serviceId = url.searchParams.get('service')?.trim() || null;
  const rawHours = url.searchParams.get('hours');
  const parsedHours = rawHours !== null && rawHours.trim() !== '' ? Number(rawHours) : undefined;
  const hours = clampHistoryHours(parsedHours);

  if (simulateParam !== 'none' || !env.DB) {
    return buildHistoryJsonResponse(
      createSimulatedHistoryResponse({ serviceId, hours }),
    );
  }

  try {
    const history = await queryServiceHistory(env.DB, { serviceId, hours });
    try {
      const regionalLatency = await queryRegionalProbeMetrics(env.DB, serviceId);
      if (regionalLatency.length > 0) {
        history.regionalLatency = regionalLatency;
      }
    } catch (err) {
      console.warn('Regional latency lookup unavailable, falling back to feed TTFB:', err);
    }
    return buildHistoryJsonResponse(history);
  } catch (err) {
    console.error('Failed to query service history from D1, falling back to simulated mode:', err);
    return buildHistoryJsonResponse(
      createSimulatedHistoryResponse({ serviceId, hours }),
    );
  }
}

async function fetchCachedCustomProbes(
  env: Env,
  ctx: ExecutionContext,
): Promise<OutageDto[]> {
  if (!env.CUSTOM_PROBES_JSON?.trim()) {
    return [];
  }
  const cache = getDefaultCache();
  const cacheKey = new Request('https://syntinel.internal/api/outages/custom-probes', {
    method: 'GET',
  });

  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const parsed = (await cached.json()) as OutageDto[];
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch (err) {
      console.warn('Custom probes cache.match failed:', err);
    }
  }

  const probes = await fetchCustomProbes(env.CUSTOM_PROBES_JSON);
  if (cache && probes.length > 0) {
    const res = new Response(JSON.stringify(probes), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${PUBLIC_FEEDS_CACHE_TTL_SECONDS}`,
      },
    });
    try {
      const putPromise = cache.put(cacheKey, res).catch((err) => {
        console.warn('Custom probes cache.put failed:', err);
      });
      if (typeof ctx?.waitUntil === 'function') {
        ctx.waitUntil(putPromise);
      }
    } catch (err) {
      console.warn('Custom probes cache.put failed:', err);
    }
  }
  return probes;
}

function mergeCustomProbesIntoResponse(response: Response, customProbes: OutageDto[]): Response | Promise<Response> {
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
  const credentials = resolveMonitoringCredentials(env);
  if (credentials.pingdom) {
    try {
      const [outages, customProbes] = await Promise.all([
        fetchPingdomOutages(credentials.pingdom),
        customProbesPromise,
      ]);
      const combined = [...outages, ...customProbes];
      if (combined.length > 0) {
        scheduleWarmSeed(env, ctx, async () => ({ outages: combined, provider: 'pingdom' }));
      }
      return buildJsonResponse(combined, 'live', 'pingdom');
    } catch (err) {
      console.error('Failed to fetch Pingdom outages, falling back:', err);
    }
  }
  if (credentials.statusGator) {
    try {
      const [outages, customProbes] = await Promise.all([
        fetchStatusGatorOutages(credentials.statusGator),
        customProbesPromise,
      ]);
      const combined = [...outages, ...customProbes];
      if (combined.length > 0) {
        scheduleWarmSeed(env, ctx, async () => ({ outages: combined, provider: 'statusgator' }));
      }
      return buildJsonResponse(combined, 'live', 'statusgator');
    } catch (err) {
      console.error('Failed to fetch StatusGator outages, falling back to public feeds:', err);
    }
  }

  // 3. Free live public feeds (Statuspage v2 + GCP Status + IODA), edge-cached for 60s
  try {
    const [{ response, outages }, customProbes] = await Promise.all([
      fetchCachedPublicFeeds(ctx),
      customProbesPromise,
    ]);
    const provider = response.headers.get('X-sYntinel-Provider') || 'public-feeds';
    if (provider !== 'simulated') {
      if (outages) {
        const combined = [...outages, ...customProbes];
        if (combined.length > 0) {
          scheduleWarmSeed(env, ctx, async () => ({ outages: combined, provider }));
        }
      } else if (shouldCheckWarmSeed(env)) {
        let consumed = false;
        const cloned = response.clone();
        scheduleWarmSeed(
          env,
          ctx,
          async () => {
            consumed = true;
            const parsed = (await cloned.json()) as OutageDto[];
            if (!Array.isArray(parsed) || parsed.length === 0) {
              return null;
            }
            return { outages: [...parsed, ...customProbes], provider };
          },
          () => (!consumed ? cloned.body?.cancel() : undefined),
        );
      }
    }
    return await mergeCustomProbesIntoResponse(response, customProbes);
  } catch (err) {
    console.error('Failed to fetch public feeds, falling back to simulation:', err);
    return buildJsonResponse(generateSimulatedOutages('none'), 'simulated', 'simulated');
  }
}

async function fetchPingdomOutages(apiKey: string): Promise<OutageDto[]> {
  const url = 'https://api.pingdom.com/api/3.1/checks';
  const res = await fetch(url, {
    headers: {
      'Authorization': `Bearer ${apiKey}`
    }
  });

  if (!res.ok) {
    throw new Error(`Pingdom returned HTTP ${res.status}`);
  }

  const data = (await res.json()) as any;
  const checks = data.checks || [];
  const outages: OutageDto[] = [];

  for (const check of checks) {
    // Pingdom statuses: up, down, unconfirmed, paused, unknown
    if (check.status === 'paused') {
      continue;
    }

    const name = check.name || 'Unknown Site';
    let loc = geolocateFromText(name);
    
    // Default to Middle of Atlantic / Equator if geolocation fails, apply jitter
    if (!loc) {
      loc = applyJitter(37.0902, -95.7129, 1000); // US central fallback
    } else {
      loc = applyJitter(loc.latitude, loc.longitude, 20);
    }

    const logo = getLogoForName(name);
    const isDown = check.status === 'down';
    const isDegraded = check.status === 'unconfirmed';
    const status: 'down' | 'degraded' | 'up' = isDown ? 'down' : isDegraded ? 'degraded' : 'up';
    const color = statusToColor(status);

    outages.push({
      id: `pingdom-${check.id}`,
      title: name,
      description: status === 'up'
        ? 'System operational. All health checks passing.'
        : `Pingdom check reported ${check.status.toUpperCase()}. Target: ${check.hostname || 'N/A'}.`,
      link: `https://my.pingdom.com/`,
      thumbnail: getThumbnailUrl(logo, color),
      latencyMs: check.lastresponsetime || (isDown ? 5000 : isDegraded ? 800 : 75),
      latitude: loc.latitude,
      longitude: loc.longitude,
      uncertaintyKm: loc.uncertaintyKm,
      platform: 'pingdom',
      status: status,
      service: logo,
      timestamp: check.laststatuschangetime ? check.laststatuschangetime * 1000 : Date.now()
    });
  }

  return outages;
}

async function fetchStatusGatorOutages(apiKey: string): Promise<OutageDto[]> {
  const baseUrl = 'https://statusgator.com/api/v3';
  const headers = {
    'Authorization': `Bearer ${apiKey}`,
    'Accept': 'application/json'
  };

  // 1. Fetch organization boards (StatusGator v3 scopes monitors to boards)
  const boardsRes = await fetch(`${baseUrl}/boards`, { headers });
  if (!boardsRes.ok) {
    throw new Error(`StatusGator boards API returned HTTP ${boardsRes.status}`);
  }

  const boardsData = (await boardsRes.json()) as any;
  const boards: any[] = Array.isArray(boardsData?.data) ? boardsData.data : [];

  // 2. Fetch monitors across all boards in parallel
  const monitorRequests = boards.map(async (board: any) => {
    try {
      const res = await fetch(`${baseUrl}/boards/${encodeURIComponent(board.id)}/monitors`, { headers });
      if (!res.ok) {
        console.warn(`StatusGator monitors API for board ${board.id} returned HTTP ${res.status}`);
        return [];
      }
      const json = (await res.json()) as any;
      return Array.isArray(json?.data) ? json.data : [];
    } catch (err) {
      console.warn(`Failed to fetch StatusGator monitors for board ${board.id}:`, err);
      return [];
    }
  });

  const monitorArrays = await Promise.all(monitorRequests);
  const rawMonitors = monitorArrays.flat();

  // Deduplicate monitors across boards
  const seenIds = new Set<string>();
  const monitors: any[] = [];
  for (const item of rawMonitors) {
    if (item && item.id && !seenIds.has(item.id)) {
      seenIds.add(item.id);
      monitors.push(item);
    }
  }

  const outages: OutageDto[] = [];

  for (const monitor of monitors) {
    const serviceName = monitor.display_name || monitor.name || monitor.attributes?.name || 'Service';
    const rawStatus = (
      monitor.filtered_status ||
      monitor.unfiltered_status ||
      monitor.attributes?.status ||
      'up'
    ).toLowerCase();

    // StatusGator statuses: 'up', 'down', 'warn', 'maintenance'
    const isDown = rawStatus === 'down';
    const isDegraded = rawStatus === 'warn' || rawStatus === 'maintenance';
    const status: 'down' | 'degraded' | 'up' = isDown ? 'down' : isDegraded ? 'degraded' : 'up';
    const color = statusToColor(status);
    const logo = getLogoForName(serviceName);

    // Geolocation: try name text parsing, then fallback to tech hub with jitter
    let loc = geolocateFromText(serviceName);
    if (!loc) {
      const baseLat = 37.7749;
      const baseLng = -122.4194;
      loc = applyJitter(baseLat, baseLng, 1200);
    } else {
      loc = applyJitter(loc.latitude, loc.longitude, 50);
    }

    const description =
      monitor.last_details ||
      monitor.last_message ||
      monitor.description ||
      monitor.attributes?.description ||
      (status === 'up'
        ? 'System operational. All health checks passing.'
        : `StatusGator monitor reported service as ${rawStatus.toUpperCase()}.`);

    const link =
      monitor.home_url ||
      monitor.url ||
      monitor.attributes?.home_url ||
      `https://statusgator.com`;
    const thumbnail = monitor.icon_url || getThumbnailUrl(logo, color);
    const latency = isDown ? 4500 : isDegraded ? 1200 : 75;
    const timestamp =
      Date.parse(
        monitor.updated_at ||
        monitor.checked_at ||
        monitor.attributes?.updated_at ||
        new Date().toISOString()
      ) || Date.now();

    outages.push({
      id: `statusgator-${monitor.id}`,
      title: serviceName,
      description,
      link,
      thumbnail,
      latencyMs: latency,
      latitude: loc.latitude,
      longitude: loc.longitude,
      uncertaintyKm: loc.uncertaintyKm ?? 200,
      platform: 'statusgator',
      status,
      service: logo,
      timestamp
    });
  }

  return outages;
}

function generateSimulatedOutages(disaster: string): OutageDto[] {
  const list: OutageDto[] = [];
  const seed = Math.floor(Date.now() / 60000); // 1-minute seed rotation

  MOCK_SERVICES.forEach((item, index) => {
    let status: 'up' | 'degraded' | 'down' = 'up';
    let latency = 40 + Math.floor(((seed * (index + 3)) % 80)); // base low latency
    let desc = 'System operational. All health checks passing.';

    if (disaster === 'solar-flare') {
      status = 'down';
      latency = 5500 + Math.floor(((seed * (index + 1)) % 3000));
      desc = 'Solar storm magnetic interference. Global uplink carrier signal lost.';
    } else if (disaster === 'global-dns') {
      if (item.service === 'cloudflare' || item.service === 'aws') {
        status = 'down';
        latency = 4800 + Math.floor(((seed * (index + 2)) % 1500));
        desc = 'Recursive DNS queries timing out. Root nameservers unreachable.';
      } else {
        status = 'degraded';
        latency = 1200 + Math.floor(((seed * (index + 1)) % 800));
        desc = 'Connection degraded. Domain names resolving slowly via fallback gateways.';
      }
    } else if (disaster === 'aws-collapse') {
      if (item.service === 'aws' || item.service === 'vercel' || item.service === 'heroku' || item.service === 'slack') {
        const isAWS = item.service === 'aws';
        status = isAWS ? 'down' : 'degraded';
        latency = (isAWS ? 4200 : 2200) + Math.floor(((seed * (index + 4)) % 1000));
        desc = isAWS 
          ? 'EBS Storage Volume degraded performance. EC2 API unavailable.'
          : 'Degraded network connectivity. Downstream hosting provider AWS experiencing issues.';
      }
    } else {
      // Normal simulation mode: random shifting failures
      // Seed triggers dynamic outages every few minutes
      const triggerDown = (seed + index * 7) % 11 === 0;
      const triggerDegraded = (seed + index * 3) % 7 === 0;

      if (triggerDown) {
        status = 'down';
        latency = 3000 + Math.floor(((seed * 19) % 2500));
        desc = `Connection timeout: Server failed to respond within 3000ms. Tested from geo-probe.`;
      } else if (triggerDegraded) {
        status = 'degraded';
        latency = 600 + Math.floor(((seed * 13) % 900));
        desc = `Response times elevated: Server response is significantly slower than 200ms baseline.`;
      }
    }

    // Apply jitter to coordinates so overlapping hubs (e.g. SF) separate beautifully
    const jittered = applyJitter(item.baseLat, item.baseLng, 80);
    const color = status === 'down' ? 'EF4444' : status === 'degraded' ? 'F59E0B' : '10B981';

    list.push({
      id: `simulated-${item.id}`,
      title: item.name,
      description: desc,
      link: item.link,
      thumbnail: getThumbnailUrl(item.logo, color),
      latencyMs: latency,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      uncertaintyKm: 80,
      platform: 'simulated',
      status: status,
      service: item.service,
      timestamp: Date.now() - (seed % 10) * 1000 * 60
    });
  });

  return list;
}
