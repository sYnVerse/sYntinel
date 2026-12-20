import type { OutageDto } from '../app/outage.models';
import { geolocateFromText } from '../geolocation';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';

export const GOOGLE_WORKSPACE_INCIDENTS_URL =
  'https://www.google.com/appsstatus/dashboard/incidents.json';
export const GOOGLE_WORKSPACE_DASHBOARD_URL = 'https://www.google.com/appsstatus/dashboard/';

const GOOGLE_WORKSPACE_GLOBAL_COORDS = {
  latitude: 37.4220,
  longitude: -122.0841,
  uncertaintyKm: 1500,
};

export interface GoogleWorkspaceIncident {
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
}

function mapWorkspaceStatus(incident: GoogleWorkspaceIncident): OutageStatus {
  const impact = (incident.status_impact ?? '').trim().toUpperCase();
  if (impact === 'SERVICE_OUTAGE') return 'down';
  if (impact === 'SERVICE_DISRUPTION' || impact === 'SERVICE_INFORMATION') return 'degraded';

  const severity = (incident.severity ?? '').trim().toLowerCase();
  if (severity === 'high') return 'down';
  return 'degraded';
}

function resolveWorkspaceLink(uri?: string): string {
  if (!uri || !uri.trim()) return GOOGLE_WORKSPACE_DASHBOARD_URL;
  const trimmed = uri.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  try {
    return new URL(trimmed, GOOGLE_WORKSPACE_DASHBOARD_URL).toString();
  } catch {
    return GOOGLE_WORKSPACE_DASHBOARD_URL;
  }
}

function createHealthyAnchor(nowMs: number, latencyMs: number): OutageDto {
  const color = statusToColor('up');
  return {
    id: 'google-workspace-status',
    title: 'Google Workspace',
    description: 'All Google Workspace services operational.',
    link: GOOGLE_WORKSPACE_DASHBOARD_URL,
    thumbnail: getThumbnailUrl('google', color),
    latencyMs,
    latitude: GOOGLE_WORKSPACE_GLOBAL_COORDS.latitude,
    longitude: GOOGLE_WORKSPACE_GLOBAL_COORDS.longitude,
    uncertaintyKm: 25,
    platform: 'google-workspace',
    status: 'up',
    service: 'google',
    timestamp: nowMs,
  };
}

export function parseGoogleWorkspaceIncidents(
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
    const incident = raw as GoogleWorkspaceIncident;

    // Filter to active incidents only
    if (typeof incident.end === 'string' && incident.end.trim().length > 0) continue;

    const status = mapWorkspaceStatus(incident);
    const color = statusToColor(status);
    const incidentKey = (incident.id || incident.number || `${i}`)
      .toString()
      .replace(/[^a-zA-Z0-9_-]/g, '-');
    const serviceName =
      typeof incident.service_name === 'string' && incident.service_name.trim()
        ? incident.service_name.trim()
        : 'Workspace';
    const rawDesc =
      incident.most_recent_update?.text ||
      incident.external_desc ||
      `Active Google Workspace ${status === 'down' ? 'outage' : 'disruption'} reported.`;
    const description = truncateText(rawDesc, 280);
    const link = resolveWorkspaceLink(incident.uri);
    const parsedTime = Date.parse(incident.modified || incident.begin || '');
    const timestamp = Number.isFinite(parsedTime) ? parsedTime : safeNow;

    const geoText = [incident.most_recent_update?.text, incident.external_desc, serviceName]
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .join(' ');
    const located = geolocateFromText(geoText, { jitter: false });
    const baseLat = located?.latitude ?? GOOGLE_WORKSPACE_GLOBAL_COORDS.latitude;
    const baseLng = located?.longitude ?? GOOGLE_WORKSPACE_GLOBAL_COORDS.longitude;
    const rangeKm = located ? 5 : 25;
    const uncertaintyKm = located
      ? (located.uncertaintyKm ?? 50)
      : GOOGLE_WORKSPACE_GLOBAL_COORDS.uncertaintyKm;

    const jittered = applyDeterministicJitter(
      baseLat,
      baseLng,
      rangeKm,
      `google-workspace-${incidentKey}`,
    );

    results.push({
      id: `google-workspace-${incidentKey}`,
      title: `Google Workspace - ${serviceName}`,
      description,
      link,
      thumbnail: getThumbnailUrl('google', color),
      latencyMs: safeLatency,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      uncertaintyKm,
      platform: 'google-workspace',
      status,
      service: 'google',
      timestamp,
    });
  }

  if (results.length === 0) {
    return [createHealthyAnchor(safeNow, safeLatency)];
  }

  return results;
}
