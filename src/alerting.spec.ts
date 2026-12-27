import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import worker from './workers';
import {
  DEFAULT_ALERT_COOLDOWN_MS,
  detectTransitionsFromStatuses,
  filterAlertableTransitions,
  formatDiscordPayload,
  formatNtfyRequest,
  formatSlackPayload,
  parseAllowlist,
  processAlertTransitions,
  resolveAlertConfig,
  type AlertStateEntry,
  type AlertTransitionEvent,
} from './alerting';
import type { D1Database, D1PreparedStatement, D1Result } from './history';
import type { OutageDto } from './app/outage.models';

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

const dummyCtx: ExecutionContext = {
  waitUntil: () => {},
  passThroughOnException: () => {},
};

const NOW_MS = Date.UTC(2026, 11, 24, 12, 0, 0);

function makeOutage(overrides: Partial<OutageDto> = {}): OutageDto {
  return {
    id: 'statuspage-cloudflare',
    title: 'Cloudflare',
    description: 'Elevated 5xx errors in FRA.',
    link: 'https://www.cloudflarestatus.com',
    thumbnail: 'https://cdn.simpleicons.org/cloudflare/EF4444',
    latencyMs: 3200,
    latitude: 50.11,
    longitude: 8.68,
    platform: 'public-feeds',
    status: 'down',
    service: 'cloudflare',
    timestamp: NOW_MS,
    ...overrides,
  };
}

function createMockAlertDb(
  initialStates: Record<string, AlertStateEntry> = {},
  initialLatest: Record<string, 'up' | 'degraded' | 'down'> = {},
) {
  const states = new Map<string, AlertStateEntry>(Object.entries(initialStates));
  const latest = new Map<string, 'up' | 'degraded' | 'down'>(Object.entries(initialLatest));
  const upsertedAlerts: Array<{ serviceId: string; status: string; alertedAt: number }> = [];

  const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatement => ({
    bind: (...values: unknown[]) => makeStmt(sql, values),
    all: async <T>(): Promise<D1Result<T>> => {
      if (sql.includes('FROM service_latest_status')) {
        return {
          results: Array.from(latest.entries()).map(([service_id, status]) => ({
            service_id,
            status,
          })) as unknown as T[],
          success: true,
        };
      }
      if (sql.includes('FROM service_alert_state')) {
        const wanted = new Set(params.map(String));
        return {
          results: Array.from(states.entries())
            .filter(([id]) => wanted.has(id))
            .map(([service_id, st]) => ({
              service_id,
              last_alerted_status: st.status,
              last_alerted_at: st.alertedAt,
            })) as unknown as T[],
          success: true,
        };
      }
      return { results: [], success: true };
    },
    first: async <T>(): Promise<T | null> => null,
    run: async (): Promise<D1Result> => {
      if (sql.includes('INSERT INTO service_alert_state')) {
        const [serviceId, status, alertedAt] = params;
        states.set(String(serviceId), {
          status: status as 'up' | 'degraded' | 'down',
          alertedAt: Number(alertedAt),
        });
        upsertedAlerts.push({
          serviceId: String(serviceId),
          status: String(status),
          alertedAt: Number(alertedAt),
        });
      }
      return { results: [], success: true };
    },
  });

  const db: D1Database = {
    prepare: (sql: string) => makeStmt(sql),
    batch: async (stmts) => {
      for (const s of stmts) {
        await s.run();
      }
      return [];
    },
  };

  return { db, states, upsertedAlerts };
}

