import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import worker, { type Env, type OutageDto } from './workers';

declare global {
  interface ExecutionContext {
    waitUntil(promise: Promise<unknown>): void;
    passThroughOnException(): void;
  }
}

const dummyCtx: ExecutionContext = {
  waitUntil: () => {},
  passThroughOnException: () => {},
};

function makeRequest(path: string, init?: RequestInit & { origin?: string }): Request {
  const { origin, ...rest } = init ?? {};
  const req = new Request(`https://syntinel.example${path}`, rest);
  if (origin !== undefined) {
    // Origin is a forbidden request header in browser/jsdom Fetch; stub headers.get for unit tests.
    const origGet = req.headers.get.bind(req.headers);
    vi.spyOn(req.headers, 'get').mockImplementation((name: string) =>
      name.toLowerCase() === 'origin' ? origin : origGet(name),
    );
  }
  return req;
}

describe('Cloudflare Worker (src/workers.ts)', () => {
  let fetchSpy: MockInstance<typeof globalThis.fetch>;
  let consoleErrorSpy: MockInstance<typeof console.error>;
  let consoleWarnSpy: MockInstance<typeof console.warn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch');
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('CORS and routing', () => {
    it('responds to OPTIONS preflight with CORS headers reflecting Origin', async () => {
      const req = makeRequest('/api/outages', {
        method: 'OPTIONS',
        origin: 'https://app.example.com',
      });
      const res = await worker.fetch(req, {}, dummyCtx);

      expect(res.status).toBe(200);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.com');
      expect(res.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST, OPTIONS');
      expect(res.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type, Authorization');
      expect(res.headers.get('Access-Control-Max-Age')).toBe('86400');
    });

    it('defaults CORS Allow-Origin to * when Origin header is missing', async () => {
      const res = await worker.fetch(makeRequest('/api/outages', { method: 'OPTIONS' }), {}, dummyCtx);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    });

    it('delegates non-API paths to env.ASSETS.fetch when bound', async () => {
      const assetRes = new Response('<html>SPA</html>', { status: 200 });
      const assetsFetch = vi.fn().mockResolvedValue(assetRes);
      const req = makeRequest('/index.html');

      const res = await worker.fetch(req, { ASSETS: { fetch: assetsFetch } }, dummyCtx);

      expect(assetsFetch).toHaveBeenCalledTimes(1);
      expect(assetsFetch).toHaveBeenCalledWith(req);
      expect(res).toBe(assetRes);
    });

    it('returns 404 for non-API paths when env.ASSETS is not bound', async () => {
      const res = await worker.fetch(makeRequest('/unknown-route'), {}, dummyCtx);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe('Not Found');
    });
  });

  describe('simulated mode', () => {
    it('falls back to simulated outages with required headers when no API keys are configured and public feeds fail', async () => {
      fetchSpy.mockRejectedValue(new Error('network unavailable'));
      const req = makeRequest('/api/outages', {
        origin: 'https://syntinel.example',
      });
      const res = await worker.fetch(req, {}, dummyCtx);

      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe('application/json');
      expect(res.headers.get('Cache-Control')).toBe('public, max-age=10');
      expect(res.headers.get('X-sYntinel-Mode')).toBe('simulated');
      expect(res.headers.get('X-sYntinel-Provider')).toBe('simulated');
      expect(res.headers.get('Access-Control-Expose-Headers')).toBe(
        'X-sYntinel-Mode, X-sYntinel-Provider',
      );
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://syntinel.example');
      expect(fetchSpy).toHaveBeenCalled();

      const body = (await res.json()) as OutageDto[];
      expect(body.length).toBe(11);
      for (const item of body) {
        expect(item.id.startsWith('simulated-')).toBe(true);
        expect(item.platform).toBe('simulated');
        expect(['up', 'degraded', 'down']).toContain(item.status);
        expect(Number.isFinite(item.latitude)).toBe(true);
        expect(Number.isFinite(item.longitude)).toBe(true);
        expect(item.uncertaintyKm).toBe(80);
        expect(item.latencyMs).toBeGreaterThan(0);
      }

      const slack = body.find((o) => o.id === 'simulated-slack');
      expect(slack?.thumbnail).toContain('cdn.jsdelivr.net/gh/glincker/thesvg');
      const github = body.find((o) => o.id === 'simulated-github');
      expect(github?.thumbnail).toContain('cdn.simpleicons.org/github/');
    });

    it('handles simulate=solar-flare with all services down and high latency', async () => {
      const res = await worker.fetch(makeRequest('/api/outages?simulate=solar-flare'), {}, dummyCtx);
      const body = (await res.json()) as OutageDto[];

      expect(body.length).toBe(11);
      expect(body.every((o) => o.status === 'down')).toBe(true);
      expect(body.every((o) => o.latencyMs >= 5500)).toBe(true);
      expect(body.every((o) => o.description.includes('Solar storm'))).toBe(true);
    });

    it('handles simulate=global-dns with cloudflare/aws down and others degraded', async () => {
      const res = await worker.fetch(makeRequest('/api/outages?simulate=global-dns'), {}, dummyCtx);
      const body = (await res.json()) as OutageDto[];

      for (const item of body) {
        if (item.service === 'cloudflare' || item.service === 'aws') {
          expect(item.status).toBe('down');
          expect(item.latencyMs).toBeGreaterThanOrEqual(4800);
          expect(item.description).toContain('DNS');
        } else {
          expect(item.status).toBe('degraded');
          expect(item.latencyMs).toBeGreaterThanOrEqual(1200);
        }
      }
    });

    it('handles simulate=aws-collapse with aws down, dependents degraded, others up', async () => {
      const res = await worker.fetch(makeRequest('/api/outages?simulate=aws-collapse'), {}, dummyCtx);
      const body = (await res.json()) as OutageDto[];

      for (const item of body) {
        if (item.service === 'aws') {
          expect(item.status).toBe('down');
          expect(item.description).toContain('EBS Storage');
        } else if (['vercel', 'heroku', 'slack'].includes(item.service)) {
          expect(item.status).toBe('degraded');
          expect(item.description).toContain('AWS');
        } else {
          expect(item.status).toBe('up');
        }
      }
    });

    it('forces simulated mode when disaster override is active even with live API keys', async () => {
      fetchSpy.mockResolvedValue(new Response(JSON.stringify({ checks: [] }), { status: 200 }));
      const env: Env = { PINGDOM_API_KEY: 'live-key' };

      const res = await worker.fetch(makeRequest('/api/outages?simulate=solar-flare'), env, dummyCtx);
      expect(res.headers.get('X-sYntinel-Mode')).toBe('simulated');
      expect(res.headers.get('X-sYntinel-Provider')).toBe('simulated');
      const body = (await res.json()) as OutageDto[];
      expect(body.every((o) => o.status === 'down')).toBe(true);
    });
  });

  describe('Pingdom integration', () => {
    it('fetches checks with Bearer auth, skips paused checks, and maps statuses/fields', async () => {
      fetchSpy.mockResolvedValue(
        new Response(
          JSON.stringify({
            checks: [
              {
                id: 101,
                name: 'GitHub Tokyo Edge',
                status: 'down',
                hostname: 'api.github.com',
                lastresponsetime: 4200,
                laststatuschangetime: 1700000000,
              },
              {
                id: 102,
                name: 'Slack EU London',
                status: 'unconfirmed',
                hostname: 'slack.com',
                lastresponsetime: 0,
              },
              {
                id: 103,
                name: 'Paused Check',
                status: 'paused',
              },
              {
                id: 104,
                name: 'Unknown Location Check',
                status: 'up',
              },
            ],
          }),
          { status: 200 },
        ),
      );

      const res = await worker.fetch(
        makeRequest('/api/outages'),
        { PINGDOM_API_TOKEN: '  pingdom-secret  ' },
        dummyCtx,
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://api.pingdom.com/api/3.1/checks', {
        headers: { Authorization: 'Bearer pingdom-secret' },
      });
      expect(res.headers.get('X-sYntinel-Mode')).toBe('live');
      expect(res.headers.get('X-sYntinel-Provider')).toBe('pingdom');

      const body = (await res.json()) as OutageDto[];
      expect(body.length).toBe(3);

      const github = body.find((o) => o.id === 'pingdom-101')!;
      expect(github.status).toBe('down');
      expect(github.latencyMs).toBe(4200);
      expect(github.platform).toBe('pingdom');
      expect(github.service).toBe('github');
      expect(github.timestamp).toBe(1700000000 * 1000);
      expect(github.description).toContain('DOWN');
      expect(github.description).toContain('api.github.com');

      const slack = body.find((o) => o.id === 'pingdom-102')!;
      expect(slack.status).toBe('degraded');
      expect(slack.latencyMs).toBe(800);
      expect(slack.thumbnail).toContain('cdn.jsdelivr.net');

      const unknown = body.find((o) => o.id === 'pingdom-104')!;
      expect(unknown.status).toBe('up');
      expect(unknown.latencyMs).toBe(75);
      expect(unknown.service).toBe('statusgator');
      expect(unknown.description).toBe('System operational. All health checks passing.');
    });

    it('falls back to simulated mode when Pingdom returns non-OK HTTP status', async () => {
      fetchSpy.mockResolvedValue(new Response('Unauthorized', { status: 401 }));

      const res = await worker.fetch(
        makeRequest('/api/outages'),
        { PINGDOM_API_KEY: 'bad-key' },
        dummyCtx,
      );

      expect(res.headers.get('X-sYntinel-Mode')).toBe('simulated');
      expect(res.headers.get('X-sYntinel-Provider')).toBe('simulated');
      expect(consoleErrorSpy).toHaveBeenCalled();
    });
  });

  describe('StatusGator v3 integration', () => {
    it('fetches boards and monitors in parallel, deduplicates, and maps statuses', async () => {
      fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === 'https://statusgator.com/api/v3/boards') {
          return new Response(
            JSON.stringify({ data: [{ id: 'board-1' }, { id: 'board-2' }, { id: 'board-3' }] }),
            { status: 200 },
          );
        }
        if (url === 'https://statusgator.com/api/v3/boards/board-1/monitors') {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'mon-1',
                  display_name: 'Cloudflare Berlin',
                  filtered_status: 'down',
                  last_details: 'Major DNS outage',
                  home_url: 'https://www.cloudflarestatus.com',
                  updated_at: '2026-01-01T12:00:00Z',
                },
                {
                  id: 'mon-2',
                  name: 'OpenAI API',
                  unfiltered_status: 'maintenance',
                  last_message: 'Scheduled maintenance',
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url === 'https://statusgator.com/api/v3/boards/board-2/monitors') {
          return new Response(
            JSON.stringify({
              data: [
                { id: 'mon-1', display_name: 'Cloudflare Berlin Duplicate', filtered_status: 'up' },
                {
                  id: 'mon-3',
                  attributes: { name: 'Azure Core', status: 'warn', description: 'Latency spikes' },
                  icon_url: 'https://example.com/azure.png',
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url === 'https://statusgator.com/api/v3/boards/board-3/monitors') {
          return new Response('Server error', { status: 500 });
        }
        return new Response('Not Found', { status: 404 });
      });

      const res = await worker.fetch(
        makeRequest('/api/outages'),
        { STATUSGATOR_API_KEY: 'sg-token' },
        dummyCtx,
      );

      expect(res.headers.get('X-sYntinel-Mode')).toBe('live');
      expect(res.headers.get('X-sYntinel-Provider')).toBe('statusgator');
      expect(consoleWarnSpy).toHaveBeenCalled();

      const body = (await res.json()) as OutageDto[];
      expect(body.length).toBe(3);

      const cf = body.find((o) => o.id === 'statusgator-mon-1')!;
      expect(cf.title).toBe('Cloudflare Berlin');
      expect(cf.status).toBe('down');
      expect(cf.latencyMs).toBe(4500);
      expect(cf.description).toBe('Major DNS outage');
      expect(cf.link).toBe('https://www.cloudflarestatus.com');
      expect(cf.timestamp).toBe(Date.parse('2026-01-01T12:00:00Z'));

      const openai = body.find((o) => o.id === 'statusgator-mon-2')!;
      expect(openai.status).toBe('degraded');
      expect(openai.latencyMs).toBe(1200);
      expect(openai.service).toBe('openai');

      const azure = body.find((o) => o.id === 'statusgator-mon-3')!;
      expect(azure.title).toBe('Azure Core');
      expect(azure.status).toBe('degraded');
      expect(azure.service).toBe('microsoftazure');
      expect(azure.thumbnail).toBe('https://example.com/azure.png');
    });

    it('falls back to simulated mode when StatusGator boards endpoint fails', async () => {
      fetchSpy.mockResolvedValue(new Response('Bad Gateway', { status: 502 }));

      const res = await worker.fetch(
        makeRequest('/api/outages'),
        { STATUSGATOR_API_TOKEN: 'sg-token' },
        dummyCtx,
      );

      expect(res.headers.get('X-sYntinel-Mode')).toBe('simulated');
      expect(res.headers.get('X-sYntinel-Provider')).toBe('simulated');
      expect(consoleErrorSpy).toHaveBeenCalled();
    });
  });

  describe('public-feeds integration and fallback precedence', () => {
    const origCachesDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');

    afterEach(() => {
      if (origCachesDescriptor) {
        Object.defineProperty(globalThis, 'caches', origCachesDescriptor);
      } else {
        delete (globalThis as { caches?: unknown }).caches;
      }
    });

    function mockPublicFeedResponses(): void {
      fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
        const parsedUrl = new URL(String(input));
        const { hostname, pathname } = parsedUrl;
        if (hostname === 'status.cloud.google.com' && pathname === '/incidents.json') {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (hostname === 'api.ioda.inetintel.cc.gatech.edu') {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (pathname.endsWith('/api/v2/summary.json')) {
          return new Response(
            JSON.stringify({
              page: { updated_at: '2026-12-19T12:00:00Z' },
              status: { indicator: 'none', description: 'All Systems Operational' },
              incidents: [],
              components: [],
            }),
            { status: 200 },
          );
        }
        return new Response('Not Found', { status: 404 });
      });
    }

    it('returns live public-feeds with 60s caching headers and reuses caches.default on subsequent hits', async () => {
      mockPublicFeedResponses();
      let cachedResponse: Response | undefined;
      const matchMock = vi.fn(async () => cachedResponse?.clone());
      const putMock = vi.fn(async (_req: Request, res: Response) => {
        cachedResponse = res;
      });
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: { match: matchMock, put: putMock } },
      });

      const waitUntilPromises: Promise<unknown>[] = [];
      const ctx: ExecutionContext = {
        waitUntil: (p: Promise<unknown>) => {
          waitUntilPromises.push(p);
        },
        passThroughOnException: () => {},
      };

      const first = await worker.fetch(makeRequest('/api/outages'), {}, ctx);
      expect(first.status).toBe(200);
      expect(first.headers.get('X-sYntinel-Mode')).toBe('live');
      expect(first.headers.get('X-sYntinel-Provider')).toBe('public-feeds');
      expect(first.headers.get('Cache-Control')).toBe('public, max-age=60');
      const firstBody = (await first.json()) as OutageDto[];
      expect(firstBody.length).toBe(15); // 12 Statuspage + 3 GCP anchors
      await Promise.all(waitUntilPromises);

      const callsAfterMiss = fetchSpy.mock.calls.length;
      expect(callsAfterMiss).toBe(14);
      expect(matchMock).toHaveBeenCalledTimes(1);
      expect(putMock).toHaveBeenCalledTimes(1);

      const second = await worker.fetch(makeRequest('/api/outages'), {}, ctx);
      expect(second.status).toBe(200);
      expect(second.headers.get('X-sYntinel-Mode')).toBe('live');
      expect(second.headers.get('X-sYntinel-Provider')).toBe('public-feeds');
      expect(second.headers.get('Cache-Control')).toBe('public, max-age=60');
      expect(fetchSpy.mock.calls.length).toBe(callsAfterMiss);
      expect(matchMock).toHaveBeenCalledTimes(2);
    });

    it('falls back gracefully when caches.default match and put throw', async () => {
      mockPublicFeedResponses();
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: {
          default: {
            match: vi.fn().mockRejectedValue(new Error('cache match failed')),
            put: vi.fn().mockRejectedValue(new Error('cache put failed')),
          },
        },
      });

      const res = await worker.fetch(makeRequest('/api/outages'), {}, dummyCtx);
      expect(res.status).toBe(200);
      expect(res.headers.get('X-sYntinel-Mode')).toBe('live');
      expect(res.headers.get('X-sYntinel-Provider')).toBe('public-feeds');
      expect(consoleWarnSpy).toHaveBeenCalled();
    });

    it('falls back Pingdom -> StatusGator -> public-feeds when both paid keys are configured', async () => {
      const env: Env = {
        PINGDOM_API_KEY: 'bad-pingdom',
        STATUSGATOR_API_KEY: 'sg-token',
      };

      // Case 1: Pingdom fails, StatusGator succeeds
      fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === 'https://api.pingdom.com/api/3.1/checks') {
          return new Response('Unauthorized', { status: 401 });
        }
        if (url === 'https://statusgator.com/api/v3/boards') {
          return new Response(JSON.stringify({ data: [{ id: 'b1' }] }), { status: 200 });
        }
        if (url === 'https://statusgator.com/api/v3/boards/b1/monitors') {
          return new Response(
            JSON.stringify({
              data: [{ id: 'm1', display_name: 'GitHub', filtered_status: 'up' }],
            }),
            { status: 200 },
          );
        }
        return new Response('Not Found', { status: 404 });
      });

      const sgRes = await worker.fetch(makeRequest('/api/outages'), env, dummyCtx);
      expect(sgRes.headers.get('X-sYntinel-Mode')).toBe('live');
      expect(sgRes.headers.get('X-sYntinel-Provider')).toBe('statusgator');

      // Case 2: Both Pingdom and StatusGator fail, public-feeds succeeds
      fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
        const parsedUrl = new URL(String(input));
        const { hostname, pathname } = parsedUrl;
        if (hostname === 'api.pingdom.com' && pathname === '/api/3.1/checks') {
          return new Response('Unauthorized', { status: 401 });
        }
        if (hostname === 'statusgator.com') {
          return new Response('Bad Gateway', { status: 502 });
        }
        if (hostname === 'status.cloud.google.com' && pathname === '/incidents.json') {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (hostname === 'api.ioda.inetintel.cc.gatech.edu') {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (pathname.endsWith('/api/v2/summary.json')) {
          return new Response(
            JSON.stringify({ status: { indicator: 'none', description: 'Operational' } }),
            { status: 200 },
          );
        }
        return new Response('Not Found', { status: 404 });
      });

      const publicRes = await worker.fetch(makeRequest('/api/outages'), env, dummyCtx);
      expect(publicRes.headers.get('X-sYntinel-Mode')).toBe('live');
      expect(publicRes.headers.get('X-sYntinel-Provider')).toBe('public-feeds');
    });
  });
});
