import type { ProbeRegion, RegionalProbeMetricDto } from '../app/history.models';
import type { D1Database } from '../history';
import { STATUSPAGE_PROVIDERS } from './statuspage';

export const GLOBALPING_API_URL = 'https://api.globalping.io/v1/measurements';
export const GLOBALPING_INTERVAL_MINUTES = 10;
export const GLOBALPING_BATCH_SIZE = 2;
export const GLOBALPING_TIMEOUT_MS = 6000;
export const GLOBALPING_MAX_POLL_ATTEMPTS = 2;
export const GLOBALPING_POLL_DELAY_MS = 800;

export interface GlobalpingTarget {
  serviceId: string;
  target: string;
  protocol: 'ping' | 'http';
}

const EXTRA_GLOBALPING_TARGETS: readonly GlobalpingTarget[] = [
  { serviceId: 'stripe', target: 'api.stripe.com', protocol: 'http' },
  { serviceId: 'aws-us-east-1', target: 'ec2.us-east-1.amazonaws.com', protocol: 'ping' },
  { serviceId: 'gcp', target: 'dns.google', protocol: 'ping' },
  { serviceId: 'azure', target: 'management.azure.com', protocol: 'http' },
];

export function getGlobalpingTargets(): GlobalpingTarget[] {
  const fromStatuspage: GlobalpingTarget[] = STATUSPAGE_PROVIDERS.filter(
    (p): p is typeof p & { probeTarget: string } => Boolean(p.probeTarget),
  ).map((p) => ({
    serviceId: `statuspage-${p.slug}`,
    target: p.probeTarget,
    protocol: p.probeType ?? 'http',
  }));
  return [...fromStatuspage, ...EXTRA_GLOBALPING_TARGETS];
}

export const GLOBALPING_LOCATIONS = [
  { region: 'Northern America' },
  { region: 'Western Europe' },
  { region: 'Eastern Asia' },
] as const;

export interface GlobalpingProbeResult {
  probe?: {
    continent?: string;
    region?: string;
    country?: string;
  };
  result?: {
    status?: string;
    stats?: {
      avg?: number | null;
      min?: number | null;
      max?: number | null;
      loss?: number | null;
    };
    timings?: {
      total?: number | null;
      firstByte?: number | null;
    };
    statusCode?: number | null;
  };
}

export interface GlobalpingMeasurementResponse {
  id?: string;
  status?: string;
  results?: GlobalpingProbeResult[];
}

interface RegionalMetricRow {
  service_id: string;
  region: ProbeRegion;
  target: string;
  protocol: 'ping' | 'http';
  rtt_ms: number | null;
  packet_loss: number | null;
  status: 'ok' | 'degraded' | 'failed';
  measured_at: number;
}

export function shouldRunGlobalpingCycle(
  scheduledTimeMs: number,
  intervalMinutes = GLOBALPING_INTERVAL_MINUTES,
): boolean {
  const step = Math.max(1, Math.trunc(intervalMinutes));
  const minuteBucket = Math.floor(scheduledTimeMs / 60_000);
  return minuteBucket % step === 0;
}

export function pickGlobalpingBatch(
  targets: readonly GlobalpingTarget[],
  scheduledTimeMs: number,
  options?: { intervalMinutes?: number; batchSize?: number },
): GlobalpingTarget[] {
  if (targets.length === 0) return [];
  const interval = Math.max(1, Math.trunc(options?.intervalMinutes ?? GLOBALPING_INTERVAL_MINUTES));
  const batchSize = Math.max(1, Math.min(targets.length, Math.trunc(options?.batchSize ?? GLOBALPING_BATCH_SIZE)));
  const cycleIndex = Math.floor(scheduledTimeMs / (interval * 60_000));
  const start = (cycleIndex * batchSize) % targets.length;
  const picked: GlobalpingTarget[] = [];
  for (let i = 0; i < batchSize; i++) {
    picked.push(targets[(start + i) % targets.length]);
  }
  return picked;
}

