import { afterEach, describe, expect, it, vi } from 'vitest';
import { AWS_CURRENT_EVENTS_URL } from './aws-status';
import { AZURE_STATUS_FEED_URL } from './azure-status';
import { fetchPublicFeeds } from './public-feeds';
import { SLACK_STATUS_URL } from './slack-status';

describe('fetchPublicFeeds TTFB measurement', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('measures latencyMs before slow res.json() body read', async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === SLACK_STATUS_URL) {
        now = 1042;
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => {
            now = 2500;
            return { status: 'ok', active_incidents: [] };
          },
        } as unknown as Response;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const outages = await fetchPublicFeeds();
    expect(outages.find((o) => o.service === 'slack')?.latencyMs).toBe(42);
  });

  it('measures latencyMs before slow res.text() body read', async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === AZURE_STATUS_FEED_URL) {
        now = 1055;
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/rss+xml' }),
          text: async () => {
            now = 3200;
            return '<rss><channel></channel></rss>';
          },
        } as unknown as Response;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const outages = await fetchPublicFeeds();
    expect(outages.length).toBeGreaterThan(0);
    expect(outages[0].latencyMs).toBe(55);
  });

  it('measures latencyMs before slow res.arrayBuffer() body read', async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === AWS_CURRENT_EVENTS_URL) {
        now = 1067;
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          arrayBuffer: async () => {
            now = 4100;
            return new TextEncoder().encode('[]').buffer;
          },
        } as unknown as Response;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const outages = await fetchPublicFeeds();
    expect(outages.length).toBeGreaterThan(0);
    expect(outages[0].latencyMs).toBe(67);
  });

  it('uses a 3000ms AbortSignal timeout for upstream feed fetches', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === SLACK_STATUS_URL) {
        return new Response(JSON.stringify({ status: 'ok', active_incidents: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    await fetchPublicFeeds();
    expect(timeoutSpy).toHaveBeenCalled();
    expect(timeoutSpy.mock.calls.every(([ms]) => ms === 3000)).toBe(true);
  });
});
