import type { OutageDto } from '../app/outage.models';
import { geolocateFromText } from '../geolocation';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';

export interface StatuspageProvider {
  slug: string;
  name: string;
  summaryUrl: string;
  statusPageUrl: string;
  probeTarget?: string;
  probeType?: 'ping' | 'http';
  latitude: number;
  longitude: number;
}

export interface StatuspageIncidentUpdate {
  body?: string;
  status?: string;
  created_at?: string;
  updated_at?: string;
}

export interface StatuspageIncident {
  id?: string;
  name?: string;
  status?: string;
  shortlink?: string;
  created_at?: string;
  updated_at?: string;
  resolved_at?: string | null;
  incident_updates?: StatuspageIncidentUpdate[];
}

export interface StatuspageComponent {
  name?: string;
  status?: string;
}

export interface StatuspageSummary {
  page?: {
    updated_at?: string;
    url?: string;
  };
  status?: {
    indicator?: string;
    description?: string;
  };
  components?: StatuspageComponent[];
  incidents?: StatuspageIncident[];
}

export const STATUSPAGE_PROVIDERS: readonly StatuspageProvider[] = [
  {
    slug: 'github',
    name: 'GitHub',
    summaryUrl: 'https://www.githubstatus.com/api/v2/summary.json',
    statusPageUrl: 'https://www.githubstatus.com',
    probeTarget: 'api.github.com',
    probeType: 'http',
    latitude: 37.7749,
    longitude: -122.4194,
  },
  {
    slug: 'cloudflare',
    name: 'Cloudflare',
    summaryUrl: 'https://www.cloudflarestatus.com/api/v2/summary.json',
    statusPageUrl: 'https://www.cloudflarestatus.com',
    probeTarget: '1.1.1.1',
    probeType: 'ping',
    latitude: 30.2672,
    longitude: -97.7431,
  },
  {
    slug: 'openai',
    name: 'OpenAI',
    summaryUrl: 'https://status.openai.com/api/v2/summary.json',
    statusPageUrl: 'https://status.openai.com',
    probeTarget: 'api.openai.com',
    probeType: 'http',
    latitude: 47.6062,
    longitude: -122.3321,
  },
  {
    slug: 'anthropic',
    name: 'Anthropic',
    summaryUrl: 'https://status.anthropic.com/api/v2/summary.json',
    statusPageUrl: 'https://status.claude.com',
    probeTarget: 'api.anthropic.com',
    probeType: 'http',
    latitude: 51.5074,
    longitude: -0.1278,
  },
  {
    slug: 'vercel',
    name: 'Vercel',
    summaryUrl: 'https://www.vercel-status.com/api/v2/summary.json',
    statusPageUrl: 'https://www.vercel-status.com',
    probeTarget: 'vercel.com',
    probeType: 'http',
    latitude: 52.5200,
    longitude: 13.4050,
  },
  {
    slug: 'discord',
    name: 'Discord',
    summaryUrl: 'https://discordstatus.com/api/v2/summary.json',
    statusPageUrl: 'https://discordstatus.com',
    latitude: 39.7392,
    longitude: -104.9903,
  },
  {
    slug: 'digitalocean',
    name: 'DigitalOcean',
    summaryUrl: 'https://status.digitalocean.com/api/v2/summary.json',
    statusPageUrl: 'https://status.digitalocean.com',
    latitude: 40.7128,
    longitude: -74.0060,
  },
  {
    slug: 'figma',
    name: 'Figma',
    summaryUrl: 'https://status.figma.com/api/v2/summary.json',
    statusPageUrl: 'https://status.figma.com',
    latitude: 52.3676,
    longitude: 4.9041,
  },
  {
    slug: 'zoom',
    name: 'Zoom',
    summaryUrl: 'https://status.zoom.us/api/v2/summary.json',
    statusPageUrl: 'https://www.zoomstatus.com',
    latitude: 37.3382,
    longitude: -121.8863,
  },
  {
    slug: 'twilio',
    name: 'Twilio',
    summaryUrl: 'https://status.twilio.com/api/v2/summary.json',
    statusPageUrl: 'https://status.twilio.com',
    latitude: 53.3498,
    longitude: -6.2603,
  },
  {
    slug: 'linear',
    name: 'Linear',
    summaryUrl: 'https://linearstatus.com/api/v2/summary.json',
    statusPageUrl: 'https://linearstatus.com',
    latitude: 59.3293,
    longitude: 18.0686,
  },
  {
    slug: 'reddit',
    name: 'Reddit',
    summaryUrl: 'https://www.redditstatus.com/api/v2/summary.json',
    statusPageUrl: 'https://www.redditstatus.com',
    latitude: 41.8781,
    longitude: -87.6298,
  },
  {
    slug: 'atlassian',
    name: 'Atlassian',
    summaryUrl: 'https://status.atlassian.com/api/v2/summary.json',
    statusPageUrl: 'https://status.atlassian.com',
    latitude: -33.8688,
    longitude: 151.2093,
  },
  {
    slug: 'npm',
    name: 'npm',
    summaryUrl: 'https://status.npmjs.org/api/v2/summary.json',
    statusPageUrl: 'https://status.npmjs.org',
    latitude: 37.8044,
    longitude: -122.2712,
  },
  {
    slug: 'netlify',
    name: 'Netlify',
    summaryUrl: 'https://www.netlifystatus.com/api/v2/summary.json',
    statusPageUrl: 'https://www.netlifystatus.com',
    latitude: 37.7897,
    longitude: -122.3942,
  },
  {
    slug: 'supabase',
    name: 'Supabase',
    summaryUrl: 'https://status.supabase.com/api/v2/summary.json',
    statusPageUrl: 'https://status.supabase.com',
    latitude: 1.3521,
    longitude: 103.8198,
  },
  {
    slug: 'sentry',
    name: 'Sentry',
    summaryUrl: 'https://status.sentry.io/api/v2/summary.json',
    statusPageUrl: 'https://status.sentry.io',
    latitude: 37.7749,
    longitude: -122.4194,
  },
  {
    slug: 'expo',
    name: 'Expo',
    summaryUrl: 'https://status.expo.dev/api/v2/summary.json',
    statusPageUrl: 'https://status.expo.dev',
    latitude: 37.4419,
    longitude: -122.1430,
  },
];

