import type { OutageDto } from './app/outage.models';
import type { ServiceStatus } from './app/history.models';
import type { D1Database } from './history';
import { truncateText } from './providers/icons';

export const DEFAULT_ALERT_COOLDOWN_MS = 10 * 60 * 1000;
export const ALERT_REQUEST_TIMEOUT_MS = 5000;

const STATUS_SEVERITY: Record<ServiceStatus, number> = {
  up: 0,
  degraded: 1,
  down: 2,
};

export interface AlertWebhookConfig {
  discordWebhookUrl?: string;
  slackWebhookUrl?: string;
  ntfyTopicUrl?: string;
  serviceAllowlist?: string;
  cooldownMs?: number;
}

export interface AlertTransitionEvent {
  serviceId: string;
  serviceName: string;
  provider: string;
  previousStatus: ServiceStatus | null;
  nextStatus: ServiceStatus;
  latencyMs: number;
  summary: string;
  link?: string;
  transitionedAt: number;
}

export interface AlertStateEntry {
  status: ServiceStatus;
  alertedAt: number;
}

interface AlertStateRow {
  service_id: string;
  last_alerted_status: ServiceStatus;
  last_alerted_at: number;
}

interface LatestStatusRow {
  service_id: string;
  status: ServiceStatus;
}

function cleanUrl(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

export function resolveAlertConfig(env: {
  DISCORD_WEBHOOK_URL?: string;
  SLACK_WEBHOOK_URL?: string;
  NTFY_TOPIC_URL?: string;
  ALERT_SERVICE_ALLOWLIST?: string;
  ALERT_COOLDOWN_SECONDS?: string;
}): AlertWebhookConfig {
  const parsedCooldown = env.ALERT_COOLDOWN_SECONDS ? Number(env.ALERT_COOLDOWN_SECONDS) : NaN;
  const cooldownMs =
    Number.isFinite(parsedCooldown) && parsedCooldown >= 0
      ? Math.round(parsedCooldown * 1000)
      : DEFAULT_ALERT_COOLDOWN_MS;

  return {
    discordWebhookUrl: cleanUrl(env.DISCORD_WEBHOOK_URL),
    slackWebhookUrl: cleanUrl(env.SLACK_WEBHOOK_URL),
    ntfyTopicUrl: cleanUrl(env.NTFY_TOPIC_URL),
    serviceAllowlist: env.ALERT_SERVICE_ALLOWLIST,
    cooldownMs,
  };
}

export function hasConfiguredWebhook(config: AlertWebhookConfig): boolean {
  return Boolean(config.discordWebhookUrl || config.slackWebhookUrl || config.ntfyTopicUrl);
}

export function parseAllowlist(raw?: string): Set<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const part of raw.split(',')) {
    const trimmed = part.trim().toLowerCase();
    if (trimmed) {
      set.add(trimmed);
    }
  }
  return set;
}

export function isServiceAllowed(
  event: Pick<AlertTransitionEvent, 'serviceId' | 'serviceName'>,
  allowlist: Set<string>,
): boolean {
  if (allowlist.size === 0) return true;
  return (
    allowlist.has(event.serviceId.toLowerCase()) ||
    allowlist.has(event.serviceName.toLowerCase())
  );
}

export function isGenuineTransition(
  previousStatus: ServiceStatus | null,
  nextStatus: ServiceStatus,
): boolean {
  if (previousStatus === null) {
    return nextStatus !== 'up';
  }
  return previousStatus !== nextStatus;
}

export function detectTransitionsFromStatuses(
  previousStatuses: Map<string, ServiceStatus>,
  outages: OutageDto[],
  provider: string,
  nowMs = Date.now(),
): AlertTransitionEvent[] {
  const events: AlertTransitionEvent[] = [];

  for (const outage of outages) {
    const prev = previousStatuses.get(outage.id) ?? null;
    if (!isGenuineTransition(prev, outage.status)) {
      continue;
    }
    events.push({
      serviceId: outage.id,
      serviceName: outage.title || outage.id,
      provider: provider || outage.platform || 'unknown',
      previousStatus: prev,
      nextStatus: outage.status,
      latencyMs: Math.max(0, Math.round(Number.isFinite(outage.latencyMs) ? outage.latencyMs : 0)),
      summary: truncateText(
        outage.description || `Status changed to ${outage.status.toUpperCase()}.`,
        240,
      ),
      link: outage.link,
      transitionedAt: nowMs,
    });
  }

  return events;
}