export function mapProbeLocationToRegion(probe?: GlobalpingProbeResult['probe']): ProbeRegion | null {
  const region = (probe?.region ?? '').toLowerCase();
  const continent = (probe?.continent ?? '').toUpperCase();
  if (region.includes('america') && (region.includes('north') || region.includes('northern'))) {
    return 'NA';
  }
  if (region.includes('europe')) {
    return 'EU';
  }
  if (region.includes('asia') || region.includes('australia') || region.includes('oceania')) {
    return 'APAC';
  }
  if (continent === 'NA') return 'NA';
  if (continent === 'EU') return 'EU';
  if (continent === 'AS' || continent === 'OC') return 'APAC';
  return null;
}

export function parseGlobalpingMeasurement(
  target: GlobalpingTarget,
  data: GlobalpingMeasurementResponse,
  nowMs = Date.now(),
): RegionalProbeMetricDto[] {
  const results = Array.isArray(data?.results) ? data.results : [];
  const byRegion = new Map<ProbeRegion, RegionalProbeMetricDto>();

  for (const entry of results) {
    const region = mapProbeLocationToRegion(entry.probe);
    if (!region || byRegion.has(region)) {
      continue;
    }

    const r = entry.result;
    const rawStatus = (r?.status ?? '').toLowerCase();
    let rttMs: number | null = null;
    let packetLoss: number | null = null;
    let status: 'ok' | 'degraded' | 'failed' = 'failed';

    if (target.protocol === 'ping') {
      const avg = r?.stats?.avg;
      const loss = r?.stats?.loss;
      rttMs = typeof avg === 'number' && Number.isFinite(avg) ? Math.max(0, Math.round(avg)) : null;
      packetLoss =
        typeof loss === 'number' && Number.isFinite(loss)
          ? Math.min(100, Math.max(0, Math.round(loss * 10) / 10))
          : null;
      if (rawStatus === 'finished' && rttMs !== null && (packetLoss === null || packetLoss < 100)) {
        status =
          (packetLoss !== null && packetLoss >= 20) || rttMs >= 400 ? 'degraded' : 'ok';
      }
    } else {
      const firstByte = r?.timings?.firstByte;
      const total = r?.timings?.total;
      const timing = typeof firstByte === 'number' && Number.isFinite(firstByte) ? firstByte : total;
      rttMs = typeof timing === 'number' && Number.isFinite(timing) ? Math.max(0, Math.round(timing)) : null;
      const code = r?.statusCode;
      if (rawStatus === 'finished' && rttMs !== null) {
        if (typeof code === 'number' && code >= 500) {
          status = 'failed';
        } else if ((typeof code === 'number' && code >= 400) || rttMs >= 1200) {
          status = 'degraded';
        } else {
          status = 'ok';
        }
      }
    }

    byRegion.set(region, {
      serviceId: target.serviceId,
      region,
      target: target.target,
      protocol: target.protocol,
      rttMs,
      packetLoss,
      status,
      measuredAt: nowMs,
    });
  }

  return Array.from(byRegion.values());
}

export async function runGlobalpingMeasurement(
  target: GlobalpingTarget,
  options?: { apiToken?: string; nowMs?: number; pollDelayMs?: number },
): Promise<RegionalProbeMetricDto[]> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const token = options?.apiToken?.trim();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const body: Record<string, unknown> = {
    type: target.protocol,
    target: target.target,
    locations: GLOBALPING_LOCATIONS.map((l) => ({ region: l.region })),
    measurementOptions:
      target.protocol === 'ping'
        ? { packets: 3 }
        : { protocol: 'HTTPS', request: { method: 'HEAD', path: '/' } },
  };

  let created: GlobalpingMeasurementResponse;
  try {
    const res = await fetch(GLOBALPING_API_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GLOBALPING_TIMEOUT_MS),
    });
    if (res.status === 429) {
      console.warn(`Globalping rate-limited (HTTP 429) for ${target.target}; skipping cycle.`);
      return [];
    }
    if (!res.ok) {
      console.warn(`Globalping returned HTTP ${res.status} for ${target.target}.`);
      return [];
    }
    created = (await res.json()) as GlobalpingMeasurementResponse;
  } catch (err) {
    console.warn(`Globalping measurement request failed for ${target.target}:`, err);
    return [];
  }

  const nowMs = options?.nowMs ?? Date.now();
  if (created.status === 'finished' && Array.isArray(created.results)) {
    return parseGlobalpingMeasurement(target, created, nowMs);
  }

  if (!created.id) {
    return [];
  }

  const pollDelay = options?.pollDelayMs ?? GLOBALPING_POLL_DELAY_MS;
  for (let attempt = 0; attempt < GLOBALPING_MAX_POLL_ATTEMPTS; attempt++) {
    if (pollDelay > 0) {
      await new Promise((resolve) => setTimeout(resolve, pollDelay));
    }
    try {
      const pollRes = await fetch(`${GLOBALPING_API_URL}/${encodeURIComponent(created.id)}`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(GLOBALPING_TIMEOUT_MS),
      });
      if (pollRes.status === 429) {
        console.warn(`Globalping poll rate-limited (HTTP 429) for ${created.id}.`);
        return [];
      }
      if (!pollRes.ok) {
        console.warn(`Globalping poll returned HTTP ${pollRes.status} for ${created.id}.`);
        return [];
      }
      const polled = (await pollRes.json()) as GlobalpingMeasurementResponse;
      if (polled.status === 'finished' && Array.isArray(polled.results)) {
        return parseGlobalpingMeasurement(target, polled, nowMs);
      }
    } catch (err) {
      console.warn(`Globalping poll failed for ${created.id}:`, err);
      return [];
    }
  }

  return [];
}

