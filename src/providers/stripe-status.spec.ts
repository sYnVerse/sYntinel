import { describe, expect, it } from 'vitest';
import { parseStripeStatus, STRIPE_STATUS_PAGE_URL } from './stripe-status';

describe('parseStripeStatus', () => {
  const fixedNow = Date.parse('2026-12-20T12:00:00Z');

  it('emits a single operational Stripe item when largestatus is up', () => {
    const out = parseStripeStatus(
      {
        largestatus: 'up',
        message: 'All Stripe services are operating normally.',
        time: '2026-12-20T11:55:00Z',
        statuses: {
          api: 'up',
          webhooks: 'up',
          dashboard: 'up',
          stripejs: 'up',
          checkout: 'up',
          supportsite: 'up',
        },
      },
      fixedNow,
      58,
    );

    expect(out.length).toBe(1);
    expect(out[0]).toMatchObject({
      id: 'stripe-status',
      title: 'Stripe',
      status: 'up',
      platform: 'stripe',
      service: 'stripe',
      link: STRIPE_STATUS_PAGE_URL,
      latencyMs: 58,
      timestamp: Date.parse('2026-12-20T11:55:00Z'),
    });
    expect(out[0].thumbnail).toBe('https://cdn.simpleicons.org/stripe/10B981');
    expect(Math.abs(out[0].latitude - 37.6547)).toBeLessThan(0.5);
    expect(Math.abs(out[0].longitude - -122.4077)).toBeLessThan(0.5);
  });

  it('rolls up degraded and down statuses and lists impacted component keys', () => {
    const degraded = parseStripeStatus(
      {
        largestatus: 'degraded',
        message: 'Elevated latency on webhook deliveries.',
        time: '2026-12-20T11:50:00Z',
        statuses: {
          api: 'up',
          webhooks: 'degraded',
          dashboard: 'degraded',
          checkout: 'up',
        },
      },
      fixedNow,
      190,
    );
    expect(degraded[0].status).toBe('degraded');
    expect(degraded[0].description).toContain('Impacted: webhooks, dashboard.');
    expect(degraded[0].description).toContain('Elevated latency on webhook deliveries.');

    const down = parseStripeStatus(
      {
        largestatus: 'up',
        message: 'API requests failing.',
        time: Math.floor(fixedNow / 1000),
        statuses: {
          api: 'down',
          checkout: 'degraded',
          dashboard: 'up',
        },
      },
      fixedNow,
      400,
    );
    expect(down[0].status).toBe('down');
    expect(down[0].description).toContain('Impacted: api, checkout.');
    expect(down[0].timestamp).toBe(fixedNow);
  });

  it('returns an empty array for malformed payloads', () => {
    expect(parseStripeStatus(null, fixedNow)).toEqual([]);
    expect(parseStripeStatus(undefined, fixedNow)).toEqual([]);
    expect(parseStripeStatus([], fixedNow)).toEqual([]);
    expect(parseStripeStatus('bad', fixedNow)).toEqual([]);
  });
});
