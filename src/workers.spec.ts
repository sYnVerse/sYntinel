import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import worker, { type Env, type OutageDto } from './workers';
import * as customProbes from './providers/custom-probes';
import type { D1Database, D1PreparedStatement, D1Result } from './history';
import type { ServiceHistoryResponseDto } from './app/history.models';

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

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
      const res = await worker.fetch(
        makeRequest('/api/outages', { method: 'OPTIONS' }),
        {},
        dummyCtx,
      );
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    });

    it('delegates non-API paths to env.ASSETS.fetch when bound', async () => {
      const assetRes = new Response('<html>SPA</html>', { status: 200 });
      const assetsFetch = vi.fn<(...args: any[]) => any>().mockResolvedValue(assetRes);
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

    it('serves /sw.js as JavaScript with Cache-Control: no-cache and nosniff', async () => {
      const assetRes = new Response("self.addEventListener('install', () => {});", {
        status: 200,
        headers: {
          'Content-Type': 'text/javascript',
          'Cache-Control': 'public, max-age=3600',
        },
      });
      const assetsFetch = vi.fn<(...args: any[]) => any>().mockResolvedValue(assetRes);
      const req = makeRequest('/sw.js');

      const res = await worker.fetch(req, { ASSETS: { fetch: assetsFetch } }, dummyCtx);

      expect(assetsFetch).toHaveBeenCalledWith(req);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe('application/javascript; charset=utf-8');
      expect(res.headers.get('Cache-Control')).toBe('no-cache');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(await res.text()).toContain('install');
    });

    it('supports HEAD /sw.js and rejects non-GET/HEAD with 405', async () => {
      const assetsFetch = vi.fn<(...args: any[]) => any>().mockResolvedValue(
        new Response(null, {
          status: 200,
          headers: { 'Content-Type': 'application/javascript' },
        }),
      );
      const headRes = await worker.fetch(
        makeRequest('/sw.js', { method: 'HEAD' }),
        { ASSETS: { fetch: assetsFetch } },
        dummyCtx,
      );
      expect(headRes.status).toBe(200);
      expect(headRes.headers.get('Content-Type')).toBe('application/javascript; charset=utf-8');
      expect(headRes.headers.get('Cache-Control')).toBe('no-cache');

      const postRes = await worker.fetch(
        makeRequest('/sw.js', { method: 'POST' }),
        { ASSETS: { fetch: assetsFetch } },
        dummyCtx,
      );
      expect(postRes.status).toBe(405);
      expect(postRes.headers.get('Allow')).toBe('GET, HEAD');
    });

    it('returns 404 for /sw.js when ASSETS falls through to SPA HTML or is unbound', async () => {
      const htmlFallback = new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
      const assetsFetch = vi.fn<(...args: any[]) => any>().mockResolvedValue(htmlFallback);
      const fallbackRes = await worker.fetch(
        makeRequest('/sw.js'),
        { ASSETS: { fetch: assetsFetch } },
        dummyCtx,
      );
      expect(fallbackRes.status).toBe(404);
      expect(fallbackRes.headers.get('Cache-Control')).toBe('no-cache');

      const unboundRes = await worker.fetch(makeRequest('/sw.js'), {}, dummyCtx);
      expect(unboundRes.status).toBe(404);
      expect(unboundRes.headers.get('Cache-Control')).toBe('no-cache');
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
        'X-sYntinel-Mode, X-sYntinel-Provider, X-sYntinel-History-Mode',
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
      const res = await worker.fetch(
        makeRequest('/api/outages?simulate=solar-flare'),
        {},
        dummyCtx,
      );
      const body = (await res.json()) as OutageDto[];

      expect(body.length).toBe(11);
      expect(body.every((o) => o.status === 'down')).toBe(true);
      expect(body.every((o) => o.latencyMs >= 5500)).toBe(true);
      expect(body.every((o) => o.description.includes('Solar storm'))).toBe(true);
    });

    it('handles simulate=global-dns with cloudflare/aws down and others degraded', async () => {
      const res = await worker.fetch(makeRequest('/api/outages?simulate=global-dns'), {}, dummyCtx);
      const body = (await res.json()) as OutageDto[];

      const downItems = body.filter(
        (item) => item.service === 'cloudflare' || item.service === 'aws',
      );
      const degradedItems = body.filter(
        (item) => item.service !== 'cloudflare' && item.service !== 'aws',
      );
      expect(
        downItems.every(
          (item) =>
            item.status === 'down' && item.latencyMs >= 4800 && item.description.includes('DNS'),
        ),
      ).toBe(true);
      expect(
        degradedItems.every((item) => item.status === 'degraded' && item.latencyMs >= 1200),
      ).toBe(true);
    });

    it('handles simulate=aws-collapse with aws down, dependents degraded, others up', async () => {
      const res = await worker.fetch(
        makeRequest('/api/outages?simulate=aws-collapse'),
        {},
        dummyCtx,
      );
      const body = (await res.json()) as OutageDto[];

      const awsItems = body.filter((item) => item.service === 'aws');
      const depItems = body.filter((item) => ['vercel', 'heroku', 'slack'].includes(item.service));
      const upItems = body.filter(
        (item) => item.service !== 'aws' && !['vercel', 'heroku', 'slack'].includes(item.service),
      );
      expect(
        awsItems.every(
          (item) => item.status === 'down' && item.description.includes('EBS Storage'),
        ),
      ).toBe(true);
      expect(
        depItems.every((item) => item.status === 'degraded' && item.description.includes('AWS')),
      ).toBe(true);
      expect(upItems.every((item) => item.status === 'up')).toBe(true);
    });

    it('forces simulated mode when disaster override is active even with live API keys', async () => {
      fetchSpy.mockResolvedValue(new Response(JSON.stringify({ checks: [] }), { status: 200 }));
      const env: Env = { PINGDOM_API_KEY: 'live-key' };

      const res = await worker.fetch(
        makeRequest('/api/outages?simulate=solar-flare'),
        env,
        dummyCtx,
      );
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
    function handleStatusGatorFixtureRequest(url: string): Response {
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
    }

    it('fetches boards and monitors in parallel, deduplicates, and maps statuses', async () => {
      fetchSpy.mockImplementation(async (input: RequestInfo | URL) =>
        handleStatusGatorFixtureRequest(requestUrl(input)),
      );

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

    function respondForPublicFeed(parsedUrl: URL): Response {
      const { hostname, pathname } = parsedUrl;
      const staticRoutes: Record<string, () => Response> = {
        'status.cloud.google.com/incidents.json': () =>
          new Response(JSON.stringify([]), { status: 200 }),
        'health.aws.amazon.com/public/currentevents': () =>
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        'slack-status.com/api/v2.0.0/current': () =>
          new Response(JSON.stringify({ status: 'ok', active_incidents: [] }), { status: 200 }),
        'status.stripe.com/current': () =>
          new Response(
            JSON.stringify({ largestatus: 'up', message: 'All operational', statuses: {} }),
            { status: 200 },
          ),
        'www.google.com/appsstatus/dashboard/incidents.json': () =>
          new Response(JSON.stringify([]), { status: 200 }),
        'azure.status.microsoft/en-us/status/feed/': () =>
          new Response(
            '<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>Azure Status</title><lastBuildDate>Sun, 20 Dec 2026 12:00:00 GMT</lastBuildDate></channel></rss>',
            { status: 200, headers: { 'Content-Type': 'text/xml' } },
          ),
        'status.cloud.microsoft/api/posts/m365Consumer': () =>
          new Response(
            JSON.stringify([
              { ServiceDisplayName: 'Microsoft 365 (Consumer)', Status: 'Operational' },
              { ServiceDisplayName: 'Outlook.com', Status: 'Operational' },
            ]),
            { status: 200 },
          ),
      };
      const exactHandler = staticRoutes[`${hostname}${pathname}`];
      if (exactHandler) return exactHandler();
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
    }

    function mockPublicFeedResponses(): void {
      fetchSpy.mockImplementation(async (input: RequestInfo | URL) =>
        respondForPublicFeed(new URL(requestUrl(input))),
      );
    }

    it('returns live public-feeds with 60s caching headers and reuses caches.default on subsequent hits', async () => {
      mockPublicFeedResponses();
      let cachedResponse: Response | undefined;
      const matchMock = vi.fn<(...args: any[]) => Promise<any>>(async () =>
        cachedResponse?.clone(),
      );
      const putMock = vi.fn<(...args: any[]) => Promise<any>>(
        async (_req: Request, res: Response) => {
          cachedResponse = res;
        },
      );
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
      expect(first.headers.get('Cache-Control')).toBe(
        'public, max-age=60, stale-while-revalidate=300',
      );
      expect(first.headers.get('X-sYntinel-Cached-At')).toBeNull();
      const firstBody = (await first.json()) as OutageDto[];
      expect(firstBody.length).toBe(31); // 18 Statuspage + 3 GCP + 1 Workspace + 3 Azure + 1 M365 + 3 AWS + 1 Slack + 1 Stripe
      await Promise.all(waitUntilPromises);

      const callsAfterMiss = fetchSpy.mock.calls.length;
      expect(callsAfterMiss).toBe(26);
      expect(matchMock).toHaveBeenCalledTimes(1);
      expect(putMock).toHaveBeenCalledTimes(1);
      expect(cachedResponse?.headers.get('Cache-Control')).toBe('public, max-age=600');
      expect(Number(cachedResponse?.headers.get('X-sYntinel-Cached-At'))).toBeGreaterThan(0);

      const second = await worker.fetch(makeRequest('/api/outages'), {}, ctx);
      expect(second.status).toBe(200);
      expect(second.headers.get('X-sYntinel-Mode')).toBe('live');
      expect(second.headers.get('X-sYntinel-Provider')).toBe('public-feeds');
      expect(second.headers.get('Cache-Control')).toBe(
        'public, max-age=60, stale-while-revalidate=300',
      );
      expect(second.headers.get('X-sYntinel-Cached-At')).toBeNull();
      expect(fetchSpy.mock.calls.length).toBe(callsAfterMiss);
      expect(matchMock).toHaveBeenCalledTimes(2);
    });

    it('returns fresh cached public-feeds (< 60s) without calling fetchPublicFeeds or scheduling refresh', async () => {
      const baseNow = Date.UTC(2026, 11, 27, 8, 0, 0);
      vi.spyOn(Date, 'now').mockReturnValue(baseNow);
      const cachedPayload: OutageDto[] = [
        {
          id: 'statuspage-github',
          title: 'GitHub',
          description: 'Operational.',
          link: 'https://www.githubstatus.com',
          thumbnail: 'https://cdn.simpleicons.org/github/10B981',
          latencyMs: 35,
          latitude: 37.7749,
          longitude: -122.4194,
          uncertaintyKm: 80,
          platform: 'statuspage',
          status: 'up',
          service: 'github',
          timestamp: baseNow - 30_000,
        },
      ];
      const cachedResponse = new Response(JSON.stringify(cachedPayload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
          'X-sYntinel-Cached-At': String(baseNow - 30_000),
          'X-sYntinel-Mode': 'live',
          'X-sYntinel-Provider': 'public-feeds',
        },
      });
      const matchMock = vi.fn<(...args: any[]) => Promise<any>>(async () => cachedResponse.clone());
      const putMock = vi.fn<(...args: any[]) => Promise<any>>(async () => {});
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: { match: matchMock, put: putMock } },
      });

      const waitUntilSpy = vi.fn<(...args: any[]) => any>();
      const ctx: ExecutionContext = {
        waitUntil: waitUntilSpy,
        passThroughOnException: () => {},
      };

      const res = await worker.fetch(makeRequest('/api/outages'), {}, ctx);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe(
        'public, max-age=60, stale-while-revalidate=300',
      );
      expect(res.headers.get('X-sYntinel-Cached-At')).toBeNull();
      expect(await res.json()).toEqual(cachedPayload);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(putMock).not.toHaveBeenCalled();
      // @sentry/cloudflare registers 1 flush task per request; no SWR refresh task should be added.
      expect(waitUntilSpy).toHaveBeenCalledTimes(1);
    });

    it('serves stale cached public-feeds (> 60s) immediately, schedules single background refresh via waitUntil, and updates cache', async () => {
      const baseNow = Date.UTC(2026, 11, 27, 8, 5, 0);
      vi.spyOn(Date, 'now').mockReturnValue(baseNow);
      const stalePayload: OutageDto[] = [
        {
          id: 'statuspage-github',
          title: 'GitHub',
          description: 'Cached stale entry.',
          link: 'https://www.githubstatus.com',
          thumbnail: 'https://cdn.simpleicons.org/github/10B981',
          latencyMs: 99,
          latitude: 37.7749,
          longitude: -122.4194,
          uncertaintyKm: 80,
          platform: 'statuspage',
          status: 'up',
          service: 'github',
          timestamp: baseNow - 120_000,
        },
      ];
      let storedResponse: Response = new Response(JSON.stringify(stalePayload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
          'X-sYntinel-Cached-At': String(baseNow - 120_000),
          'X-sYntinel-Mode': 'live',
          'X-sYntinel-Provider': 'public-feeds',
        },
      });
      const matchMock = vi.fn<(...args: any[]) => Promise<any>>(async () => storedResponse.clone());
      const putMock = vi.fn<(...args: any[]) => Promise<any>>(
        async (_req: Request, res: Response) => {
          storedResponse = res;
        },
      );
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: { match: matchMock, put: putMock } },
      });

      let resolveUpstream!: () => void;
      const upstreamGate = new Promise<void>((resolve) => {
        resolveUpstream = resolve;
      });
      fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
        await upstreamGate;
        return respondForPublicFeed(new URL(requestUrl(input)));
      });

      const waitUntilPromises: Promise<unknown>[] = [];
      const ctx: ExecutionContext = {
        waitUntil: (p: Promise<unknown>) => {
          waitUntilPromises.push(p);
        },
        passThroughOnException: () => {},
      };

      try {
        // First stale request returns immediately with stale body and schedules refresh.
        // waitUntil receives 1 background refresh task (+1 @sentry/cloudflare flush task).
        const res1 = await worker.fetch(makeRequest('/api/outages'), {}, ctx);
        expect(res1.status).toBe(200);
        expect(res1.headers.get('Cache-Control')).toBe(
          'public, max-age=60, stale-while-revalidate=300',
        );
        expect(res1.headers.get('X-sYntinel-Cached-At')).toBeNull();
        expect(await res1.json()).toEqual(stalePayload);
        expect(waitUntilPromises).toHaveLength(2);
        expect(putMock).not.toHaveBeenCalled();

        // Burst second stale request while refresh is in flight should not schedule a duplicate refresh.
        // Only @sentry/cloudflare's flush task is added (+1, not +2).
        const res2 = await worker.fetch(makeRequest('/api/outages'), {}, ctx);
        expect(res2.status).toBe(200);
        expect(await res2.json()).toEqual(stalePayload);
        expect(waitUntilPromises).toHaveLength(3);
        expect(fetchSpy).toHaveBeenCalledTimes(26);
      } finally {
        resolveUpstream();
        await Promise.all(waitUntilPromises);
      }

      expect(putMock).toHaveBeenCalledTimes(1);
      expect(storedResponse.headers.get('Cache-Control')).toBe('public, max-age=600');
      expect(storedResponse.headers.get('X-sYntinel-Cached-At')).toBe(String(baseNow));
      const refreshed = (await storedResponse.json()) as OutageDto[];
      expect(refreshed.length).toBe(31);
    });

    it('catches background public-feeds refresh failure cleanly without rejecting waitUntil', async () => {
      const baseNow = Date.UTC(2026, 11, 27, 8, 10, 0);
      vi.spyOn(Date, 'now').mockReturnValue(baseNow);
      const stalePayload: OutageDto[] = [
        {
          id: 'statuspage-github',
          title: 'GitHub',
          description: 'Still serving stale.',
          link: 'https://www.githubstatus.com',
          thumbnail: 'https://cdn.simpleicons.org/github/10B981',
          latencyMs: 55,
          latitude: 37.7749,
          longitude: -122.4194,
          uncertaintyKm: 80,
          platform: 'statuspage',
          status: 'up',
          service: 'github',
          timestamp: baseNow - 90_000,
        },
      ];
      const staleResponse = new Response(JSON.stringify(stalePayload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
          'X-sYntinel-Cached-At': String(baseNow - 90_000),
          'X-sYntinel-Mode': 'live',
          'X-sYntinel-Provider': 'public-feeds',
        },
      });
      const putMock = vi.fn<(...args: any[]) => Promise<any>>(async () => {});
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: {
          default: {
            match: vi.fn<(...args: any[]) => Promise<any>>(async () => staleResponse.clone()),
            put: putMock,
          },
        },
      });
      fetchSpy.mockRejectedValue(new Error('upstream outage during refresh'));

      const waitUntilPromises: Promise<unknown>[] = [];
      const ctx: ExecutionContext = {
        waitUntil: (p: Promise<unknown>) => {
          waitUntilPromises.push(p);
        },
        passThroughOnException: () => {},
      };

      const res = await worker.fetch(makeRequest('/api/outages'), {}, ctx);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(stalePayload);
      expect(waitUntilPromises).toHaveLength(2);
      await expect(Promise.all(waitUntilPromises)).resolves.toBeDefined();
      expect(putMock).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        'Public feeds background refresh failed:',
        expect.any(Error),
      );
    });

    it('uses stale-while-revalidate for custom probes cache hits and deduplicates background refreshes', async () => {
      const baseNow = Date.UTC(2026, 11, 27, 8, 15, 0);
      vi.spyOn(Date, 'now').mockReturnValue(baseNow);
      const customProbesJson = JSON.stringify([
        { id: 'site', name: 'christran.io', url: 'https://christran.io' },
      ]);
      const freshFeeds = new Response(JSON.stringify([]), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
          'X-sYntinel-Cached-At': String(baseNow - 10_000),
          'X-sYntinel-Mode': 'live',
          'X-sYntinel-Provider': 'public-feeds',
        },
      });
      const staleProbes: OutageDto[] = [
        {
          id: 'custom-site',
          title: 'christran.io',
          description: 'Cached probe.',
          link: 'https://christran.io',
          thumbnail: 'data:image/svg+xml;base64,abc',
          latencyMs: 42,
          latitude: 30.2672,
          longitude: -97.7431,
          uncertaintyKm: 15,
          platform: 'custom',
          status: 'up',
          service: 'custom',
          category: 'My Services',
          httpStatus: 200,
          timestamp: baseNow - 90_000,
        },
      ];
      let storedProbesResponse = new Response(JSON.stringify(staleProbes), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
          'X-sYntinel-Cached-At': String(baseNow - 90_000),
        },
      });
      const matchMock = vi.fn<(...args: any[]) => Promise<any>>(async (req: Request) =>
        req.url.includes('custom-probes') ? storedProbesResponse.clone() : freshFeeds.clone(),
      );
      const putMock = vi.fn<(...args: any[]) => Promise<any>>(
        async (_req: Request, res: Response) => {
          storedProbesResponse = res;
        },
      );
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: { match: matchMock, put: putMock } },
      });

      let resolveProbe!: () => void;
      const probeGate = new Promise<void>((resolve) => {
        resolveProbe = resolve;
      });
      fetchSpy.mockImplementation(async () => {
        await probeGate;
        return new Response('ok', { status: 200 });
      });
      const waitUntilPromises: Promise<unknown>[] = [];
      const ctx: ExecutionContext = {
        waitUntil: (p: Promise<unknown>) => {
          waitUntilPromises.push(p);
        },
        passThroughOnException: () => {},
      };

      try {
        const res1 = await worker.fetch(
          makeRequest('/api/outages'),
          { CUSTOM_PROBES_JSON: customProbesJson },
          ctx,
        );
        const res2 = await worker.fetch(
          makeRequest('/api/outages'),
          { CUSTOM_PROBES_JSON: customProbesJson },
          ctx,
        );
        expect(await res1.json()).toEqual(staleProbes);
        expect(await res2.json()).toEqual(staleProbes);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        // 1 refresh task + 2 @sentry/cloudflare flush tasks across 2 requests.
        expect(waitUntilPromises).toHaveLength(3);
        expect(putMock).not.toHaveBeenCalled();
      } finally {
        resolveProbe();
        await Promise.all(waitUntilPromises);
      }

      expect(putMock).toHaveBeenCalledTimes(1);
      expect(storedProbesResponse.headers.get('Cache-Control')).toBe('public, max-age=600');
      expect(storedProbesResponse.headers.get('X-sYntinel-Cached-At')).toBe(String(baseNow));
    });

    it('catches background custom probes refresh failure cleanly without rejecting waitUntil', async () => {
      const baseNow = Date.UTC(2026, 11, 27, 8, 20, 0);
      vi.spyOn(Date, 'now').mockReturnValue(baseNow);
      const customProbesJson = JSON.stringify([
        { id: 'site', name: 'christran.io', url: 'https://christran.io' },
      ]);
      const freshFeeds = new Response(JSON.stringify([]), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
          'X-sYntinel-Cached-At': String(baseNow - 10_000),
          'X-sYntinel-Mode': 'live',
          'X-sYntinel-Provider': 'public-feeds',
        },
      });
      const staleProbes: OutageDto[] = [
        {
          id: 'custom-site',
          title: 'christran.io',
          description: 'Still serving stale probe.',
          link: 'https://christran.io',
          thumbnail: 'data:image/svg+xml;base64,abc',
          latencyMs: 40,
          latitude: 30.2672,
          longitude: -97.7431,
          uncertaintyKm: 15,
          platform: 'custom',
          status: 'up',
          service: 'custom',
          category: 'My Services',
          httpStatus: 200,
          timestamp: baseNow - 90_000,
        },
      ];
      const staleProbesResponse = new Response(JSON.stringify(staleProbes), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
          'X-sYntinel-Cached-At': String(baseNow - 90_000),
        },
      });
      const matchMock = vi.fn<(...args: any[]) => Promise<any>>(async (req: Request) =>
        req.url.includes('custom-probes') ? staleProbesResponse.clone() : freshFeeds.clone(),
      );
      const putMock = vi.fn<(...args: any[]) => Promise<any>>(async () => {});
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: { match: matchMock, put: putMock } },
      });
      // probeCustomEndpoint intentionally catches fetch rejections and maps them to
      // status: 'down', so spy on fetchCustomProbes to exercise the refresh catch path.
      const fetchProbesSpy = vi
        .spyOn(customProbes, 'fetchCustomProbes')
        .mockRejectedValueOnce(new Error('probe refresh failed'));

      const waitUntilPromises: Promise<unknown>[] = [];
      const ctx: ExecutionContext = {
        waitUntil: (p: Promise<unknown>) => {
          waitUntilPromises.push(p);
        },
        passThroughOnException: () => {},
      };

      const res = await worker.fetch(
        makeRequest('/api/outages'),
        { CUSTOM_PROBES_JSON: customProbesJson },
        ctx,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(staleProbes);
      expect(waitUntilPromises).toHaveLength(2);
      await expect(Promise.all(waitUntilPromises)).resolves.toBeDefined();
      expect(fetchProbesSpy).toHaveBeenCalledTimes(1);
      expect(putMock).not.toHaveBeenCalled();
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        'Custom probes background refresh failed:',
        expect.any(Error),
      );
    });

    it('treats cached public-feeds response missing X-sYntinel-Cached-At as stale and schedules background refresh', async () => {
      const baseNow = Date.UTC(2026, 11, 27, 8, 25, 0);
      vi.spyOn(Date, 'now').mockReturnValue(baseNow);
      const legacyPayload: OutageDto[] = [
        {
          id: 'statuspage-github',
          title: 'GitHub',
          description: 'Legacy cached entry.',
          link: 'https://www.githubstatus.com',
          thumbnail: 'https://cdn.simpleicons.org/github/10B981',
          latencyMs: 50,
          latitude: 37.7749,
          longitude: -122.4194,
          uncertaintyKm: 80,
          platform: 'statuspage',
          status: 'up',
          service: 'github',
          timestamp: baseNow - 30_000,
        },
      ];
      let storedResponse: Response = new Response(JSON.stringify(legacyPayload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=60',
          'X-sYntinel-Mode': 'live',
          'X-sYntinel-Provider': 'public-feeds',
        },
      });
      const matchMock = vi.fn<(...args: any[]) => Promise<any>>(async () => storedResponse.clone());
      const putMock = vi.fn<(...args: any[]) => Promise<any>>(
        async (_req: Request, res: Response) => {
          storedResponse = res;
        },
      );
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: { match: matchMock, put: putMock } },
      });
      mockPublicFeedResponses();

      const waitUntilPromises: Promise<unknown>[] = [];
      const ctx: ExecutionContext = {
        waitUntil: (p: Promise<unknown>) => {
          waitUntilPromises.push(p);
        },
        passThroughOnException: () => {},
      };

      const res = await worker.fetch(makeRequest('/api/outages'), {}, ctx);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe(
        'public, max-age=60, stale-while-revalidate=300',
      );
      expect(await res.json()).toEqual(legacyPayload);
      expect(waitUntilPromises).toHaveLength(2);
      await Promise.all(waitUntilPromises);

      expect(putMock).toHaveBeenCalledTimes(1);
      expect(storedResponse.headers.get('Cache-Control')).toBe('public, max-age=600');
      expect(storedResponse.headers.get('X-sYntinel-Cached-At')).toBe(String(baseNow));
    });

    it('falls back gracefully when caches.default match and put throw', async () => {
      mockPublicFeedResponses();
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: {
          default: {
            match: vi
              .fn<(...args: any[]) => any>()
              .mockRejectedValue(new Error('cache match failed')),
            put: vi.fn<(...args: any[]) => any>().mockRejectedValue(new Error('cache put failed')),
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
        const url = requestUrl(input);
        if (url === 'https://api.pingdom.com/api/3.1/checks') {
          return new Response('Unauthorized', { status: 401 });
        }
        if (url === 'https://statusgator.com/api/v3/boards') {
          return new Response(JSON.stringify({ data: [{ id: 'b1' }] }), { status: 200 });
        }
        if (url === 'https://statusgator.com/api/v3/boards/b1/monitors') {
          return new Response(
            JSON.stringify({ data: [{ id: 'm1', display_name: 'GitHub', filtered_status: 'up' }] }),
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
        const parsedUrl = new URL(requestUrl(input));
        if (parsedUrl.hostname === 'api.pingdom.com') {
          return new Response('Unauthorized', { status: 401 });
        }
        if (parsedUrl.hostname === 'statusgator.com') {
          return new Response('Bad Gateway', { status: 502 });
        }
        return respondForPublicFeed(parsedUrl);
      });

      const publicRes = await worker.fetch(makeRequest('/api/outages'), env, dummyCtx);
      expect(publicRes.headers.get('X-sYntinel-Mode')).toBe('live');
      expect(publicRes.headers.get('X-sYntinel-Provider')).toBe('public-feeds');
    });
  });

  describe('/api/history and scheduled cron ingestion', () => {
    function createMockWorkerD1() {
      const snapshots: Array<{
        id: number;
        service_id: string;
        service_name: string;
        provider: string;
        status: 'up' | 'degraded' | 'down';
        latency_ms: number;
        recorded_at: number;
      }> = [];
      const transitions: Array<{
        id: number;
        service_id: string;
        service_name: string;
        provider: string;
        previous_status: 'up' | 'degraded' | 'down' | null;
        next_status: 'up' | 'degraded' | 'down';
        latency_ms: number;
        summary: string;
        transitioned_at: number;
      }> = [];
      const latestStatuses = new Map<
        string,
        {
          service_id: string;
          status: 'up' | 'degraded' | 'down';
          recorded_at: number;
        }
      >();
      let nextSnapshotId = 1;
      let nextTransitionId = 1;

      const execWrite = (sql: string, params: unknown[]): D1Result<any> | null => {
        if (
          sql.startsWith(
            'INSERT INTO service_latest_status (service_id, status, recorded_at) VALUES (?, ?, ?) ON CONFLICT(service_id) DO UPDATE',
          )
        ) {
          const [service_id, status, recorded_at] = params as [
            string,
            'up' | 'degraded' | 'down',
            number,
          ];
          latestStatuses.set(service_id, { service_id, status, recorded_at });
          return { success: true, results: [] };
        }
        if (sql.startsWith('INSERT INTO status_snapshots')) {
          const [service_id, service_name, provider, status, latency_ms, recorded_at] = params as [
            string,
            string,
            string,
            'up' | 'degraded' | 'down',
            number,
            number,
          ];
          snapshots.push({
            id: nextSnapshotId++,
            service_id,
            service_name,
            provider,
            status,
            latency_ms,
            recorded_at,
          });
          return { success: true, results: [] };
        }
        if (sql.startsWith('INSERT INTO status_transitions')) {
          const [
            service_id,
            service_name,
            provider,
            previous_status,
            next_status,
            latency_ms,
            summary,
            transitioned_at,
          ] = params as [
            string,
            string,
            string,
            'up' | 'degraded' | 'down' | null,
            'up' | 'degraded' | 'down',
            number,
            string,
            number,
          ];
          transitions.push({
            id: nextTransitionId++,
            service_id,
            service_name,
            provider,
            previous_status,
            next_status,
            latency_ms,
            summary,
            transitioned_at,
          });
          return { success: true, results: [] };
        }
        if (
          sql.startsWith('DELETE FROM status_snapshots') ||
          sql.startsWith('DELETE FROM status_transitions')
        ) {
          return { success: true, results: [] };
        }
        return null;
      };

      const execRead = (sql: string, params: unknown[]): D1Result<any> => {
        if (sql.startsWith('SELECT MAX(recorded_at) AS latest FROM status_snapshots')) {
          const latest =
            snapshots.length > 0 ? Math.max(...snapshots.map((r) => r.recorded_at)) : null;
          return { success: true, results: [{ latest }] };
        }
        if (sql === 'SELECT service_id, status FROM service_latest_status') {
          return {
            success: true,
            results: Array.from(latestStatuses.values()).map((r) => ({
              service_id: r.service_id,
              status: r.status,
            })),
          };
        }
        if (sql.includes('FROM status_snapshots WHERE service_id = ?')) {
          const [serviceId, startMs, endMs] = params as [string, number, number];
          return {
            success: true,
            results: snapshots.filter(
              (r) =>
                r.service_id === serviceId && r.recorded_at >= startMs && r.recorded_at <= endMs,
            ),
          };
        }
        if (sql.includes('FROM status_snapshots WHERE recorded_at >= ?')) {
          const [startMs, endMs] = params as [number, number];
          return {
            success: true,
            results: snapshots.filter((r) => r.recorded_at >= startMs && r.recorded_at <= endMs),
          };
        }
        if (sql.includes('FROM status_transitions WHERE service_id = ?')) {
          const [serviceId, startMs, endMs, limit] = params as [string, number, number, number];
          return {
            success: true,
            results: transitions
              .filter(
                (r) =>
                  r.service_id === serviceId &&
                  r.transitioned_at >= startMs &&
                  r.transitioned_at <= endMs,
              )
              .slice(0, limit),
          };
        }
        if (sql.includes('FROM status_transitions WHERE transitioned_at >= ?')) {
          const [startMs, endMs, limit] = params as [number, number, number];
          return {
            success: true,
            results: transitions
              .filter((r) => r.transitioned_at >= startMs && r.transitioned_at <= endMs)
              .slice(0, limit),
          };
        }
        return { success: true, results: [] };
      };

      const exec = (query: string, params: unknown[]): D1Result<any> => {
        const sql = query.replace(/\s+/g, ' ').trim();
        return execWrite(sql, params) ?? execRead(sql, params);
      };

      const makeStmt = (query: string, params: unknown[] = []): D1PreparedStatement => ({
        bind: (...values: unknown[]) => makeStmt(query, values),
        all: async <T = Record<string, unknown>>() => exec(query, params) as D1Result<T>,
        first: async <T = Record<string, unknown>>() =>
          (exec(query, params).results[0] ?? null) as T | null,
        run: async () => exec(query, params),
      });

      const db: D1Database = {
        prepare: (query: string) => makeStmt(query),
        batch: async <T = Record<string, unknown>>(statements: D1PreparedStatement[]) => {
          const out: D1Result<T>[] = [];
          for (const stmt of statements) {
            out.push((await stmt.run()) as D1Result<T>);
          }
          return out;
        },
      };

      return { db, snapshots, latestStatuses, transitions };
    }

    it('returns simulated mode and headers for /api/history when env.DB is unbound', async () => {
      const res = await worker.fetch(
        makeRequest('/api/history?service=github&hours=24'),
        {},
        dummyCtx,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('public, max-age=60');
      expect(res.headers.get('X-sYntinel-History-Mode')).toBe('simulated');
      expect(res.headers.get('Access-Control-Expose-Headers')).toContain('X-sYntinel-History-Mode');

      const body = (await res.json()) as ServiceHistoryResponseDto;
      expect(body.mode).toBe('simulated');
      expect(body.serviceId).toBe('github');
      expect(body.hours).toBe(24);
      expect(body.totalSamples).toBe(0);
      expect(body.buckets).toEqual([]);
    });

    it('returns simulated mode for /api/history when simulate query param is active even with env.DB bound', async () => {
      const mock = createMockWorkerD1();
      const res = await worker.fetch(
        makeRequest('/api/history?simulate=solar-flare&service=pingdom-101'),
        { DB: mock.db },
        dummyCtx,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('X-sYntinel-History-Mode')).toBe('simulated');
      const body = (await res.json()) as ServiceHistoryResponseDto;
      expect(body.mode).toBe('simulated');
    });

    it('skips scheduled ingestion cleanly when env.DB is unbound', async () => {
      await worker.scheduled({ scheduledTime: Date.now(), cron: '*/5 * * * *' }, {}, dummyCtx);
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('D1 DB binding is not configured'),
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('persists live snapshots in scheduled() and serves bucketed live history from /api/history', async () => {
      const mock = createMockWorkerD1();
      const now = Date.now();
      fetchSpy.mockResolvedValue(
        new Response(
          JSON.stringify({
            checks: [
              {
                id: 501,
                name: 'GitHub API',
                status: 'down',
                hostname: 'api.github.com',
                lastresponsetime: 3800,
              },
            ],
          }),
          { status: 200 },
        ),
      );

      await worker.scheduled(
        { scheduledTime: now, cron: '*/5 * * * *' },
        { DB: mock.db, PINGDOM_API_KEY: 'pingdom-key' },
        dummyCtx,
      );

      expect(mock.snapshots.length).toBe(1);
      expect(mock.snapshots[0].service_id).toBe('pingdom-501');
      expect(mock.snapshots[0].provider).toBe('pingdom');
      expect(mock.latestStatuses.get('pingdom-501')).toEqual({
        service_id: 'pingdom-501',
        status: 'down',
        recorded_at: now,
      });
      expect(mock.transitions.length).toBe(1);

      const res = await worker.fetch(
        makeRequest('/api/history?service=pingdom-501&hours=24'),
        { DB: mock.db },
        dummyCtx,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('X-sYntinel-History-Mode')).toBe('live');

      const body = (await res.json()) as ServiceHistoryResponseDto;
      expect(body.mode).toBe('live');
      expect(body.provider).toBe('pingdom');
      expect(body.totalSamples).toBe(1);
      expect(body.buckets.length).toBe(30);
      expect(body.uptimePercent).toBe(0);
      expect(body.transitions.length).toBe(1);
    });

    it('falls back to simulated mode on /api/history when D1 throws an error', async () => {
      const failingDb: D1Database = {
        prepare: () => {
          throw new Error('no such table: status_snapshots');
        },
        batch: async () => [],
      };

      const res = await worker.fetch(
        makeRequest('/api/history?service=github'),
        { DB: failingDb },
        dummyCtx,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('X-sYntinel-History-Mode')).toBe('simulated');
      expect(consoleErrorSpy).toHaveBeenCalled();
    });

    it('warm-seeds D1 when /api/outages returns live data on empty/stale DB, skips fresh DB, and never seeds simulated outages', async () => {
      const mock = createMockWorkerD1();
      const baseNow = Date.UTC(2026, 11, 19, 12, 0, 0);
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow);
      const waitUntilPromises: Promise<unknown>[] = [];
      const ctx: ExecutionContext = {
        waitUntil: (p: Promise<unknown>) => {
          waitUntilPromises.push(p);
        },
        passThroughOnException: () => {},
      };

      fetchSpy.mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              checks: [
                {
                  id: 901,
                  name: 'Warm Seed Check',
                  status: 'up',
                  hostname: 'example.com',
                  lastresponsetime: 55,
                },
              ],
            }),
            { status: 200 },
          ),
      );

      // 1. Empty DB -> should warm-seed via waitUntil
      const firstRes = await worker.fetch(
        makeRequest('/api/outages'),
        { DB: mock.db, PINGDOM_API_KEY: 'live-key' },
        ctx,
      );
      expect(firstRes.headers.get('X-sYntinel-Mode')).toBe('live');
      await Promise.all(waitUntilPromises.splice(0));
      expect(mock.snapshots.length).toBe(1);
      expect(mock.snapshots[0].service_id).toBe('pingdom-901');
      expect(mock.snapshots[0].recorded_at).toBe(baseNow);

      // 2. Within 5 min (after 60s throttle window) -> should skip warm-seed
      nowSpy.mockReturnValue(baseNow + 2 * 60 * 1000);
      await worker.fetch(
        makeRequest('/api/outages'),
        { DB: mock.db, PINGDOM_API_KEY: 'live-key' },
        ctx,
      );
      await Promise.all(waitUntilPromises.splice(0));
      expect(mock.snapshots.length).toBe(1);

      // 3. Simulated override after >5 min -> must NEVER persist simulated outages
      nowSpy.mockReturnValue(baseNow + 10 * 60 * 1000);
      const simRes = await worker.fetch(
        makeRequest('/api/outages?simulate=solar-flare'),
        { DB: mock.db, PINGDOM_API_KEY: 'live-key' },
        ctx,
      );
      expect(simRes.headers.get('X-sYntinel-Mode')).toBe('simulated');
      await Promise.all(waitUntilPromises.splice(0));
      expect(mock.snapshots.length).toBe(1);

      // 4. Stale DB (>= 5 min old) on live data -> should warm-seed again
      await worker.fetch(
        makeRequest('/api/outages'),
        { DB: mock.db, PINGDOM_API_KEY: 'live-key' },
        ctx,
      );
      await Promise.all(waitUntilPromises.splice(0));
      expect(mock.snapshots.length).toBe(2);
      expect(mock.snapshots[1].recorded_at).toBe(baseNow + 10 * 60 * 1000);
    });

    it('logs and swallows D1 errors during warm-seed without failing /api/outages', async () => {
      const baseNow = Date.UTC(2026, 11, 19, 13, 0, 0);
      vi.spyOn(Date, 'now').mockReturnValue(baseNow);
      const failingDb: D1Database = {
        prepare: () => {
          throw new Error('d1 write unavailable');
        },
        batch: async () => [],
      };
      const waitUntilPromises: Promise<unknown>[] = [];
      const ctx: ExecutionContext = {
        waitUntil: (p: Promise<unknown>) => {
          waitUntilPromises.push(p);
        },
        passThroughOnException: () => {},
      };

      fetchSpy.mockResolvedValue(
        new Response(
          JSON.stringify({
            checks: [{ id: 902, name: 'Resilient Check', status: 'up', lastresponsetime: 40 }],
          }),
          { status: 200 },
        ),
      );

      const res = await worker.fetch(
        makeRequest('/api/outages'),
        { DB: failingDb, PINGDOM_API_KEY: 'live-key' },
        ctx,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('X-sYntinel-Mode')).toBe('live');
      await Promise.all(waitUntilPromises);
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Cold-start D1 warm-seed failed:',
        expect.any(Error),
      );
    });

    function createCachedOutagesFixture(baseNow: number) {
      const cachedOutages: OutageDto[] = [
        {
          id: 'statuspage-github',
          title: 'GitHub',
          description: 'Operational.',
          link: 'https://www.githubstatus.com',
          thumbnail: 'https://cdn.simpleicons.org/github/ffffff',
          latencyMs: 50,
          latitude: 37.7749,
          longitude: -122.4194,
          uncertaintyKm: 80,
          platform: 'statuspage',
          status: 'up',
          service: 'github',
          timestamp: baseNow,
        },
      ];
      const init = {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=600',
          'X-sYntinel-Cached-At': String(baseNow),
          'X-sYntinel-Mode': 'live',
          'X-sYntinel-Provider': 'public-feeds',
        },
      };
      const cloned = new Response(JSON.stringify(cachedOutages), init);
      const cached = new Response(JSON.stringify(cachedOutages), init);
      vi.spyOn(cached, 'clone').mockReturnValue(cloned);
      return { cached, cloned };
    }

    it('cancels unconsumed cloned response body on edge-cached public-feeds hit when D1 is fresh (< 5m)', async () => {
      const mock = createMockWorkerD1();
      const baseNow = Date.UTC(2026, 11, 19, 14, 0, 0);
      vi.spyOn(Date, 'now').mockReturnValue(baseNow);
      mock.snapshots.push({
        id: 1,
        recorded_at: baseNow - 60 * 1000,
        service_id: 'statuspage-github',
        service_name: 'GitHub',
        status: 'up',
        latency_ms: 42,
        provider: 'public-feeds',
      });

      const { cached, cloned } = createCachedOutagesFixture(baseNow);
      const cancelSpy = vi.spyOn(cloned.body!, 'cancel');
      const originalCachesDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: {
          default: {
            match: vi.fn<(...args: any[]) => any>().mockResolvedValue(cached),
            put: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
          },
        },
      });

      const waitUntilPromises: Promise<unknown>[] = [];
      const ctx: ExecutionContext = {
        waitUntil: (p: Promise<unknown>) => {
          waitUntilPromises.push(p);
        },
        passThroughOnException: () => {},
      };

      try {
        const res = await worker.fetch(makeRequest('/api/outages'), { DB: mock.db }, ctx);
        expect(res.status).toBe(200);
        expect(res.headers.get('X-sYntinel-Provider')).toBe('public-feeds');
        await Promise.all(waitUntilPromises);
        expect(cancelSpy).toHaveBeenCalledTimes(1);
        expect(mock.snapshots.length).toBe(1);
      } finally {
        if (originalCachesDescriptor) {
          Object.defineProperty(globalThis, 'caches', originalCachesDescriptor);
        } else {
          delete (globalThis as { caches?: unknown }).caches;
        }
      }
    });
  });
});
