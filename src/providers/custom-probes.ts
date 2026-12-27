import type { OutageDto } from '../app/outage.models';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';

export const DEFAULT_PROBE_TIMEOUT_MS = 3000;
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

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function clampDegradedLatency(value: unknown): number {
  if (!isPositiveFiniteNumber(value)) {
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

function parseJsonArrayConfig(raw?: string): unknown[] {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      console.warn('CUSTOM_PROBES_JSON must be a JSON array; ignoring custom probes.');
      return [];
    }
    return parsed;
  } catch (err) {
    console.warn('Invalid CUSTOM_PROBES_JSON configuration; ignoring custom probes:', err);
    return [];
  }
}

function pickFiniteNumber(primary: unknown, fallback: unknown): number | null {
  if (typeof primary === 'number' && Number.isFinite(primary)) return primary;
  if (typeof fallback === 'number' && Number.isFinite(fallback)) return fallback;
  return null;
}

function resolveProbeCoords(entry: RawCustomProbeInput, id: string): { latitude: number; longitude: number } {
  const lat = pickFiniteNumber(entry.latitude, entry.lat);
  const lng = pickFiniteNumber(entry.longitude, entry.lng);
  if (lat !== null && lng !== null) {
    return { latitude: lat, longitude: lng };
  }
  return applyDeterministicJitter(
    DEFAULT_PROBE_LATITUDE,
    DEFAULT_PROBE_LONGITUDE,
    45,
    `custom-${id}`,
  );
}

function parseExpectedStatusList(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const codes = value.filter(
    (code): code is number => typeof code === 'number' && Number.isInteger(code),
  );
  return codes.length > 0 ? codes : undefined;
}

function resolveProbeMethod(value: unknown): 'GET' | 'HEAD' {
  return typeof value === 'string' && value.trim().toUpperCase() === 'HEAD' ? 'HEAD' : 'GET';
}

function nonEmptyOrFallback(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function readValidProbeUrl(entry: RawCustomProbeInput): URL | null {
  const rawUrl = typeof entry.url === 'string' ? entry.url.trim() : '';
  if (!rawUrl || !isHttpUrl(rawUrl)) {
    console.warn(`Skipping invalid custom probe URL: ${rawUrl || '(empty)'}`);
    return null;
  }
  return new URL(rawUrl);
}

function parseCustomProbeEntry(item: unknown, seenIds: Set<string>): CustomProbeConfig | null {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const entry = item as RawCustomProbeInput;
  const parsedUrl = readValidProbeUrl(entry);
  if (!parsedUrl) {
    return null;
  }
  const rawUrl = (entry.url as string).trim();
  const id = slugify(nonEmptyOrFallback(entry.id, parsedUrl.hostname));
  if (!id || seenIds.has(id)) {
    return null;
  }
  seenIds.add(id);

  return {
    id,
    name: nonEmptyOrFallback(entry.name, parsedUrl.hostname),
    url: rawUrl,
    ...resolveProbeCoords(entry, id),
    timeoutMs: clampTimeout(entry.timeoutMs),
    degradedLatencyMs: clampDegradedLatency(entry.degradedLatencyMs),
    expectedStatus: parseExpectedStatusList(entry.expectedStatus),
    method: resolveProbeMethod(entry.method),
  };
}

export function parseCustomProbesConfig(raw?: string): CustomProbeConfig[] {
  const seenIds = new Set<string>();
  const configs: CustomProbeConfig[] = [];
  for (const item of parseJsonArrayConfig(raw)) {
    const config = parseCustomProbeEntry(item, seenIds);
    if (config) {
      configs.push(config);
    }
  }
  return configs;
}

function isUnexpectedHttpStatus(statusCode: number, expectedStatus?: number[]): boolean {
  if (expectedStatus && expectedStatus.length > 0) {
    return !expectedStatus.includes(statusCode);
  }
  return statusCode >= 400;
}

interface ClassifyProbeOptions {
  error?: unknown;
  degradedLatencyMs?: number;
  expectedStatus?: number[];
}

function isImmediateDownResult(statusCode: number | null, options?: ClassifyProbeOptions): boolean {
  return options?.error !== undefined || statusCode === null || statusCode >= 500;
}

export function classifyProbeResult(
  statusCode: number | null,
  latencyMs: number,
  options?: ClassifyProbeOptions,
): OutageStatus {
  if (isImmediateDownResult(statusCode, options)) {
    return 'down';
  }
  if (isUnexpectedHttpStatus(statusCode!, options?.expectedStatus)) {
    return 'degraded';
  }
  const threshold = options?.degradedLatencyMs ?? DEFAULT_PROBE_DEGRADED_LATENCY_MS;
  return latencyMs >= threshold ? 'degraded' : 'up';
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Object) || !('name' in err)) {
    return false;
  }
  const { name } = err as { name?: unknown };
  return name === 'TimeoutError' || name === 'AbortError';
}

function formatProbeError(err: unknown, timeoutMs: number): string {
  if (isTimeoutError(err)) {
    return `Probe timed out after ${timeoutMs}ms.`;
  }
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Unknown probe error';
  if (/tls|ssl|cert/i.test(message)) {
    return truncateText(`TLS/SSL error: ${message}`, 200);
  }
  return truncateText(`Probe error: ${message}`, 200);
}

interface ProbeDescriptionParams {
  status: OutageStatus;
  statusCode: number | null;
  latencyMs: number;
  error: unknown;
  config: CustomProbeConfig;
}

function buildProbeDescription(params: ProbeDescriptionParams): string {
  const { status, statusCode, latencyMs, error, config } = params;
  if (error !== undefined || statusCode === null) {
    return formatProbeError(error, config.timeoutMs);
  }
  if (status === 'up') {
    return `HTTP ${statusCode} OK (${latencyMs}ms). Self-hosted probe healthy.`;
  }
  if (status === 'down') {
    return `HTTP ${statusCode} server error (${latencyMs}ms). Endpoint unavailable.`;
  }
  if (config.expectedStatus && !config.expectedStatus.includes(statusCode)) {
    return `HTTP ${statusCode} unexpected status (expected ${config.expectedStatus.join('/')}, ${latencyMs}ms).`;
  }
  if (statusCode >= 400) {
    return `HTTP ${statusCode} client error (${latencyMs}ms).`;
  }
  return `HTTP ${statusCode} slow response (${latencyMs}ms, threshold ${config.degradedLatencyMs}ms).`;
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

  return {
    id: `custom-${config.id}`,
    title: config.name,
    description: buildProbeDescription({ status, statusCode, latencyMs, error, config }),
    link: config.url,
    thumbnail: getThumbnailUrl('custom', statusToColor(status)),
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
