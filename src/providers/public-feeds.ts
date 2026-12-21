import type { OutageDto } from '../app/outage.models';
import { AWS_CURRENT_EVENTS_URL, decodeAwsEventsBuffer, parseAwsEvents } from './aws-status';
import { AZURE_STATUS_FEED_URL, parseAzureRss } from './azure-status';
import { GCP_INCIDENTS_URL, parseGcpIncidents } from './gcp-status';
import {
  GOOGLE_WORKSPACE_INCIDENTS_URL,
  parseGoogleWorkspaceIncidents,
} from './google-workspace';
import { buildIodaAlertsUrl, parseIodaAlerts } from './ioda';
import { MICROSOFT_365_STATUS_URL, parseMicrosoft365Status } from './microsoft-365';
import { parseSlackStatus, SLACK_STATUS_URL } from './slack-status';
import { parseStatuspageSummary, STATUSPAGE_PROVIDERS } from './statuspage';
import { parseStripeStatus, STRIPE_STATUS_URL } from './stripe-status';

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
  const latencyMs = Math.max(0, Date.now() - startedAt);
  const data: unknown = await res.json();
  return { data, latencyMs };
}

async function fetchTextWithLatency(url: string): Promise<{ text: string; latencyMs: number }> {
  const startedAt = Date.now();
  const res = await fetch(url, {
    headers: { Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' },
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  const latencyMs = Math.max(0, Date.now() - startedAt);
  const text = await res.text();
  return { text, latencyMs };
}

async function fetchAwsJsonWithLatency(url: string): Promise<{ data: unknown; latencyMs: number }> {
  const startedAt = Date.now();
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  const latencyMs = Math.max(0, Date.now() - startedAt);
  const buffer = await res.arrayBuffer();
  const data = decodeAwsEventsBuffer(buffer, res.headers.get('content-type'));
  return { data, latencyMs };
}

export async function fetchPublicFeeds(): Promise<OutageDto[]> {
  const statuspageTasks = STATUSPAGE_PROVIDERS.map(async (provider): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchJsonWithLatency(provider.summaryUrl);
    return [parseStatuspageSummary(provider, data, latencyMs)];
  });

  const awsTask = (async (): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchAwsJsonWithLatency(AWS_CURRENT_EVENTS_URL);
    return parseAwsEvents(data, Date.now(), latencyMs);
  })();

  const slackTask = (async (): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchJsonWithLatency(SLACK_STATUS_URL);
    return parseSlackStatus(data, Date.now(), latencyMs);
  })();

  const stripeTask = (async (): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchJsonWithLatency(STRIPE_STATUS_URL);
    return parseStripeStatus(data, Date.now(), latencyMs);
  })();

  const gcpTask = (async (): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchJsonWithLatency(GCP_INCIDENTS_URL);
    return parseGcpIncidents(data, Date.now(), latencyMs);
  })();

  const googleWorkspaceTask = (async (): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchJsonWithLatency(GOOGLE_WORKSPACE_INCIDENTS_URL);
    return parseGoogleWorkspaceIncidents(data, Date.now(), latencyMs);
  })();

  const azureTask = (async (): Promise<OutageDto[]> => {
    const { text, latencyMs } = await fetchTextWithLatency(AZURE_STATUS_FEED_URL);
    return parseAzureRss(text, Date.now(), latencyMs);
  })();

  const microsoft365Task = (async (): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchJsonWithLatency(MICROSOFT_365_STATUS_URL);
    return parseMicrosoft365Status(data, Date.now(), latencyMs);
  })();

  const iodaTask = (async (): Promise<OutageDto[]> => {
    const { data, latencyMs } = await fetchJsonWithLatency(buildIodaAlertsUrl());
    return parseIodaAlerts(data, latencyMs);
  })();

  const settled = await Promise.allSettled([
    ...statuspageTasks,
    awsTask,
    slackTask,
    stripeTask,
    gcpTask,
    googleWorkspaceTask,
    azureTask,
    microsoft365Task,
    iodaTask,
  ]);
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
