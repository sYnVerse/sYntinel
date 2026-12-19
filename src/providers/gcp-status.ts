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
  'us-east1': { latitude: 33.1960, longitude: -80.0131, label: 'us-east1 (South Carolina)' },
  'us-east4': { latitude: 39.0438, longitude: -77.4874, label: 'us-east4 (N. Virginia)' },
  'us-west1': { latitude: 45.5946, longitude: -121.1787, label: 'us-west1 (Oregon)' },
  'europe-west1': { latitude: 50.4530, longitude: 3.8168, label: 'europe-west1 (Belgium)' },
  'europe-west2': { latitude: 51.5074, longitude: -0.1278, label: 'europe-west2 (London)' },
  'europe-west4': { latitude: 53.4426, longitude: 6.8310, label: 'europe-west4 (Netherlands)' },
  'asia-east1': { latitude: 24.0518, longitude: 120.5161, label: 'asia-east1 (Taiwan)' },
  'asia-northeast1': { latitude: 35.6762, longitude: 139.6503, label: 'asia-northeast1 (Tokyo)' },
  'asia-southeast1': { latitude: 1.3404, longitude: 103.7090, label: 'asia-southeast1 (Singapore)' },
  'australia-southeast1': { latitude: -33.8688, longitude: 151.2093, label: 'australia-southeast1 (Sydney)' },
  'southamerica-east1': { latitude: -23.5505, longitude: -46.6333, label: 'southamerica-east1 (São Paulo)' },
};

const GCP_ANCHOR_REGIONS = ['us-east1', 'europe-west4', 'asia-northeast1'] as const;
const GCP_GLOBAL_COORDS = { latitude: 37.4220, longitude: -122.0841, uncertaintyKm: 1500 };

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

  for (let i = 0; i < incidents.length; i++) {
    const raw = incidents[i];
    if (!raw || typeof raw !== 'object') continue;
    const incident = raw as GcpIncident;

    // Filter to active incidents only
    if (typeof incident.end === 'string' && incident.end.trim().length > 0) continue;

    const status = mapGcpStatus(incident);
    const color = statusToColor(status);
    const incidentKey = (incident.id || incident.number || `${i}`).toString().replace(/[^a-zA-Z0-9_-]/g, '-');
    const serviceName =
      typeof incident.service_name === 'string' && incident.service_name.trim()
        ? incident.service_name.trim()
        : 'Cloud';
    const rawDesc =
      incident.most_recent_update?.text ||
      incident.external_desc ||
      `Active Google Cloud ${status === 'down' ? 'outage' : 'disruption'} reported.`;
    const description = truncateText(rawDesc, 280);
    const link = resolveGcpLink(incident.uri);
    const parsedTime = Date.parse(incident.modified || incident.begin || '');
    const timestamp = Number.isFinite(parsedTime) ? parsedTime : safeNow;

    const sourceLocations =
      Array.isArray(incident.currently_affected_locations) &&
      incident.currently_affected_locations.length > 0
        ? incident.currently_affected_locations
        : Array.isArray(incident.affected_locations)
          ? incident.affected_locations
          : [];

    const matchedRegionIds = new Set<string>();
    const fallbackLocations: Array<{ key: string; latitude: number; longitude: number; uncertaintyKm: number; label: string }> = [];
    for (const loc of sourceLocations) {
      if (!loc || typeof loc !== 'object') continue;
      const id = typeof loc.id === 'string' ? loc.id.trim().toLowerCase() : '';
      if (id && Object.prototype.hasOwnProperty.call(GCP_REGION_COORDS, id)) {
        matchedRegionIds.add(id);
        continue;
      }
      const hint = (typeof loc.title === 'string' && loc.title.trim()) || (typeof loc.id === 'string' && loc.id.trim()) || '';
      if (!hint) continue;
      const located = geolocateFromText(hint, { jitter: false });
      if (located) {
        const key = (id || hint.toLowerCase()).replace(/[^a-z0-9_-]/g, '-');
        if (!fallbackLocations.some((f) => f.key === key)) {
          fallbackLocations.push({
            key,
            latitude: located.latitude,
            longitude: located.longitude,
            uncertaintyKm: located.uncertaintyKm ?? 50,
            label: hint,
          });
        }
      }
    }

    if (matchedRegionIds.size > 0 || fallbackLocations.length > 0) {
      for (const regionId of matchedRegionIds) {
        const coords = GCP_REGION_COORDS[regionId];
        const jittered = applyDeterministicJitter(
          coords.latitude,
          coords.longitude,
          5,
          `gcp-${incidentKey}-${regionId}`,
        );
        results.push({
          id: `gcp-${incidentKey}-${regionId}`,
          title: `GCP ${serviceName} (${regionId})`,
          description,
          link,
          thumbnail: getThumbnailUrl('googlecloud', color),
          latencyMs: safeLatency,
          latitude: jittered.latitude,
          longitude: jittered.longitude,
          uncertaintyKm: 25,
          platform: 'gcp',
          status,
          service: 'googlecloud',
          timestamp,
        });
      }
      for (const fb of fallbackLocations) {
        const jittered = applyDeterministicJitter(
          fb.latitude,
          fb.longitude,
          5,
          `gcp-${incidentKey}-${fb.key}`,
        );
        results.push({
          id: `gcp-${incidentKey}-${fb.key}`,
          title: `GCP ${serviceName} (${fb.label})`,
          description,
          link,
          thumbnail: getThumbnailUrl('googlecloud', color),
          latencyMs: safeLatency,
          latitude: jittered.latitude,
          longitude: jittered.longitude,
          uncertaintyKm: fb.uncertaintyKm,
          platform: 'gcp',
          status,
          service: 'googlecloud',
          timestamp,
        });
      }
    } else {
      const jittered = applyDeterministicJitter(
        GCP_GLOBAL_COORDS.latitude,
        GCP_GLOBAL_COORDS.longitude,
        25,
        `gcp-${incidentKey}-global`,
      );
      results.push({
        id: `gcp-${incidentKey}-global`,
        title: `GCP ${serviceName} (Global)`,
        description,
        link,
        thumbnail: getThumbnailUrl('googlecloud', color),
        latencyMs: safeLatency,
        latitude: jittered.latitude,
        longitude: jittered.longitude,
        uncertaintyKm: GCP_GLOBAL_COORDS.uncertaintyKm,
        platform: 'gcp',
        status,
        service: 'googlecloud',
        timestamp,
      });
    }
  }

  if (results.length === 0) {
    return createAnchorPoints(safeNow, safeLatency);
  }

  return results;
}
