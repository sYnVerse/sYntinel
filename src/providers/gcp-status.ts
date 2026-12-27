import type { OutageDto } from '../app/outage.models';
import { geolocateFromText } from '../geolocation';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';

export const GCP_INCIDENTS_URL = 'https://status.cloud.google.com/incidents.json';
const GCP_STATUS_PAGE_URL = 'https://status.cloud.google.com/';

export interface GcpRegionCoords {
  latitude: number;
  longitude: number;
  label: string;
}

export const GCP_REGION_COORDS: Record<string, GcpRegionCoords> = {
  'us-central1': { latitude: 41.2619, longitude: -95.8608, label: 'us-central1 (Iowa)' },
  'us-east1': { latitude: 33.196, longitude: -80.0131, label: 'us-east1 (South Carolina)' },
  'us-east4': { latitude: 39.0438, longitude: -77.4874, label: 'us-east4 (N. Virginia)' },
  'us-west1': { latitude: 45.5946, longitude: -121.1787, label: 'us-west1 (Oregon)' },
  'europe-west1': { latitude: 50.453, longitude: 3.8168, label: 'europe-west1 (Belgium)' },
  'europe-west2': { latitude: 51.5074, longitude: -0.1278, label: 'europe-west2 (London)' },
  'europe-west4': { latitude: 53.4426, longitude: 6.831, label: 'europe-west4 (Netherlands)' },
  'asia-east1': { latitude: 24.0518, longitude: 120.5161, label: 'asia-east1 (Taiwan)' },
  'asia-northeast1': { latitude: 35.6762, longitude: 139.6503, label: 'asia-northeast1 (Tokyo)' },
  'asia-southeast1': { latitude: 1.3404, longitude: 103.709, label: 'asia-southeast1 (Singapore)' },
  'australia-southeast1': {
    latitude: -33.8688,
    longitude: 151.2093,
    label: 'australia-southeast1 (Sydney)',
  },
  'southamerica-east1': {
    latitude: -23.5505,
    longitude: -46.6333,
    label: 'southamerica-east1 (São Paulo)',
  },
};

const GCP_ANCHOR_REGIONS = ['us-east1', 'europe-west4', 'asia-northeast1'] as const;
const GCP_GLOBAL_COORDS = { latitude: 37.422, longitude: -122.0841, uncertaintyKm: 1500 };

export interface GcpLocation {
  id?: string;
  title?: string;
}

export interface GcpIncident {
  id?: string;
  number?: string;
  begin?: string;
  end?: string | null;
  modified?: string;
  external_desc?: string;
  service_name?: string;
  severity?: string;
  status_impact?: string;
  uri?: string;
  most_recent_update?: {
    text?: string;
    when?: string;
    status?: string;
  };
  affected_locations?: GcpLocation[];
  currently_affected_locations?: GcpLocation[];
}

function mapGcpStatus(incident: GcpIncident): OutageStatus {
  const impact = (incident.status_impact ?? '').trim().toUpperCase();
  if (impact === 'SERVICE_OUTAGE') return 'down';
  if (impact === 'SERVICE_DISRUPTION' || impact === 'SERVICE_INFORMATION') return 'degraded';

  const severity = (incident.severity ?? '').trim().toLowerCase();
  if (severity === 'high') return 'down';
  return 'degraded';
}

function resolveGcpLink(uri?: string): string {
  if (!uri || !uri.trim()) return GCP_STATUS_PAGE_URL;
  const trimmed = uri.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  const normalizedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `https://status.cloud.google.com${normalizedPath}`;
}

function createAnchorPoints(nowMs: number, latencyMs: number): OutageDto[] {
  const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;
  const color = statusToColor('up');

  return GCP_ANCHOR_REGIONS.map((regionId) => {
    const coords = GCP_REGION_COORDS[regionId];
    return {
      id: `gcp-anchor-${regionId}`,
      title: `GCP ${coords.label}`,
      description: 'All Google Cloud services operational in this region.',
      link: GCP_STATUS_PAGE_URL,
      thumbnail: getThumbnailUrl('googlecloud', color),
      latencyMs: safeLatency,
      latitude: coords.latitude,
      longitude: coords.longitude,
      uncertaintyKm: 25,
      platform: 'gcp',
      status: 'up',
      service: 'googlecloud',
      timestamp: nowMs,
    };
  });
}