const RESOLVED_INCIDENT_STATUSES = new Set(['resolved', 'postmortem']);
const HEALTHY_COMPONENT_STATUSES = new Set(['operational', 'unknown', '']);

function mapIndicatorToStatus(indicator?: string): OutageStatus {
  const normalized = (indicator ?? '').trim().toLowerCase();
  if (normalized === 'major' || normalized === 'critical') return 'down';
  if (normalized === 'minor' || normalized === 'maintenance') return 'degraded';
  return 'up';
}

function getLatestActiveIncident(incidents: unknown): StatuspageIncident | null {
  if (!Array.isArray(incidents)) {
    return null;
  }

  const active = incidents.filter((item): item is StatuspageIncident => {
    if (!item || typeof item !== 'object') return false;
    const inc = item as StatuspageIncident;
    if (inc.resolved_at) return false;
    const status = typeof inc.status === 'string' ? inc.status.trim().toLowerCase() : '';
    return !RESOLVED_INCIDENT_STATUSES.has(status);
  });

  if (active.length === 0) {
    return null;
  }

  active.sort((a, b) => {
    const timeA = Date.parse(a.updated_at || a.created_at || '') || 0;
    const timeB = Date.parse(b.updated_at || b.created_at || '') || 0;
    return timeB - timeA;
  });

  return active[0] ?? null;
}

function findAffectedComponentLocation(components: unknown) {
  if (!Array.isArray(components)) {
    return null;
  }

  for (const item of components) {
    if (!item || typeof item !== 'object') continue;
    const comp = item as StatuspageComponent;
    const compStatus = typeof comp.status === 'string' ? comp.status.trim().toLowerCase() : '';
    if (HEALTHY_COMPONENT_STATUSES.has(compStatus)) continue;
    if (typeof comp.name !== 'string' || !comp.name.trim()) continue;
    const located = geolocateFromText(comp.name, { jitter: false });
    if (located) {
      return applyDeterministicJitter(located.latitude, located.longitude, 2.5, `statuspage-comp-${comp.name}`);
    }
  }

  return null;
}