export function filterAlertableTransitions(
  events: AlertTransitionEvent[],
  alertStates: Map<string, AlertStateEntry>,
  options: { allowlist: Set<string>; cooldownMs: number; nowMs: number },
): { toSend: AlertTransitionEvent[]; suppressed: number } {
  const toSend: AlertTransitionEvent[] = [];
  let suppressed = 0;

  for (const event of events) {
    if (!isServiceAllowed(event, options.allowlist)) {
      suppressed += 1;
      continue;
    }

    const state = alertStates.get(event.serviceId);

    // Recovery alert: only send if we previously alerted on a degraded/down state.
    if (event.nextStatus === 'up') {
      if (state && (state.status === 'down' || state.status === 'degraded')) {
        toSend.push(event);
      } else {
        suppressed += 1;
      }
      continue;
    }

    // Deduplicate identical consecutive alerted status.
    if (state && state.status === event.nextStatus) {
      suppressed += 1;
      continue;
    }

    // Flapping cooldown: suppress non-escalating changes within cooldown window.
    if (
      state &&
      options.nowMs - state.alertedAt < options.cooldownMs &&
      STATUS_SEVERITY[event.nextStatus] <= STATUS_SEVERITY[state.status]
    ) {
      suppressed += 1;
      continue;
    }

    toSend.push(event);
  }

  return { toSend, suppressed };
}

function transitionHeadline(event: AlertTransitionEvent): string {
  const prev = event.previousStatus ? event.previousStatus.toUpperCase() : 'NEW';
  const next = event.nextStatus.toUpperCase();
  const tag = event.nextStatus === 'up' ? 'RECOVERY' : event.nextStatus === 'down' ? 'DOWN' : 'DEGRADED';
  return `[${tag}] ${event.serviceName}: ${prev} → ${next}`;
}

export function formatDiscordPayload(event: AlertTransitionEvent): Record<string, unknown> {
  const color =
    event.nextStatus === 'down' ? 0xef4444 : event.nextStatus === 'degraded' ? 0xf59e0b : 0x10b981;
  return {
    embeds: [
      {
        title: transitionHeadline(event),
        description: event.summary,
        color,
        ...(event.link ? { url: event.link } : {}),
        fields: [
          { name: 'Service ID', value: `\`${event.serviceId}\``, inline: true },
          { name: 'Provider', value: event.provider, inline: true },
          { name: 'Latency', value: `${event.latencyMs} ms`, inline: true },
        ],
        timestamp: new Date(event.transitionedAt).toISOString(),
        footer: { text: 'sYntinel Alerting' },
      },
    ],
  };
}

export function formatSlackPayload(event: AlertTransitionEvent): Record<string, unknown> {
  const headline = transitionHeadline(event);
  return {
    text: `${headline} — ${event.summary} (${event.latencyMs} ms)`,
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: headline, emoji: false },
      },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: event.summary },
        fields: [
          { type: 'mrkdwn', text: `*Service:*\n\`${event.serviceId}\`` },
          { type: 'mrkdwn', text: `*Latency:*\n${event.latencyMs} ms` },
          { type: 'mrkdwn', text: `*Provider:*\n${event.provider}` },
        ],
      },
    ],
  };
}

export function formatNtfyRequest(
  event: AlertTransitionEvent,
  topicUrl: string,
): { url: string; headers: Record<string, string>; body: string } {
  const priority =
    event.nextStatus === 'down' ? '5' : event.nextStatus === 'degraded' ? '4' : '3';
  const tags =
    event.nextStatus === 'down'
      ? 'rotating_light,warning'
      : event.nextStatus === 'degraded'
        ? 'warning'
        : 'white_check_mark';
  const headers: Record<string, string> = {
    Title: transitionHeadline(event),
    Priority: priority,
    Tags: tags,
    'Content-Type': 'text/plain; charset=utf-8',
  };
  if (event.link) {
    headers['Click'] = event.link;
  }
  const body = `${event.summary}\nService: ${event.serviceId} | Provider: ${event.provider} | Latency: ${event.latencyMs} ms`;
  return { url: topicUrl, headers, body };
}

