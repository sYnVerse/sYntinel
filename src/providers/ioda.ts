import type { OutageDto } from '../app/outage.models';
import { geolocateFromText, type GeoLocation } from '../geolocation';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';

export const IODA_DASHBOARD_URL = 'https://ioda.inetintel.cc.gatech.edu/';

export function buildIodaAlertsUrl(nowSec = Math.floor(Date.now() / 1000)): string {
  const until = Math.floor(nowSec);
  const from = until - 3600;
  return `https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?from=${from}&until=${until}&limit=20`;
}

export const ISO2_CENTROIDS: Record<string, GeoLocation> = {
  US: { latitude: 39.8283, longitude: -98.5795, uncertaintyKm: 1500 },
  GB: { latitude: 55.3781, longitude: -3.4360, uncertaintyKm: 300 },
  DE: { latitude: 51.1657, longitude: 10.4515, uncertaintyKm: 300 },
  FR: { latitude: 46.2276, longitude: 2.2137, uncertaintyKm: 300 },
  JP: { latitude: 36.2048, longitude: 138.2529, uncertaintyKm: 400 },
  IN: { latitude: 20.5937, longitude: 78.9629, uncertaintyKm: 800 },
  BR: { latitude: -14.2350, longitude: -51.9253, uncertaintyKm: 1000 },
  AU: { latitude: -25.2744, longitude: 133.7751, uncertaintyKm: 1200 },
  CA: { latitude: 56.1304, longitude: -106.3468, uncertaintyKm: 1500 },
  SG: { latitude: 1.3521, longitude: 103.8198, uncertaintyKm: 10 },
  NL: { latitude: 52.1326, longitude: 5.2913, uncertaintyKm: 80 },
  KR: { latitude: 35.9078, longitude: 127.7669, uncertaintyKm: 150 },
  IR: { latitude: 32.4279, longitude: 53.6880, uncertaintyKm: 600 },
  RU: { latitude: 61.5240, longitude: 105.3188, uncertaintyKm: 2000 },
  UA: { latitude: 48.3794, longitude: 31.1656, uncertaintyKm: 300 },
  ZA: { latitude: -30.5595, longitude: 22.9375, uncertaintyKm: 400 },
  MX: { latitude: 23.6345, longitude: -102.5528, uncertaintyKm: 600 },
  ID: { latitude: -0.7893, longitude: 113.9213, uncertaintyKm: 600 },
  PH: { latitude: 12.8797, longitude: 121.7740, uncertaintyKm: 400 },
  VN: { latitude: 14.0583, longitude: 108.2772, uncertaintyKm: 300 },
  TR: { latitude: 38.9637, longitude: 35.2433, uncertaintyKm: 400 },
  EG: { latitude: 26.8206, longitude: 30.8025, uncertaintyKm: 400 },
  NG: { latitude: 9.0820, longitude: 8.6753, uncertaintyKm: 400 },
  AR: { latitude: -38.4161, longitude: -63.6167, uncertaintyKm: 600 },
  CL: { latitude: -35.6751, longitude: -71.5430, uncertaintyKm: 600 },
  CO: { latitude: 4.5709, longitude: -74.2973, uncertaintyKm: 400 },
  PK: { latitude: 30.3753, longitude: 69.3451, uncertaintyKm: 400 },
  BD: { latitude: 23.6850, longitude: 90.3563, uncertaintyKm: 150 },
  SD: { latitude: 12.8628, longitude: 30.2176, uncertaintyKm: 500 },
  MM: { latitude: 21.9162, longitude: 95.9560, uncertaintyKm: 300 },
  VE: { latitude: 6.4238, longitude: -66.5897, uncertaintyKm: 400 },
  CU: { latitude: 21.5218, longitude: -77.7812, uncertaintyKm: 200 },
  SY: { latitude: 34.8021, longitude: 38.9968, uncertaintyKm: 200 },
  YE: { latitude: 15.5527, longitude: 48.5164, uncertaintyKm: 250 },
  ET: { latitude: 9.1450, longitude: 40.4897, uncertaintyKm: 400 },
  KE: { latitude: -0.0236, longitude: 37.9062, uncertaintyKm: 300 },
  PL: { latitude: 51.9194, longitude: 19.1451, uncertaintyKm: 250 },
  IT: { latitude: 41.8719, longitude: 12.5674, uncertaintyKm: 300 },
  ES: { latitude: 40.4637, longitude: -3.7492, uncertaintyKm: 300 },
  SE: { latitude: 60.1282, longitude: 18.6435, uncertaintyKm: 400 },
  CH: { latitude: 46.8182, longitude: 8.2275, uncertaintyKm: 80 },
};

