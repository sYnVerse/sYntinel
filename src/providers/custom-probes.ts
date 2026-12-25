import type { OutageDto } from '../app/outage.models';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';

export const DEFAULT_PROBE_TIMEOUT_MS = 4000;
export const MIN_PROBE_TIMEOUT_MS = 1000;
export const MAX_PROBE_TIMEOUT_MS = 10000;
export const DEFAULT_PROBE_DEGRADED_LATENCY_MS = 1500;
export const DEFAULT_PROBE_LATITUDE = 30.2672;
export const DEFAULT_PROBE_LONGITUDE = -97.7431;
export const CUSTOM_PROBE_CATEGORY = 'My Services';

export interface CustomProbeConfig {
  id: string;
  name: string;
  url: string;
  latitude: number;
  longitude: number;
  timeoutMs: number;
  degradedLatencyMs: number;
  expectedStatus?: number[];
  method: 'GET' | 'HEAD';
}

interface RawCustomProbeInput {
  id?: unknown;
  name?: unknown;
  url?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  lat?: unknown;
  lng?: unknown;
  timeoutMs?: unknown;
  degradedLatencyMs?: unknown;
  expectedStatus?: unknown;
  method?: unknown;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function clampTimeout(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_PROBE_TIMEOUT_MS;
  }
  return Math.min(MAX_PROBE_TIMEOUT_MS, Math.max(MIN_PROBE_TIMEOUT_MS, Math.round(value)));
}

function clampDegradedLatency(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_PROBE_DEGRADED_LATENCY_MS;
  }
  return Math.round(value);
}

function isHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseCustomProbesConfig(raw?: string): CustomProbeConfig[] {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    console.warn('Invalid CUSTOM_PROBES_JSON configuration; ignoring custom probes:', err);
    return [];
  }

  if (!Array.isArray(parsed)) {
    console.warn('CUSTOM_PROBES_JSON must be a JSON array; ignoring custom probes.');
    return [];
  }

  const seenIds = new Set<string>();
  const configs: CustomProbeConfig[] = [];

  for (const item of parsed) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const entry = item as RawCustomProbeInput;
    const rawUrl = typeof entry.url === 'string' ? entry.url.trim() : '';
    if (!rawUrl || !isHttpUrl(rawUrl)) {
      console.warn(`Skipping invalid custom probe URL: ${rawUrl || '(empty)'}`);
      continue;
    }

    const hostname = new URL(rawUrl).hostname;
    const rawId = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : hostname;
    const id = slugify(rawId);
    if (!id || seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);

    const name =
      typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : hostname;

    const rawLat =
      typeof entry.latitude === 'number'
        ? entry.latitude
        : typeof entry.lat === 'number'
          ? entry.lat
          : DEFAULT_PROBE_LATITUDE;
    const rawLng =
      typeof entry.longitude === 'number'
        ? entry.longitude
        : typeof entry.lng === 'number'
          ? entry.lng
          : DEFAULT_PROBE_LONGITUDE;

    const hasCustomCoords =
      (typeof entry.latitude === 'number' || typeof entry.lat === 'number') &&
      (typeof entry.longitude === 'number' || typeof entry.lng === 'number');

    const coords =
      hasCustomCoords && Number.isFinite(rawLat) && Number.isFinite(rawLng)
        ? { latitude: rawLat, longitude: rawLng }
        : applyDeterministicJitter(
            DEFAULT_PROBE_LATITUDE,
            DEFAULT_PROBE_LONGITUDE,
            45,
            `custom-${id}`,
          );

    const expectedStatus = Array.isArray(entry.expectedStatus)
      ? entry.expectedStatus.filter(
          (code): code is number => typeof code === 'number' && Number.isInteger(code),
        )
      : undefined;

    const method: 'GET' | 'HEAD' =
      typeof entry.method === 'string' && entry.method.trim().toUpperCase() === 'HEAD'
        ? 'HEAD'
        : 'GET';

    configs.push({
      id,
      name,
      url: rawUrl,
      latitude: coords.latitude,
      longitude: coords.longitude,
      timeoutMs: clampTimeout(entry.timeoutMs),
      degradedLatencyMs: clampDegradedLatency(entry.degradedLatencyMs),
      expectedStatus: expectedStatus && expectedStatus.length > 0 ? expectedStatus : undefined,
      method,
    });
  }

  return configs;
}

