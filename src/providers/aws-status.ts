import type { OutageDto } from '../app/outage.models';
import { geolocateFromText } from '../geolocation';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';

export const AWS_CURRENT_EVENTS_URL = 'https://health.aws.amazon.com/public/currentevents';
export const AWS_STATUS_PAGE_URL = 'https://health.aws.amazon.com/health/status';

export interface AwsRegionCoords {
  latitude: number;
  longitude: number;
  label: string;
}

export const AWS_REGION_COORDS: Record<string, AwsRegionCoords> = {
  'us-east-1': { latitude: 38.0336, longitude: -78.5080, label: 'us-east-1 (N. Virginia)' },
  'us-east-2': { latitude: 40.4173, longitude: -82.9071, label: 'us-east-2 (Ohio)' },
  'us-west-1': { latitude: 37.3541, longitude: -121.9552, label: 'us-west-1 (N. California)' },
  'us-west-2': { latitude: 45.8399, longitude: -119.7006, label: 'us-west-2 (Oregon)' },
  'ca-central-1': { latitude: 45.5017, longitude: -73.5673, label: 'ca-central-1 (Montreal)' },
  'eu-west-1': { latitude: 53.3498, longitude: -6.2603, label: 'eu-west-1 (Ireland)' },
  'eu-west-2': { latitude: 51.5074, longitude: -0.1278, label: 'eu-west-2 (London)' },
  'eu-west-3': { latitude: 48.8566, longitude: 2.3522, label: 'eu-west-3 (Paris)' },
  'eu-central-1': { latitude: 50.1109, longitude: 8.6821, label: 'eu-central-1 (Frankfurt)' },
  'eu-north-1': { latitude: 59.3293, longitude: 18.0686, label: 'eu-north-1 (Stockholm)' },
  'ap-northeast-1': { latitude: 35.6762, longitude: 139.6503, label: 'ap-northeast-1 (Tokyo)' },
  'ap-northeast-2': { latitude: 37.5665, longitude: 126.9780, label: 'ap-northeast-2 (Seoul)' },
  'ap-southeast-1': { latitude: 1.3521, longitude: 103.8198, label: 'ap-southeast-1 (Singapore)' },
  'ap-southeast-2': { latitude: -33.8688, longitude: 151.2093, label: 'ap-southeast-2 (Sydney)' },
  'ap-south-1': { latitude: 19.0760, longitude: 72.8777, label: 'ap-south-1 (Mumbai)' },
  'sa-east-1': { latitude: -23.5505, longitude: -46.6333, label: 'sa-east-1 (São Paulo)' },
  'me-central-1': { latitude: 25.2048, longitude: 55.2708, label: 'me-central-1 (UAE)' },
  'me-south-1': { latitude: 26.0667, longitude: 50.5577, label: 'me-south-1 (Bahrain)' },
  'af-south-1': { latitude: -33.9249, longitude: 18.4241, label: 'af-south-1 (Cape Town)' },
};

const AWS_ANCHOR_REGIONS = ['us-east-1', 'eu-west-1', 'ap-northeast-1'] as const;
const AWS_GLOBAL_COORDS = { latitude: 38.0336, longitude: -78.5080, uncertaintyKm: 1500 };

export interface AwsEventLogEntry {
  message?: string;
  status?: string;
  timestamp?: number | string;
  summary?: string;
}

export interface AwsHealthEvent {
  arn?: string;
  date?: number | string;
  region_name?: string;
  status?: string | number;
  service?: string;
  service_name?: string;
  summary?: string;
  event_log?: AwsEventLogEntry[];
}

/**
 * Decodes AWS Health JSON payloads which are served as UTF-16 (`charset=utf-16`),
 * with automatic BOM detection and UTF-8 fallback.
 */
export function decodeAwsEventsBuffer(
  buffer: ArrayBuffer,
  contentType?: string | null,
): unknown {
  const bytes = new Uint8Array(buffer);
  const ct = (contentType ?? '').toLowerCase();
  const hasUtf16LeBom = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe;
  const hasUtf16BeBom = bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff;

  let text: string;
  if (hasUtf16BeBom) {
    text = new TextDecoder('utf-16be').decode(bytes);
  } else if (hasUtf16LeBom || ct.includes('utf-16')) {
    text = new TextDecoder('utf-16').decode(bytes);
  } else {
    text = new TextDecoder('utf-8').decode(bytes);
  }

  const normalized = text.replace(/^\uFEFF/, '').trim();
  return JSON.parse(normalized);
}