export async function runScheduledGlobalpingBatch(
  db: D1Database,
  options: { apiToken?: string; scheduledTimeMs?: number; pollDelayMs?: number } = {},
): Promise<number> {
  const scheduledTimeMs = options.scheduledTimeMs ?? Date.now();
  if (!shouldRunGlobalpingCycle(scheduledTimeMs)) {
    return 0;
  }

  const batch = pickGlobalpingBatch(getGlobalpingTargets(), scheduledTimeMs);
  if (batch.length === 0) {
    return 0;
  }

  const settled = await Promise.allSettled(
    batch.map((target) =>
      runGlobalpingMeasurement(target, {
        apiToken: options.apiToken,
        nowMs: scheduledTimeMs,
        pollDelayMs: options.pollDelayMs,
      }),
    ),
  );

  const metrics: RegionalProbeMetricDto[] = [];
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      metrics.push(...outcome.value);
    }
  }

  if (metrics.length === 0) {
    return 0;
  }

  await persistRegionalProbeMetrics(db, metrics);
  return metrics.length;
}

export async function persistRegionalProbeMetrics(
  db: D1Database,
  metrics: readonly RegionalProbeMetricDto[],
): Promise<void> {
  if (metrics.length === 0) return;
  const upsertSql = `INSERT INTO regional_probe_metrics (service_id, region, target, protocol, rtt_ms, packet_loss, status, measured_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(service_id, region) DO UPDATE SET
      target = excluded.target,
      protocol = excluded.protocol,
      rtt_ms = excluded.rtt_ms,
      packet_loss = excluded.packet_loss,
      status = excluded.status,
      measured_at = excluded.measured_at`;

  const statements = metrics.map((m) =>
    db
      .prepare(upsertSql)
      .bind(m.serviceId, m.region, m.target, m.protocol, m.rttMs, m.packetLoss, m.status, m.measuredAt),
  );
  await db.batch(statements);
}

const REGION_ORDER: Record<ProbeRegion, number> = { NA: 0, EU: 1, APAC: 2 };

export async function queryRegionalProbeMetrics(
  db: D1Database,
  serviceId?: string | null,
): Promise<RegionalProbeMetricDto[]> {
  const normalized = serviceId?.trim() || null;
  const stmt = normalized
    ? db
        .prepare(
          `SELECT service_id, region, target, protocol, rtt_ms, packet_loss, status, measured_at
           FROM regional_probe_metrics
           WHERE service_id = ?`,
        )
        .bind(normalized)
    : db.prepare(
        `SELECT service_id, region, target, protocol, rtt_ms, packet_loss, status, measured_at
         FROM regional_probe_metrics
         ORDER BY service_id ASC`,
      );

  const res = await stmt.all<RegionalMetricRow>();
  return (res.results ?? [])
    .map((row) => ({
      serviceId: row.service_id,
      region: row.region,
      target: row.target,
      protocol: row.protocol,
      rttMs: row.rtt_ms,
      packetLoss: row.packet_loss,
      status: row.status,
      measuredAt: row.measured_at,
    }))
    .sort((a, b) => REGION_ORDER[a.region] - REGION_ORDER[b.region]);
}