export function classifyProbeResult(
  statusCode: number | null,
  latencyMs: number,
  options?: {
    error?: unknown;
    degradedLatencyMs?: number;
    expectedStatus?: number[];
  },
): OutageStatus {
  if (options?.error !== undefined || statusCode === null) {
    return 'down';
  }
  if (statusCode >= 500) {
    return 'down';
  }
  if (options?.expectedStatus && options.expectedStatus.length > 0) {
    if (!options.expectedStatus.includes(statusCode)) {
      return 'degraded';
    }
  } else if (statusCode >= 400) {
    return 'degraded';
  }

  const threshold = options?.degradedLatencyMs ?? DEFAULT_PROBE_DEGRADED_LATENCY_MS;
  if (latencyMs >= threshold) {
    return 'degraded';
  }
  return 'up';
}

function formatProbeError(err: unknown, timeoutMs: number): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name ?? '');
    if (name === 'TimeoutError' || name === 'AbortError') {
      return `Probe timed out after ${timeoutMs}ms.`;
    }
  }
  const message = err instanceof Error ? err.message : String(err ?? 'Unknown probe error');
  if (/tls|ssl|cert/i.test(message)) {
    return truncateText(`TLS/SSL error: ${message}`, 200);
  }
  return truncateText(`Probe error: ${message}`, 200);
}

export async function probeCustomEndpoint(
  config: CustomProbeConfig,
  nowMs = Date.now(),
): Promise<OutageDto> {
  const startedAt = Date.now();
  let statusCode: number | null = null;
  let error: unknown = undefined;

  try {
    const response = await fetch(config.url, {
      method: config.method,
      redirect: 'follow',
      signal: AbortSignal.timeout(config.timeoutMs),
      headers: {
        'User-Agent': 'sYntinel-Probe/1.0',
      },
    });
    statusCode = response.status;
    // Cancel unread response body promptly so sockets free up immediately.
    void response.body?.cancel().catch(() => {});
  } catch (err) {
    error = err;
  }

  const latencyMs = Math.max(0, Date.now() - startedAt);
  const status = classifyProbeResult(statusCode, latencyMs, {
    error,
    degradedLatencyMs: config.degradedLatencyMs,
    expectedStatus: config.expectedStatus,
  });

  let description: string;
  if (error !== undefined || statusCode === null) {
    description = formatProbeError(error, config.timeoutMs);
  } else if (status === 'up') {
    description = `HTTP ${statusCode} OK (${latencyMs}ms). Self-hosted probe healthy.`;
  } else if (status === 'down') {
    description = `HTTP ${statusCode} server error (${latencyMs}ms). Endpoint unavailable.`;
  } else if (config.expectedStatus && !config.expectedStatus.includes(statusCode)) {
    description = `HTTP ${statusCode} unexpected status (expected ${config.expectedStatus.join('/')}, ${latencyMs}ms).`;
  } else if (statusCode >= 400) {
    description = `HTTP ${statusCode} client error (${latencyMs}ms).`;
  } else {
    description = `HTTP ${statusCode} slow response (${latencyMs}ms, threshold ${config.degradedLatencyMs}ms).`;
  }

  const color = statusToColor(status);
  return {
    id: `custom-${config.id}`,
    title: config.name,
    description,
    link: config.url,
    thumbnail: getThumbnailUrl('custom', color),
    latencyMs,
    latitude: config.latitude,
    longitude: config.longitude,
    uncertaintyKm: 15,
    platform: 'custom',
    status,
    service: 'custom',
    category: CUSTOM_PROBE_CATEGORY,
    httpStatus: statusCode,
    timestamp: nowMs,
  };
}

export async function fetchCustomProbes(
  rawConfig?: string,
  nowMs = Date.now(),
): Promise<OutageDto[]> {
  const configs = parseCustomProbesConfig(rawConfig);
  if (configs.length === 0) {
    return [];
  }

  const settled = await Promise.allSettled(
    configs.map((config) => probeCustomEndpoint(config, nowMs)),
  );

  const results: OutageDto[] = [];
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      results.push(outcome.value);
    } else {
      console.warn('Unexpected custom probe rejection:', outcome.reason);
    }
  }
  return results;
}
