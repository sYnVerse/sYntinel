import type { OutageDto } from '../app/outage.models';
import { GCP_INCIDENTS_URL, parseGcpIncidents } from './gcp-status';
import { buildIodaAlertsUrl, parseIodaAlerts } from './ioda';
import { parseStatuspageSummary, STATUSPAGE_PROVIDERS } from './statuspage';

const FEED_TIMEOUT_MS = 4500;

const STATUS_SORT_WEIGHT: Record<OutageDto['status'], number> = {
  down: 3,
  degraded: 2,
  up: 1,
};

async function fetchJsonWithLatency(url: string): Promise<{ data: unknown; latencyMs: number }> {
  const startedAt = Date.now();
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  const data: unknown = await res.json();
  return { data, latencyMs: Math.max(0, Date.now() - startedAt) };
}

export async function fetchPublicFeeds(): Promise<OutageDto[]> {
  const statuspageTasks = STATUSPAGE_PROVIDERS.map(async (provider): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchJsonWithLatency(provider.summaryUrl);
    return [parseStatuspageSummary(provider, data, latencyMs)];
  });

  const gcpTask = (async (): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchJsonWithLatency(GCP_INCIDENTS_URL);
    return parseGcpIncidents(data, Date.now(), latencyMs);
  })();

  const iodaTask = (async (): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchJsonWithLatency(buildIodaAlertsUrl());
    return parseIodaAlerts(data, latencyMs);
  })();

  const settled = await Promise.allSettled([...statuspageTasks, gcpTask, iodaTask]);
  const outages: OutageDto[] = [];

  for (const result of settled) {
    if (result.status === 'fulfilled') {
      outages.push(...result.value);
    } else {
      console.warn('Public feed fetch failed:', result.reason);
    }
  }

  if (outages.length === 0) {
    throw new Error('All public feeds failed or returned zero items');
  }

  outages.sort((a, b) => {
    const weightDiff = STATUS_SORT_WEIGHT[b.status] - STATUS_SORT_WEIGHT[a.status];
    if (weightDiff !== 0) return weightDiff;
    if (b.latencyMs !== a.latencyMs) return b.latencyMs - a.latencyMs;
    return a.title.localeCompare(b.title);
  });

  return outages;
}