describe('State-change alerting webhooks (src/alerting.ts)', () => {
  let fetchSpy: MockInstance<typeof globalThis.fetch>;
  let consoleErrorSpy: MockInstance<typeof console.error>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('detects genuine transitions and ignores initial up baseline', () => {
    const prev = new Map<string, 'up' | 'degraded' | 'down'>([
      ['svc-down', 'up'],
      ['svc-deg', 'up'],
      ['svc-esc', 'degraded'],
      ['svc-rec', 'down'],
      ['svc-same', 'degraded'],
    ]);

    const events = detectTransitionsFromStatuses(
      prev,
      [
        makeOutage({ id: 'svc-down', status: 'down' }),
        makeOutage({ id: 'svc-deg', status: 'degraded' }),
        makeOutage({ id: 'svc-esc', status: 'down' }),
        makeOutage({ id: 'svc-rec', status: 'up' }),
        makeOutage({ id: 'svc-same', status: 'degraded' }),
        makeOutage({ id: 'svc-new-up', status: 'up' }),
        makeOutage({ id: 'svc-new-down', status: 'down' }),
      ],
      'public-feeds',
      NOW_MS,
    );

    expect(
      events.map((e) => `${e.serviceId}:${e.previousStatus ?? 'null'}->${e.nextStatus}`),
    ).toEqual([
      'svc-down:up->down',
      'svc-deg:up->degraded',
      'svc-esc:degraded->down',
      'svc-rec:down->up',
      'svc-new-down:null->down',
    ]);
  });

  it('applies deduplication, cooldown flapping protection, immediate escalation, recovery, and allowlist', () => {
    const baseEvent: AlertTransitionEvent = {
      serviceId: 'statuspage-cloudflare',
      serviceName: 'Cloudflare',
      provider: 'public-feeds',
      previousStatus: 'up',
      nextStatus: 'degraded',
      latencyMs: 900,
      summary: 'Minor degradation',
      transitionedAt: NOW_MS,
    };

    const states = new Map<string, AlertStateEntry>([
      ['statuspage-cloudflare', { status: 'degraded', alertedAt: NOW_MS - 60_000 }],
      ['statuspage-github', { status: 'down', alertedAt: NOW_MS - 60_000 }],
    ]);

    const { toSend, suppressed } = filterAlertableTransitions(
      [
        baseEvent, // duplicate degraded
        { ...baseEvent, nextStatus: 'down', previousStatus: 'degraded' }, // escalation inside cooldown -> allowed!
        {
          ...baseEvent,
          serviceId: 'statuspage-github',
          serviceName: 'GitHub',
          previousStatus: 'down',
          nextStatus: 'up',
        }, // recovery -> allowed!
        {
          ...baseEvent,
          serviceId: 'statuspage-slack',
          serviceName: 'Slack',
          previousStatus: 'down',
          nextStatus: 'up',
        }, // unalerted recovery -> suppressed
        {
          ...baseEvent,
          serviceId: 'statuspage-ignored',
          serviceName: 'Ignored',
          nextStatus: 'down',
        }, // blocked by allowlist
      ],
      states,
      {
        allowlist: parseAllowlist('statuspage-cloudflare, GitHub, statuspage-slack'),
        cooldownMs: DEFAULT_ALERT_COOLDOWN_MS,
        nowMs: NOW_MS,
      },
    );

    expect(toSend.map((e) => `${e.serviceId}:${e.nextStatus}`)).toEqual([
      'statuspage-cloudflare:down',
      'statuspage-github:up',
    ]);
    expect(suppressed).toBe(3);

    // Non-escalating transition within cooldown suppressed
    const flapStates = new Map<string, AlertStateEntry>([
      ['statuspage-cloudflare', { status: 'down', alertedAt: NOW_MS - 60_000 }],
    ]);
    const flap = filterAlertableTransitions(
      [{ ...baseEvent, previousStatus: 'up', nextStatus: 'degraded' }],
      flapStates,
      { allowlist: new Set(), cooldownMs: DEFAULT_ALERT_COOLDOWN_MS, nowMs: NOW_MS },
    );
    expect(flap.toSend).toHaveLength(0);
    expect(flap.suppressed).toBe(1);
  });

  it('formats Discord, Slack, and ntfy.sh payloads accurately', () => {
    const event: AlertTransitionEvent = {
      serviceId: 'statuspage-cloudflare',
      serviceName: 'Cloudflare',
      provider: 'public-feeds',
      previousStatus: 'up',
      nextStatus: 'down',
      latencyMs: 3200,
      summary: 'Edge outage in FRA.',
      link: 'https://www.cloudflarestatus.com',
      transitionedAt: NOW_MS,
    };

    const discord = formatDiscordPayload(event) as {
      embeds: Array<{ title: string; color: number }>;
    };
    expect(discord.embeds[0].title).toContain('[DOWN] Cloudflare: UP → DOWN');
    expect(discord.embeds[0].color).toBe(0xef4444);

    const slack = formatSlackPayload(event) as { text: string; blocks: unknown[] };
    expect(slack.text).toContain('Cloudflare');
    expect(slack.blocks).toHaveLength(2);

    const ntfy = formatNtfyRequest(event, 'https://ntfy.sh/syntinel-alerts');
    expect(ntfy.url).toBe('https://ntfy.sh/syntinel-alerts');
    expect(ntfy.headers['Priority']).toBe('5');
    expect(ntfy.headers['Click']).toBe('https://www.cloudflarestatus.com');
    expect(ntfy.body).toContain('Edge outage in FRA.');
  });

  it('dispatches to all configured providers, persists alert state, and isolates delivery failures', async () => {
    fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
      const host = new URL(requestUrl(input)).hostname;
      if (host === 'discord.com') return new Response('rate limited', { status: 429 });
      if (host === 'hooks.slack.com') throw new Error('network error');
      return new Response('ok', { status: 200 }); // ntfy succeeds
    });

    const { db, upsertedAlerts } = createMockAlertDb();
    const res = await processAlertTransitions(
      db,
      new Map([['statuspage-cloudflare', 'up']]),
      [makeOutage({ id: 'statuspage-cloudflare', status: 'down' })],
      'public-feeds',
      {
        discordWebhookUrl: 'https://discord.com/api/webhooks/123/abc',
        slackWebhookUrl: 'https://hooks.slack.com/services/T/B/X',
        ntfyTopicUrl: 'https://ntfy.sh/syntinel-test',
      },
      NOW_MS,
    );

    expect(res).toEqual({ detected: 1, dispatched: 1, suppressed: 0, failed: 2 });
    expect(upsertedAlerts).toEqual([
      { serviceId: 'statuspage-cloudflare', status: 'down', alertedAt: NOW_MS },
    ]);
    expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
  });

  it('does not fail scheduled Cron run when webhook delivery fails', async () => {
    fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
      const host = new URL(requestUrl(input)).hostname;
      if (host === 'api.pingdom.com') {
        return new Response(
          JSON.stringify({
            checks: [{ id: 1, name: 'GitHub', status: 'down', lastresponsetime: 5000 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('error', { status: 500 });
    });

    const { db } = createMockAlertDb({}, { 'pingdom-1': 'up' });
    await expect(
      worker.scheduled(
        { scheduledTime: NOW_MS, cron: '*/5 * * * *' },
        {
          DB: db,
          PINGDOM_API_KEY: 'test-key',
          NTFY_TOPIC_URL: 'https://ntfy.sh/syntinel-fail',
        },
        dummyCtx,
      ),
    ).resolves.toBeUndefined();

    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('resolves cooldown and skips invalid webhook URLs', () => {
    const cfg = resolveAlertConfig({
      DISCORD_WEBHOOK_URL: 'not-a-url',
      SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/a/b/c',
      ALERT_COOLDOWN_SECONDS: '300',
    });
    expect(cfg.discordWebhookUrl).toBeUndefined();
    expect(cfg.slackWebhookUrl).toBe('https://hooks.slack.com/services/a/b/c');
    expect(cfg.cooldownMs).toBe(300_000);
  });
});