function extractRegionCode(event: AwsHealthEvent): string | null {
  if (typeof event.arn === 'string') {
    const parts = event.arn.split(':');
    // arn:aws:health:<region>:...
    if (parts.length >= 4 && parts[3]) {
      const candidate = parts[3].trim().toLowerCase();
      if (candidate !== 'global' && Object.prototype.hasOwnProperty.call(AWS_REGION_COORDS, candidate)) {
        return candidate;
      }
      if (/^[a-z]{2}-[a-z]+-\d+$/.test(candidate)) {
        return candidate;
      }
    }
  }
  if (typeof event.region_name === 'string') {
    const lower = event.region_name.trim().toLowerCase();
    for (const key of Object.keys(AWS_REGION_COORDS)) {
      if (lower === key || lower.includes(key)) {
        return key;
      }
    }
  }
  return null;
}

function mapAwsStatus(rawStatus: string | number | undefined): OutageStatus | null {
  const normalized = String(rawStatus ?? '').trim();
  if (normalized === '0') return null; // Resolved
  if (normalized === '3') return 'down';
  if (normalized === '2' || normalized === '1') return 'degraded';
  return 'degraded';
}

function parseAwsTimestamp(raw: number | string | undefined): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum)) {
      return asNum < 1e12 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function createAnchorPoints(nowMs: number, latencyMs: number): OutageDto[] {
  const color = statusToColor('up');
  return AWS_ANCHOR_REGIONS.map((regionId) => {
    const coords = AWS_REGION_COORDS[regionId];
    return {
      id: `aws-anchor-${regionId}`,
      title: `AWS ${coords.label}`,
      description: 'All AWS services operational in this region.',
      link: AWS_STATUS_PAGE_URL,
      thumbnail: getThumbnailUrl('amazonaws', color),
      latencyMs,
      latitude: coords.latitude,
      longitude: coords.longitude,
      uncertaintyKm: 25,
      platform: 'aws',
      status: 'up',
      service: 'amazonaws',
      timestamp: nowMs,
    };
  });
}

export function parseAwsEvents(
  events: unknown,
  nowMs: number = Date.now(),
  latencyMs = 0,
): OutageDto[] {
  if (!Array.isArray(events)) {
    return [];
  }

  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;
  const results: OutageDto[] = [];

  for (let i = 0; i < events.length; i++) {
    const raw = events[i];
    if (!raw || typeof raw !== 'object') continue;
    const event = raw as AwsHealthEvent;

    const status = mapAwsStatus(event.status);
    if (status === null) continue; // Skip resolved events

    const color = statusToColor(status);
    const serviceName =
      (typeof event.service_name === 'string' && event.service_name.trim()) ||
      (typeof event.service === 'string' && event.service.trim()) ||
      'AWS Service';
    const regionCode = extractRegionCode(event);
    const knownCoords = regionCode ? AWS_REGION_COORDS[regionCode] : undefined;

    const latestLog =
      Array.isArray(event.event_log) && event.event_log.length > 0
        ? event.event_log[event.event_log.length - 1]
        : undefined;
    const rawDesc =
      (typeof latestLog?.message === 'string' && latestLog.message.trim()) ||
      (typeof latestLog?.summary === 'string' && latestLog.summary.trim()) ||
      (typeof event.summary === 'string' && event.summary.trim()) ||
      `Active AWS ${status === 'down' ? 'outage' : 'degradation'} reported.`;
    const description = truncateText(rawDesc, 280);

    const timestamp =
      parseAwsTimestamp(latestLog?.timestamp) ??
      parseAwsTimestamp(event.date) ??
      safeNow;

    const idSeed = (event.arn || `${serviceName}-${regionCode || 'global'}-${i}`)
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .slice(0, 64);

    let baseLat = AWS_GLOBAL_COORDS.latitude;
    let baseLng = AWS_GLOBAL_COORDS.longitude;
    let rangeKm = 25;
    let uncertaintyKm = AWS_GLOBAL_COORDS.uncertaintyKm;

    if (knownCoords) {
      baseLat = knownCoords.latitude;
      baseLng = knownCoords.longitude;
      rangeKm = 5;
      uncertaintyKm = 25;
    } else {
      const geoHint = [event.region_name, event.summary].filter(Boolean).join(' ');
      const located = geolocateFromText(geoHint, { jitter: false });
      if (located) {
        baseLat = located.latitude;
        baseLng = located.longitude;
        rangeKm = 5;
        uncertaintyKm = located.uncertaintyKm ?? 50;
      }
    }

    const jittered = applyDeterministicJitter(baseLat, baseLng, rangeKm, `aws-${idSeed}`);
    const regionLabel = regionCode || event.region_name?.trim() || 'Global';

    results.push({
      id: `aws-${idSeed}`,
      title: `AWS ${serviceName} (${regionLabel})`,
      description,
      link: AWS_STATUS_PAGE_URL,
      thumbnail: getThumbnailUrl('amazonaws', color),
      latencyMs: safeLatency,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      uncertaintyKm,
      platform: 'aws',
      status,
      service: 'amazonaws',
      timestamp,
    });
  }

  if (results.length === 0) {
    return createAnchorPoints(safeNow, safeLatency);
  }

  return results;
}