interface FallbackGcpLocation {
  key: string;
  latitude: number;
  longitude: number;
  uncertaintyKm: number;
  label: string;
}

interface GcpIncidentBase {
  incidentKey: string;
  serviceName: string;
  description: string;
  link: string;
  status: OutageStatus;
  color: string;
  latencyMs: number;
  timestamp: number;
}

function isActiveGcpIncident(raw: unknown): raw is GcpIncident {
  if (!raw || typeof raw !== 'object') return false;
  const incident = raw as GcpIncident;
  return !(typeof incident.end === 'string' && incident.end.trim().length > 0);
}

function getIncidentSourceLocations(incident: GcpIncident): GcpLocation[] {
  if (
    Array.isArray(incident.currently_affected_locations) &&
    incident.currently_affected_locations.length > 0
  ) {
    return incident.currently_affected_locations;
  }
  return Array.isArray(incident.affected_locations) ? incident.affected_locations : [];
}

function readLocationHint(loc: GcpLocation): string {
  return (
    (typeof loc.title === 'string' && loc.title.trim()) ||
    (typeof loc.id === 'string' && loc.id.trim()) ||
    ''
  );
}

function buildFallbackLocation(id: string, hint: string): FallbackGcpLocation | null {
  const located = geolocateFromText(hint, { jitter: false });
  if (!located) return null;
  return {
    key: (id || hint.toLowerCase()).replace(/[^a-z0-9_-]/g, '-'),
    latitude: located.latitude,
    longitude: located.longitude,
    uncertaintyKm: located.uncertaintyKm ?? 50,
    label: hint,
  };
}

function resolveFallbackLocation(
  loc: GcpLocation,
  id: string,
  fallbackLocations: FallbackGcpLocation[],
): void {
  const hint = readLocationHint(loc);
  if (!hint) return;
  const entry = buildFallbackLocation(id, hint);
  if (entry && !fallbackLocations.some((f) => f.key === entry.key)) {
    fallbackLocations.push(entry);
  }
}

function classifyGcpLocation(
  loc: GcpLocation,
  matchedRegionIds: Set<string>,
  fallbackLocations: FallbackGcpLocation[],
): void {
  if (!loc || typeof loc !== 'object') return;
  const id = typeof loc.id === 'string' ? loc.id.trim().toLowerCase() : '';
  if (id && Object.prototype.hasOwnProperty.call(GCP_REGION_COORDS, id)) {
    matchedRegionIds.add(id);
    return;
  }
  resolveFallbackLocation(loc, id, fallbackLocations);
}

function resolveGcpLocations(sourceLocations: GcpLocation[]): {
  matchedRegionIds: Set<string>;
  fallbackLocations: FallbackGcpLocation[];
} {
  const matchedRegionIds = new Set<string>();
  const fallbackLocations: FallbackGcpLocation[] = [];
  for (const loc of sourceLocations) {
    classifyGcpLocation(loc, matchedRegionIds, fallbackLocations);
  }
  return { matchedRegionIds, fallbackLocations };
}

function buildGcpIncidentDto(
  base: GcpIncidentBase,
  point: {
    suffix: string;
    label: string;
    lat: number;
    lng: number;
    jitterKm: number;
    uncertaintyKm: number;
  },
): OutageDto {
  const id = `gcp-${base.incidentKey}-${point.suffix}`;
  const jittered = applyDeterministicJitter(point.lat, point.lng, point.jitterKm, id);
  return {
    id,
    title: `GCP ${base.serviceName} (${point.label})`,
    description: base.description,
    link: base.link,
    thumbnail: getThumbnailUrl('googlecloud', base.color),
    latencyMs: base.latencyMs,
    latitude: jittered.latitude,
    longitude: jittered.longitude,
    uncertaintyKm: point.uncertaintyKm,
    platform: 'gcp',
    status: base.status,
    service: 'googlecloud',
    timestamp: base.timestamp,
  };
}