export interface IodaEntity {
  code?: string;
  name?: string;
  type?: string;
  attrs?: Record<string, unknown>;
}

export interface IodaAlert {
  datasource?: string;
  entity?: IodaEntity;
  time?: number;
  level?: string;
  value?: number;
  historyValue?: number;
}

export interface IodaAlertsPayload {
  data?: unknown;
}

const SEVERITY_RANK: Record<OutageStatus, number> = {
  down: 3,
  degraded: 2,
  up: 1,
};

function mapIodaLevel(level?: string): OutageStatus | null {
  const normalized = (level ?? '').trim().toLowerCase();
  if (normalized === 'critical') return 'down';
  if (normalized === 'warning') return 'degraded';
  return null;
}

function formatDatasource(datasource?: string): string {
  const raw = (datasource ?? '').trim().toLowerCase();
  if (raw === 'bgp') return 'BGP';
  if (raw === 'ping-slash24') return 'Active Probing';
  if (raw === 'gtr') return 'Darknet (GTR)';
  if (raw === 'merit-nt') return 'Darknet (Merit NT)';
  if (raw === 'ucsd-nt') return 'Darknet (UCSD NT)';
  if (raw === 'darknet') return 'Darknet';
  return datasource?.trim() || 'Network Telemetry';
}

function toTimestampMs(time?: number): number {
  if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) {
    return Date.now();
  }
  return time > 1e12 ? Math.round(time) : Math.round(time * 1000);
}

function lookupCentroid(code: string, seed: string): GeoLocation | null {
  const upper = code.trim().toUpperCase();
  if (!Object.prototype.hasOwnProperty.call(ISO2_CENTROIDS, upper)) {
    return null;
  }
  const centroid = ISO2_CENTROIDS[upper];
  const jittered = applyDeterministicJitter(
    centroid.latitude,
    centroid.longitude,
    Math.min(centroid.uncertaintyKm ?? 50, 40),
    `ioda-${seed}`,
  );
  return {
    latitude: jittered.latitude,
    longitude: jittered.longitude,
    uncertaintyKm: centroid.uncertaintyKm,
  };
}

function geolocateIodaEntity(entity: IodaEntity | undefined, code: string, name: string): GeoLocation | null {
  if (name) {
    const byText = geolocateFromText(name, { jitter: false });
    if (byText) {
      const jittered = applyDeterministicJitter(
        byText.latitude,
        byText.longitude,
        Math.min(byText.uncertaintyKm ?? 2.5, 40),
        `ioda-${code}`,
      );
      return {
        latitude: jittered.latitude,
        longitude: jittered.longitude,
        uncertaintyKm: byText.uncertaintyKm,
      };
    }
  }

  const byCode = lookupCentroid(code, code);
  if (byCode) {
    return byCode;
  }

  // Check ISO-2 country prefix for region codes (e.g. "US-CA" -> "US")
  const regionPrefixMatch = code.trim().toUpperCase().match(/^([A-Z]{2})[-_]/);
  if (regionPrefixMatch) {
    const byPrefix = lookupCentroid(regionPrefixMatch[1], code);
    if (byPrefix) {
      return byPrefix;
    }
  }

  // Check entity.attrs.country / country_code for ASNs and regions
  const attrs = entity?.attrs;
  if (attrs && typeof attrs === 'object') {
    const attrCountry =
      (typeof attrs['country_code'] === 'string' && attrs['country_code']) ||
      (typeof attrs['country'] === 'string' && attrs['country']) ||
      '';
    if (attrCountry) {
      const byAttrCode = lookupCentroid(attrCountry, code);
      if (byAttrCode) {
        return byAttrCode;
      }
      const byAttrText = geolocateFromText(attrCountry, { jitter: false });
      if (byAttrText) {
        const jittered = applyDeterministicJitter(
          byAttrText.latitude,
          byAttrText.longitude,
          Math.min(byAttrText.uncertaintyKm ?? 50, 40),
          `ioda-${code}`,
        );
        return {
          latitude: jittered.latitude,
          longitude: jittered.longitude,
          uncertaintyKm: byAttrText.uncertaintyKm,
        };
      }
    }
  }

  return null;
}

