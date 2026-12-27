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
    latitude: 52.52,
    longitude: 13.405,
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
    longitude: -74.006,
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
    longitude: -122.143,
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

function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isActiveIncident(item: unknown): item is StatuspageIncident {
  if (!isObjectRecord(item)) return false;
  const inc = item as StatuspageIncident;
  if (inc.resolved_at) return false;
  return !RESOLVED_INCIDENT_STATUSES.has(trimmedString(inc.status).toLowerCase());
}

function incidentTimestamp(inc: StatuspageIncident): number {
  return Date.parse(inc.updated_at || inc.created_at || '') || 0;
}

function getLatestActiveIncident(incidents: unknown): StatuspageIncident | null {
  if (!Array.isArray(incidents)) {
    return null;
  }
  const active = incidents.filter(isActiveIncident);
  if (active.length === 0) {
    return null;
  }
  active.sort((a, b) => incidentTimestamp(b) - incidentTimestamp(a));
  return active[0] ?? null;
}

function isUnhealthyComponent(item: unknown): item is StatuspageComponent {
  if (!isObjectRecord(item)) return false;
  const comp = item as StatuspageComponent;
  const status = trimmedString(comp.status).toLowerCase();
  return !HEALTHY_COMPONENT_STATUSES.has(status) && trimmedString(comp.name).length > 0;
}

function findAffectedComponentLocation(components: unknown) {
  if (!Array.isArray(components)) {
    return null;
  }
  for (const comp of components.filter(isUnhealthyComponent)) {
    const name = comp.name!.trim();
    const located = geolocateFromText(name, { jitter: false });
    if (located) {
      return applyDeterministicJitter(
        located.latitude,
        located.longitude,
        2.5,
        `statuspage-comp-${name}`,
      );
    }
  }
  return null;
}

function buildActiveIncidentDescription(
  activeIncident: StatuspageIncident,
  fallbackDescription?: string,
): string {
  const name = trimmedString(activeIncident.name);
  const firstUpdate = Array.isArray(activeIncident.incident_updates)
    ? activeIncident.incident_updates[0]
    : undefined;
  const updateBody = trimmedString(firstUpdate?.body);

  if (name && updateBody) {
    return truncateText(`${name}: ${updateBody}`, 280);
  }
  return truncateText(
    name || updateBody || fallbackDescription || 'Active incident reported.',
    280,
  );
}

function defaultStatusDescription(status: OutageStatus): string {
  if (status === 'up') return 'All Systems Operational';
  if (status === 'degraded') return 'Partial system degradation detected.';
  return 'Major outage reported.';
}

function buildSummaryDescriptionAndLink(
  provider: StatuspageProvider,
  data: StatuspageSummary,
  activeIncident: StatuspageIncident | null,
  status: OutageStatus,
): { description: string; link: string } {
  if (activeIncident) {
    return {
      description: buildActiveIncidentDescription(activeIncident, data.status?.description),
      link: trimmedString(activeIncident.shortlink) || provider.statusPageUrl,
    };
  }
  const rawDesc = trimmedString(data.status?.description) || defaultStatusDescription(status);
  return {
    description: truncateText(rawDesc, 280),
    link: provider.statusPageUrl,
  };
}

function extractAffectedComponents(components: unknown): string[] {
  if (!Array.isArray(components)) {
    return [];
  }
  return components
    .filter(isUnhealthyComponent)
    .map((comp) => comp.name!.trim())
    .slice(0, 12);
}

function mapIncidentUpdate(update: StatuspageIncidentUpdate) {
  const parsed = typeof update.created_at === 'string' ? Date.parse(update.created_at) : NaN;
  const status = trimmedString(update.status);
  return {
    ...(status ? { status } : {}),
    body: truncateText(update.body!.trim(), 240),
    ...(Number.isFinite(parsed) ? { timestamp: parsed } : {}),
  };
}

function extractIncidentUpdates(activeIncident: StatuspageIncident | null) {
  if (!activeIncident || !Array.isArray(activeIncident.incident_updates)) {
    return [];
  }
  return activeIncident.incident_updates
    .filter((u): u is StatuspageIncidentUpdate => Boolean(u && trimmedString(u.body)))
    .slice(0, 6)
    .map(mapIncidentUpdate);
}

function parseIsoTimestamp(raw: unknown): number {
  return typeof raw === 'string' ? Date.parse(raw) : NaN;
}

function buildOptionalIncidentFields(
  data: StatuspageSummary,
  activeIncident: StatuspageIncident | null,
): Pick<OutageDto, 'affectedComponents' | 'incidentUpdates' | 'startedAt'> {
  const affectedComponents = extractAffectedComponents(data.components);
  const incidentUpdates = extractIncidentUpdates(activeIncident);
  const rawStartedAt = parseIsoTimestamp(activeIncident?.created_at);
  return {
    ...(affectedComponents.length > 0 ? { affectedComponents } : {}),
    ...(incidentUpdates.length > 0 ? { incidentUpdates } : {}),
    ...(Number.isFinite(rawStartedAt) ? { startedAt: rawStartedAt } : {}),
  };
}

function sanitizeLatencyMs(latencyMs: number): number {
  return Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;
}

function resolveStatuspageStatus(
  data: StatuspageSummary,
  activeIncident: StatuspageIncident | null,
): OutageStatus {
  const rawStatus = mapIndicatorToStatus(data.status?.indicator);
  return activeIncident && rawStatus === 'up' ? 'degraded' : rawStatus;
}

export function parseStatuspageSummary(
  provider: StatuspageProvider,
  json: unknown,
  latencyMs: number,
): OutageDto {
  const data: StatuspageSummary = isObjectRecord(json) ? (json as StatuspageSummary) : {};
  const activeIncident = getLatestActiveIncident(data.incidents);
  const status = resolveStatuspageStatus(data, activeIncident);
  const { description, link } = buildSummaryDescriptionAndLink(
    provider,
    data,
    activeIncident,
    status,
  );
  const loc =
    findAffectedComponentLocation(data.components) ??
    applyDeterministicJitter(
      provider.latitude,
      provider.longitude,
      35,
      `statuspage-${provider.slug}`,
    );
  const parsedUpdated = parseIsoTimestamp(data.page?.updated_at);

  return {
    id: `statuspage-${provider.slug}`,
    title: provider.name,
    description,
    link,
    thumbnail: getThumbnailUrl(provider.slug, statusToColor(status)),
    latencyMs: sanitizeLatencyMs(latencyMs),
    latitude: loc.latitude,
    longitude: loc.longitude,
    uncertaintyKm: loc.uncertaintyKm ?? 35,
    platform: 'statuspage',
    status,
    service: provider.slug,
    ...buildOptionalIncidentFields(data, activeIncident),
    timestamp: Number.isFinite(parsedUpdated) ? parsedUpdated : Date.now(),
  };
}
