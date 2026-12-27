import type { Page, Route } from '@playwright/test';

export interface MockOutageDto {
  id: string;
  title: string;
  description: string;
  link: string;
  thumbnail: string;
  latencyMs: number;
  latitude: number;
  longitude: number;
  uncertaintyKm?: number | null;
  platform: string;
  status: 'down' | 'degraded' | 'up';
  service: string;
  timestamp: number;
}

const ICON_SVG = (color: string): string =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#${color}"/></svg>`,
  )}`;

export const NORMAL_OUTAGES: MockOutageDto[] = [
  {
    id: 'simulated-github',
    title: 'GitHub',
    description: 'System operational. All health checks passing.',
    link: 'https://www.githubstatus.com',
    thumbnail: ICON_SVG('10B981'),
    latencyMs: 68,
    latitude: 37.7749,
    longitude: -122.4194,
    uncertaintyKm: 80,
    platform: 'simulated',
    status: 'up',
    service: 'github',
    timestamp: 1700000000000,
  },
  {
    id: 'simulated-aws-us-east',
    title: 'AWS us-east-1',
    description:
      'Connection timeout: Server failed to respond within 3000ms. Tested from geo-probe.',
    link: 'https://health.aws.amazon.com',
    thumbnail: ICON_SVG('EF4444'),
    latencyMs: 4250,
    latitude: 38.0336,
    longitude: -78.508,
    uncertaintyKm: 80,
    platform: 'simulated',
    status: 'down',
    service: 'aws',
    timestamp: 1700000000000,
  },
  {
    id: 'simulated-slack',
    title: 'Slack',
    description:
      'Response times elevated: Server response is significantly slower than 200ms baseline.',
    link: 'https://status.slack.com',
    thumbnail: ICON_SVG('F59E0B'),
    latencyMs: 920,
    latitude: 51.5074,
    longitude: -0.1278,
    uncertaintyKm: 80,
    platform: 'simulated',
    status: 'degraded',
    service: 'slack',
    timestamp: 1700000000000,
  },
  {
    id: 'simulated-cloudflare-frankfurt',
    title: 'Cloudflare (FRA)',
    description: 'System operational. All health checks passing.',
    link: 'https://www.cloudflarestatus.com',
    thumbnail: ICON_SVG('10B981'),
    latencyMs: 112,
    latitude: 50.1109,
    longitude: 8.6821,
    uncertaintyKm: 80,
    platform: 'simulated',
    status: 'up',
    service: 'cloudflare',
    timestamp: 1700000000000,
  },
  {
    id: 'simulated-vercel',
    title: 'Vercel Edge',
    description: 'Response times elevated: Edge cache revalidation lagging.',
    link: 'https://www.vercel-status.com',
    thumbnail: ICON_SVG('F59E0B'),
    latencyMs: 1480,
    latitude: 52.52,
    longitude: 13.405,
    uncertaintyKm: 80,
    platform: 'simulated',
    status: 'degraded',
    service: 'vercel',
    timestamp: 1700000000000,
  },
];

export const SOLAR_FLARE_OUTAGES: MockOutageDto[] = NORMAL_OUTAGES.map((item, idx) => ({
  ...item,
  status: 'down',
  latencyMs: 6000 + idx * 350,
  description: 'Solar storm magnetic interference. Global uplink carrier signal lost.',
  thumbnail: ICON_SVG('EF4444'),
}));

export const GLOBAL_DNS_OUTAGES: MockOutageDto[] = NORMAL_OUTAGES.map((item) => {
  const isCore = item.service === 'cloudflare' || item.service === 'aws';
  return {
    ...item,
    status: isCore ? 'down' : 'degraded',
    latencyMs: isCore ? 5100 : 1550,
    description: isCore
      ? 'Recursive DNS queries timing out. Root nameservers unreachable.'
      : 'Connection degraded. Domain names resolving slowly via fallback gateways.',
    thumbnail: ICON_SVG(isCore ? 'EF4444' : 'F59E0B'),
  };
});

export const AWS_COLLAPSE_OUTAGES: MockOutageDto[] = NORMAL_OUTAGES.map((item) => {
  if (item.service === 'aws') {
    return {
      ...item,
      status: 'down',
      latencyMs: 4900,
      description: 'EBS Storage Volume degraded performance. EC2 API unavailable.',
      thumbnail: ICON_SVG('EF4444'),
    };
  }
  if (item.service === 'vercel' || item.service === 'slack') {
    return {
      ...item,
      status: 'degraded',
      latencyMs: 2600,
      description:
        'Degraded network connectivity. Downstream hosting provider AWS experiencing issues.',
      thumbnail: ICON_SVG('F59E0B'),
    };
  }
  return {
    ...item,
    status: 'up',
    latencyMs: 75,
    description: 'System operational. All health checks passing.',
    thumbnail: ICON_SVG('10B981'),
  };
});

export const MINIMAL_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { ISO_A2: 'US' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-125, 25],
            [-67, 25],
            [-67, 49],
            [-125, 49],
            [-125, 25],
          ],
        ],
      },
    },
  ],
};

export interface MockOutagesOptions {
  outages?: MockOutageDto[];
  mode?: 'live' | 'simulated';
  provider?: string;
  status?: number;
  mockGeoJson?: boolean;
  handler?: (simulate: string, route: Route) => Promise<void> | void;
  historyHandler?: (service: string | null, hours: number, route: Route) => Promise<void> | void;
}

export async function mockExternalDependencies(page: Page, mockGeoJson = true): Promise<void> {
  if (mockGeoJson) {
    // Serve a 1-polygon GeoJSON so SwiftShader software WebGL stays responsive in E2E tests.
    await page.route('**/globe/ne_110m_admin_0_countries.geojson', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(MINIMAL_GEOJSON),
      });
    });
  }
}

export async function mockOutagesApi(page: Page, options: MockOutagesOptions = {}): Promise<void> {
  const {
    outages = NORMAL_OUTAGES,
    mode = 'simulated',
    provider = 'simulated',
    status = 200,
    handler,
  } = options;

  await page.route('**/api/outages**', async (route) => {
    const reqUrl = new URL(route.request().url());
    const simulate = reqUrl.searchParams.get('simulate') || 'none';

    if (handler) {
      await handler(simulate, route);
      return;
    }

    if (status >= 400) {
      await route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Upstream unavailable' }),
      });
      return;
    }

    await route.fulfill({
      status,
      contentType: 'application/json',
      headers: {
        'X-sYntinel-Mode': mode,
        'X-sYntinel-Provider': provider,
        'Access-Control-Expose-Headers': 'X-sYntinel-Mode, X-sYntinel-Provider',
      },
      body: JSON.stringify(outages),
    });
  });
}

export async function mockHistoryApi(
  page: Page,
  historyHandler?: (service: string | null, hours: number, route: Route) => Promise<void> | void,
): Promise<void> {
  await page.route('**/api/history**', async (route) => {
    const reqUrl = new URL(route.request().url());
    const service = reqUrl.searchParams.get('service');
    const hours = Number(reqUrl.searchParams.get('hours') || '24');

    if (historyHandler) {
      await historyHandler(service, hours, route);
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: {
        'X-sYntinel-History-Mode': 'simulated',
        'Access-Control-Expose-Headers':
          'X-sYntinel-Mode, X-sYntinel-Provider, X-sYntinel-History-Mode',
      },
      body: JSON.stringify({
        mode: 'simulated',
        provider: 'simulated',
        serviceId: service,
        hours,
        generatedAt: Date.now(),
        uptimePercent: null,
        totalSamples: 0,
        buckets: [],
        latencySeries: [],
        transitions: [],
      }),
    });
  });
}

export async function setupAppRoutes(page: Page, options: MockOutagesOptions = {}): Promise<void> {
  await mockExternalDependencies(page, options.mockGeoJson ?? true);
  await mockOutagesApi(page, options);
  await mockHistoryApi(page, options.historyHandler);
}