function buildIodaEntityLink(entity: IodaEntity | undefined, code: string): string {
  const type = typeof entity?.type === 'string' ? entity.type.trim().toLowerCase() : '';
  const encodedCode = encodeURIComponent(code.trim());
  if (type === 'country' && encodedCode) {
    return `${IODA_DASHBOARD_URL}country/${encodedCode}`;
  }
  if (type === 'asn' && encodedCode) {
    return `${IODA_DASHBOARD_URL}asn/${encodedCode}`;
  }
  return IODA_DASHBOARD_URL;
}

export function parseIodaAlerts(payload: unknown, latencyMs = 0): OutageDto[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return [];
  }

  const rawData = (payload as IodaAlertsPayload).data;
  if (!Array.isArray(rawData)) {
    return [];
  }

  const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;
  const deduped = new Map<string, { alert: IodaAlert; status: OutageStatus; code: string; name: string }>();

  for (const item of rawData) {
    if (!item || typeof item !== 'object') continue;
    const alert = item as IodaAlert;
    const status = mapIodaLevel(alert.level);
    if (!status) continue;

    const code = typeof alert.entity?.code === 'string' ? alert.entity.code.trim() : '';
    if (!code) continue;

    const key = code.toUpperCase();
    const name =
      typeof alert.entity?.name === 'string' && alert.entity.name.trim()
        ? alert.entity.name.trim()
        : code;

    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, { alert, status, code, name });
      continue;
    }

    const newRank = SEVERITY_RANK[status];
    const oldRank = SEVERITY_RANK[existing.status];
    const newTime = toTimestampMs(alert.time);
    const oldTime = toTimestampMs(existing.alert.time);

    if (newRank > oldRank || (newRank === oldRank && newTime > oldTime)) {
      deduped.set(key, { alert, status, code, name });
    }
  }

  const results: OutageDto[] = [];

  for (const { alert, status, code, name } of deduped.values()) {
    const loc = geolocateIodaEntity(alert.entity, code, name);
    if (!loc) {
      continue;
    }

    const color = statusToColor(status);
    const sourceLabel = formatDatasource(alert.datasource);
    const severityText = status === 'down' ? 'critical' : 'warning';
    const title = name === code ? `IODA: ${name}` : `IODA: ${name} (${code})`;
    const metricSuffix =
      typeof alert.value === 'number' &&
      Number.isFinite(alert.value) &&
      typeof alert.historyValue === 'number' &&
      Number.isFinite(alert.historyValue)
        ? ` (value ${alert.value} vs baseline ${alert.historyValue})`
        : '';
    const description = truncateText(
      `IODA ${sourceLabel} ${severityText} alert for ${name}${metricSuffix}.`,
      280,
    );
    const safeId = code.toLowerCase().replace(/[^a-z0-9_-]/g, '-');

    results.push({
      id: `ioda-${safeId}`,
      title,
      description,
      link: buildIodaEntityLink(alert.entity, code),
      thumbnail: getThumbnailUrl('ioda', color),
      latencyMs: safeLatency,
      latitude: loc.latitude,
      longitude: loc.longitude,
      uncertaintyKm: loc.uncertaintyKm ?? 300,
      platform: 'ioda',
      status,
      service: 'ioda',
      timestamp: toTimestampMs(alert.time),
    });
  }

  return results;
}