export async function dispatchAlertEvent(
  event: AlertTransitionEvent,
  config: AlertWebhookConfig,
): Promise<{ delivered: number; failed: number }> {
  const tasks: Array<Promise<{ target: string; ok: boolean }>> = [];

  if (config.discordWebhookUrl) {
    const url = config.discordWebhookUrl;
    tasks.push(
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formatDiscordPayload(event)),
        signal: AbortSignal.timeout(ALERT_REQUEST_TIMEOUT_MS),
      })
        .then((res) => {
          if (!res.ok) {
            console.error(`Discord webhook failed with HTTP ${res.status} for ${event.serviceId}`);
            return { target: 'discord', ok: false };
          }
          return { target: 'discord', ok: true };
        })
        .catch((err) => {
          console.error(`Discord webhook error for ${event.serviceId}:`, err);
          return { target: 'discord', ok: false };
        }),
    );
  }

  if (config.slackWebhookUrl) {
    const url = config.slackWebhookUrl;
    tasks.push(
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formatSlackPayload(event)),
        signal: AbortSignal.timeout(ALERT_REQUEST_TIMEOUT_MS),
      })
        .then((res) => {
          if (!res.ok) {
            console.error(`Slack webhook failed with HTTP ${res.status} for ${event.serviceId}`);
            return { target: 'slack', ok: false };
          }
          return { target: 'slack', ok: true };
        })
        .catch((err) => {
          console.error(`Slack webhook error for ${event.serviceId}:`, err);
          return { target: 'slack', ok: false };
        }),
    );
  }

  if (config.ntfyTopicUrl) {
    const ntfy = formatNtfyRequest(event, config.ntfyTopicUrl);
    tasks.push(
      fetch(ntfy.url, {
        method: 'POST',
        headers: ntfy.headers,
        body: ntfy.body,
        signal: AbortSignal.timeout(ALERT_REQUEST_TIMEOUT_MS),
      })
        .then((res) => {
          if (!res.ok) {
            console.error(`ntfy webhook failed with HTTP ${res.status} for ${event.serviceId}`);
            return { target: 'ntfy', ok: false };
          }
          return { target: 'ntfy', ok: true };
        })
        .catch((err) => {
          console.error(`ntfy webhook error for ${event.serviceId}:`, err);
          return { target: 'ntfy', ok: false };
        }),
    );
  }

  const settled = await Promise.all(tasks);
  let delivered = 0;
  let failed = 0;
  for (const r of settled) {
    if (r.ok) delivered += 1;
    else failed += 1;
  }
  return { delivered, failed };
}

export async function loadLatestStatusesMap(db: D1Database): Promise<Map<string, ServiceStatus>> {
  const result = await db
    .prepare(`SELECT service_id, status FROM service_latest_status`)
    .all<LatestStatusRow>();
  const map = new Map<string, ServiceStatus>();
  for (const row of result.results ?? []) {
    map.set(row.service_id, row.status);
  }
  return map;
}

async function loadAlertStatesMap(
  db: D1Database,
  serviceIds: string[],
): Promise<Map<string, AlertStateEntry>> {
  const map = new Map<string, AlertStateEntry>();
  if (serviceIds.length === 0) {
    return map;
  }
  const placeholders = serviceIds.map(() => '?').join(', ');
  const res = await db
    .prepare(
      `SELECT service_id, last_alerted_status, last_alerted_at
       FROM service_alert_state
       WHERE service_id IN (${placeholders})`,
    )
    .bind(...serviceIds)
    .all<AlertStateRow>();
  for (const row of res.results ?? []) {
    map.set(row.service_id, {
      status: row.last_alerted_status,
      alertedAt: row.last_alerted_at,
    });
  }
  return map;
}

export async function processAlertTransitions(
  db: D1Database,
  previousStatuses: Map<string, ServiceStatus>,
  outages: OutageDto[],
  provider: string,
  config: AlertWebhookConfig,
  nowMs = Date.now(),
): Promise<{ detected: number; dispatched: number; suppressed: number; failed: number }> {
  if (!hasConfiguredWebhook(config)) {
    return { detected: 0, dispatched: 0, suppressed: 0, failed: 0 };
  }

  const detectedEvents = detectTransitionsFromStatuses(previousStatuses, outages, provider, nowMs);
  if (detectedEvents.length === 0) {
    return { detected: 0, dispatched: 0, suppressed: 0, failed: 0 };
  }

  const allowlist = parseAllowlist(config.serviceAllowlist);
  const candidateIds = detectedEvents
    .filter((e) => isServiceAllowed(e, allowlist))
    .map((e) => e.serviceId);

  const alertStates = await loadAlertStatesMap(db, candidateIds);
  const { toSend, suppressed } = filterAlertableTransitions(detectedEvents, alertStates, {
    allowlist,
    cooldownMs: config.cooldownMs ?? DEFAULT_ALERT_COOLDOWN_MS,
    nowMs,
  });

  if (toSend.length === 0) {
    return { detected: detectedEvents.length, dispatched: 0, suppressed, failed: 0 };
  }

  const upsertSql = `INSERT INTO service_alert_state (service_id, last_alerted_status, last_alerted_at) VALUES (?, ?, ?) ON CONFLICT(service_id) DO UPDATE SET last_alerted_status = excluded.last_alerted_status, last_alerted_at = excluded.last_alerted_at`;
  const statements = [];
  let dispatched = 0;
  let failed = 0;

  for (const event of toSend) {
    const outcome = await dispatchAlertEvent(event, config);
    failed += outcome.failed;
    if (outcome.delivered > 0) {
      dispatched += 1;
      statements.push(db.prepare(upsertSql).bind(event.serviceId, event.nextStatus, nowMs));
    }
  }

  if (statements.length > 0) {
    await db.batch(statements);
  }

  return { detected: detectedEvents.length, dispatched, suppressed, failed };
}