function buildGcpIncidentBase(
  incident: GcpIncident,
  index: number,
  safeNow: number,
  safeLatency: number,
): GcpIncidentBase {
  const status = mapGcpStatus(incident);
  const serviceName =
    typeof incident.service_name === 'string' && incident.service_name.trim()
      ? incident.service_name.trim()
      : 'Cloud';
  const rawDesc =
    incident.most_recent_update?.text ||
    incident.external_desc ||
    `Active Google Cloud ${status === 'down' ? 'outage' : 'disruption'} reported.`;
  const parsedTime = Date.parse(incident.modified || incident.begin || '');

  return {
    incidentKey: (incident.id || incident.number || `${index}`)
      .toString()
      .replace(/[^a-zA-Z0-9_-]/g, '-'),
    serviceName,
    description: truncateText(rawDesc, 280),
    link: resolveGcpLink(incident.uri),
    status,
    color: statusToColor(status),
    latencyMs: safeLatency,
    timestamp: Number.isFinite(parsedTime) ? parsedTime : safeNow,
  };
}

function buildRegionalDtos(base: GcpIncidentBase, matchedRegionIds: Set<string>): OutageDto[] {
  return Array.from(matchedRegionIds).map((regionId) => {
    const coords = GCP_REGION_COORDS[regionId];
    return buildGcpIncidentDto(base, {
      suffix: regionId,
      label: regionId,
      lat: coords.latitude,
      lng: coords.longitude,
      jitterKm: 5,
      uncertaintyKm: 25,
    });
  });
}

function buildFallbackDtos(
  base: GcpIncidentBase,
  fallbackLocations: FallbackGcpLocation[],
): OutageDto[] {
  return fallbackLocations.map((fb) =>
    buildGcpIncidentDto(base, {
      suffix: fb.key,
      label: fb.label,
      lat: fb.latitude,
      lng: fb.longitude,
      jitterKm: 5,
      uncertaintyKm: fb.uncertaintyKm,
    }),
  );
}

function buildGlobalDto(base: GcpIncidentBase): OutageDto {
  return buildGcpIncidentDto(base, {
    suffix: 'global',
    label: 'Global',
    lat: GCP_GLOBAL_COORDS.latitude,
    lng: GCP_GLOBAL_COORDS.longitude,
    jitterKm: 25,
    uncertaintyKm: GCP_GLOBAL_COORDS.uncertaintyKm,
  });
}

function expandGcpIncident(
  incident: GcpIncident,
  index: number,
  safeNow: number,
  safeLatency: number,
): OutageDto[] {
  const base = buildGcpIncidentBase(incident, index, safeNow, safeLatency);
  const { matchedRegionIds, fallbackLocations } = resolveGcpLocations(
    getIncidentSourceLocations(incident),
  );
  if (matchedRegionIds.size === 0 && fallbackLocations.length === 0) {
    return [buildGlobalDto(base)];
  }
  return [
    ...buildRegionalDtos(base, matchedRegionIds),
    ...buildFallbackDtos(base, fallbackLocations),
  ];
}

export function parseGcpIncidents(
  incidents: unknown,
  nowMs: number = Date.now(),
  latencyMs = 0,
): OutageDto[] {
  if (!Array.isArray(incidents)) {
    return [];
  }

  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;
  const results: OutageDto[] = [];

  incidents.forEach((raw, index) => {
    if (isActiveGcpIncident(raw)) {
      results.push(...expandGcpIncident(raw, index, safeNow, safeLatency));
    }
  });

  return results.length > 0 ? results : createAnchorPoints(safeNow, safeLatency);
}