export function parseStatuspageSummary(
  provider: StatuspageProvider,
  json: unknown,
  latencyMs: number,
): OutageDto {
  const data: StatuspageSummary =
    json && typeof json === 'object' && !Array.isArray(json)
      ? (json as StatuspageSummary)
      : {};

  const activeIncident = getLatestActiveIncident(data.incidents);
  let status = mapIndicatorToStatus(data.status?.indicator);
  if (activeIncident && status === 'up') {
    status = 'degraded';
  }
  const color = statusToColor(status);

  let description: string;
  let link = provider.statusPageUrl;

  if (activeIncident) {
    const name = typeof activeIncident.name === 'string' ? activeIncident.name.trim() : '';
    const firstUpdate = Array.isArray(activeIncident.incident_updates)
      ? activeIncident.incident_updates[0]
      : undefined;
    const updateBody = typeof firstUpdate?.body === 'string' ? firstUpdate.body.trim() : '';

    if (name && updateBody) {
      description = truncateText(`${name}: ${updateBody}`, 280);
    } else if (name) {
      description = truncateText(name, 280);
    } else if (updateBody) {
      description = truncateText(updateBody, 280);
    } else {
      description = truncateText(data.status?.description || 'Active incident reported.', 280);
    }

    if (typeof activeIncident.shortlink === 'string' && activeIncident.shortlink.trim()) {
      link = activeIncident.shortlink.trim();
    }
  } else {
    const rawDesc =
      typeof data.status?.description === 'string' && data.status.description.trim()
        ? data.status.description
        : status === 'up'
          ? 'All Systems Operational'
          : status === 'degraded'
            ? 'Partial system degradation detected.'
            : 'Major outage reported.';
    description = truncateText(rawDesc, 280);
  }

  const loc =
    findAffectedComponentLocation(data.components) ??
    applyDeterministicJitter(provider.latitude, provider.longitude, 35, `statuspage-${provider.slug}`);

  const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;
  const parsedUpdated =
    typeof data.page?.updated_at === 'string' ? Date.parse(data.page.updated_at) : NaN;
  const timestamp = Number.isFinite(parsedUpdated) ? parsedUpdated : Date.now();

  const affectedComponents = Array.isArray(data.components)
    ? data.components
        .filter((comp): comp is StatuspageComponent => {
          if (!comp || typeof comp !== 'object') return false;
          const st = typeof comp.status === 'string' ? comp.status.trim().toLowerCase() : '';
          return !HEALTHY_COMPONENT_STATUSES.has(st) && typeof comp.name === 'string' && comp.name.trim().length > 0;
        })
        .map((comp) => comp.name!.trim())
        .slice(0, 12)
    : [];

  const incidentUpdates =
    activeIncident && Array.isArray(activeIncident.incident_updates)
      ? activeIncident.incident_updates
          .filter((u): u is StatuspageIncidentUpdate => Boolean(u && typeof u.body === 'string' && u.body.trim()))
          .slice(0, 6)
          .map((u) => {
            const parsed = typeof u.created_at === 'string' ? Date.parse(u.created_at) : NaN;
            return {
              ...(typeof u.status === 'string' && u.status.trim() ? { status: u.status.trim() } : {}),
              body: truncateText(u.body!.trim(), 240),
              ...(Number.isFinite(parsed) ? { timestamp: parsed } : {}),
            };
          })
      : [];

  const rawStartedAt =
    activeIncident && typeof activeIncident.created_at === 'string'
      ? Date.parse(activeIncident.created_at)
      : NaN;

  return {
    id: `statuspage-${provider.slug}`,
    title: provider.name,
    description,
    link,
    thumbnail: getThumbnailUrl(provider.slug, color),
    latencyMs: safeLatency,
    latitude: loc.latitude,
    longitude: loc.longitude,
    uncertaintyKm: loc.uncertaintyKm ?? 35,
    platform: 'statuspage',
    status,
    service: provider.slug,
    ...(affectedComponents.length > 0 ? { affectedComponents } : {}),
    ...(incidentUpdates.length > 0 ? { incidentUpdates } : {}),
    ...(Number.isFinite(rawStartedAt) ? { startedAt: rawStartedAt } : {}),
    timestamp,
  };
}
