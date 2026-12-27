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
  GB: { latitude: 55.3781, longitude: -3.436, uncertaintyKm: 300 },
  DE: { latitude: 51.1657, longitude: 10.4515, uncertaintyKm: 300 },
  FR: { latitude: 46.2276, longitude: 2.2137, uncertaintyKm: 300 },
  JP: { latitude: 36.2048, longitude: 138.2529, uncertaintyKm: 400 },
  IN: { latitude: 20.5937, longitude: 78.9629, uncertaintyKm: 800 },
  BR: { latitude: -14.235, longitude: -51.9253, uncertaintyKm: 1000 },
  AU: { latitude: -25.2744, longitude: 133.7751, uncertaintyKm: 1200 },
  CA: { latitude: 56.1304, longitude: -106.3468, uncertaintyKm: 1500 },
  SG: { latitude: 1.3521, longitude: 103.8198, uncertaintyKm: 10 },
  NL: { latitude: 52.1326, longitude: 5.2913, uncertaintyKm: 80 },
  KR: { latitude: 35.9078, longitude: 127.7669, uncertaintyKm: 150 },
  IR: { latitude: 32.4279, longitude: 53.688, uncertaintyKm: 600 },
  RU: { latitude: 61.524, longitude: 105.3188, uncertaintyKm: 2000 },
  UA: { latitude: 48.3794, longitude: 31.1656, uncertaintyKm: 300 },
  ZA: { latitude: -30.5595, longitude: 22.9375, uncertaintyKm: 400 },
  MX: { latitude: 23.6345, longitude: -102.5528, uncertaintyKm: 600 },
  ID: { latitude: -0.7893, longitude: 113.9213, uncertaintyKm: 600 },
  PH: { latitude: 12.8797, longitude: 121.774, uncertaintyKm: 400 },
  VN: { latitude: 14.0583, longitude: 108.2772, uncertaintyKm: 300 },
  TR: { latitude: 38.9637, longitude: 35.2433, uncertaintyKm: 400 },
  EG: { latitude: 26.8206, longitude: 30.8025, uncertaintyKm: 400 },
  NG: { latitude: 9.082, longitude: 8.6753, uncertaintyKm: 400 },
  AR: { latitude: -38.4161, longitude: -63.6167, uncertaintyKm: 600 },
  CL: { latitude: -35.6751, longitude: -71.543, uncertaintyKm: 600 },
  CO: { latitude: 4.5709, longitude: -74.2973, uncertaintyKm: 400 },
  PK: { latitude: 30.3753, longitude: 69.3451, uncertaintyKm: 400 },
  BD: { latitude: 23.685, longitude: 90.3563, uncertaintyKm: 150 },
  SD: { latitude: 12.8628, longitude: 30.2176, uncertaintyKm: 500 },
  MM: { latitude: 21.9162, longitude: 95.956, uncertaintyKm: 300 },
  VE: { latitude: 6.4238, longitude: -66.5897, uncertaintyKm: 400 },
  CU: { latitude: 21.5218, longitude: -77.7812, uncertaintyKm: 200 },
  SY: { latitude: 34.8021, longitude: 38.9968, uncertaintyKm: 200 },
  YE: { latitude: 15.5527, longitude: 48.5164, uncertaintyKm: 250 },
  ET: { latitude: 9.145, longitude: 40.4897, uncertaintyKm: 400 },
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

const DATASOURCE_LABELS: Record<string, string> = {
  bgp: 'BGP',
  'ping-slash24': 'Active Probing',
  gtr: 'Darknet (GTR)',
  'merit-nt': 'Darknet (Merit NT)',
  'ucsd-nt': 'Darknet (UCSD NT)',
  darknet: 'Darknet',
};

function isFinitePositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function formatDatasource(datasource?: string): string {
  const raw = (datasource ?? '').trim().toLowerCase();
  return DATASOURCE_LABELS[raw] ?? (datasource?.trim() || 'Network Telemetry');
}

function toTimestampMs(time?: number): number {
  if (!isFinitePositiveNumber(time)) {
    return Date.now();
  }
  return time > 1e12 ? Math.round(time) : Math.round(time * 1000);
}

function jitterLocation(location: GeoLocation, defaultRadiusKm: number, seed: string): GeoLocation {
  const jittered = applyDeterministicJitter(
    location.latitude,
    location.longitude,
    Math.min(location.uncertaintyKm ?? defaultRadiusKm, 40),
    `ioda-${seed}`,
  );
  return {
    latitude: jittered.latitude,
    longitude: jittered.longitude,
    uncertaintyKm: location.uncertaintyKm,
  };
}

function lookupCentroid(code: string, seed: string): GeoLocation | null {
  const upper = code.trim().toUpperCase();
  if (!Object.prototype.hasOwnProperty.call(ISO2_CENTROIDS, upper)) {
    return null;
  }
  return jitterLocation(ISO2_CENTROIDS[upper], 50, seed);
}

function geolocateByText(text: string, defaultRadiusKm: number, seed: string): GeoLocation | null {
  if (!text) {
    return null;
  }
  const match = geolocateFromText(text, { jitter: false });
  return match ? jitterLocation(match, defaultRadiusKm, seed) : null;
}

function extractAttrCountry(entity: IodaEntity | undefined): string {
  const attrs = entity?.attrs;
  if (!attrs || typeof attrs !== 'object') {
    return '';
  }
  if (typeof attrs['country_code'] === 'string' && attrs['country_code']) {
    return attrs['country_code'];
  }
  return typeof attrs['country'] === 'string' ? attrs['country'] : '';
}

function geolocateByAttrs(entity: IodaEntity | undefined, seed: string): GeoLocation | null {
  const attrCountry = extractAttrCountry(entity);
  if (!attrCountry) {
    return null;
  }
  return lookupCentroid(attrCountry, seed) ?? geolocateByText(attrCountry, 50, seed);
}

function geolocateIodaEntity(
  entity: IodaEntity | undefined,
  code: string,
  name: string,
): GeoLocation | null {
  const byName = geolocateByText(name, 2.5, code);
  if (byName) return byName;

  const byCode = lookupCentroid(code, code);
  if (byCode) return byCode;

  // Check ISO-2 country prefix for region codes (e.g. "US-CA" -> "US")
  const regionPrefixMatch = code
    .trim()
    .toUpperCase()
    .match(/^([A-Z]{2})[-_]/);
  if (regionPrefixMatch) {
    const byPrefix = lookupCentroid(regionPrefixMatch[1], code);
    if (byPrefix) return byPrefix;
  }

  return geolocateByAttrs(entity, code);
}

interface DedupedIodaAlert {
  alert: IodaAlert;
  status: OutageStatus;
  code: string;
  name: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractIodaRawData(payload: unknown): unknown[] {
  if (!isRecord(payload)) {
    return [];
  }
  const rawData = (payload as IodaAlertsPayload).data;
  return Array.isArray(rawData) ? rawData : [];
}

function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function parseAlertCandidate(item: unknown): DedupedIodaAlert | null {
  if (!isRecord(item)) {
    return null;
  }
  const alert = item as IodaAlert;
  const status = mapIodaLevel(alert.level);
  const code = trimmedString(alert.entity?.code);
  if (!status || !code) {
    return null;
  }
  return { alert, status, code, name: trimmedString(alert.entity?.name) || code };
}

function shouldReplaceAlert(existing: DedupedIodaAlert, candidate: DedupedIodaAlert): boolean {
  const newRank = SEVERITY_RANK[candidate.status];
  const oldRank = SEVERITY_RANK[existing.status];
  if (newRank !== oldRank) {
    return newRank > oldRank;
  }
  return toTimestampMs(candidate.alert.time) > toTimestampMs(existing.alert.time);
}

function deduplicateIodaAlerts(rawData: unknown[]): DedupedIodaAlert[] {
  const deduped = new Map<string, DedupedIodaAlert>();
  for (const item of rawData) {
    const candidate = parseAlertCandidate(item);
    if (!candidate) continue;
    const key = candidate.code.toUpperCase();
    const existing = deduped.get(key);
    if (!existing || shouldReplaceAlert(existing, candidate)) {
      deduped.set(key, candidate);
    }
  }
  return Array.from(deduped.values());
}

function formatIodaMetricSuffix(alert: IodaAlert): string {
  if (!isFiniteNumber(alert.value) || !isFiniteNumber(alert.historyValue)) {
    return '';
  }
  return ` (value ${alert.value} vs baseline ${alert.historyValue})`;
}

function toIodaOutageDto(entry: DedupedIodaAlert, safeLatency: number): OutageDto | null {
  const { alert, status, code, name } = entry;
  const loc = geolocateIodaEntity(alert.entity, code, name);
  if (!loc) {
    return null;
  }
  const sourceLabel = formatDatasource(alert.datasource);
  const severityText = status === 'down' ? 'critical' : 'warning';
  const title = name === code ? `IODA: ${name}` : `IODA: ${name} (${code})`;
  const description = truncateText(
    `IODA ${sourceLabel} ${severityText} alert for ${name}${formatIodaMetricSuffix(alert)}.`,
    280,
  );
  const safeId = code.toLowerCase().replace(/[^a-z0-9_-]/g, '-');

  return {
    id: `ioda-${safeId}`,
    title,
    description,
    link: buildIodaEntityLink(alert.entity, code),
    thumbnail: getThumbnailUrl('ioda', statusToColor(status)),
    latencyMs: safeLatency,
    latitude: loc.latitude,
    longitude: loc.longitude,
    uncertaintyKm: loc.uncertaintyKm ?? 300,
    platform: 'ioda',
    status,
    service: 'ioda',
    timestamp: toTimestampMs(alert.time),
  };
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
  const rawData = extractIodaRawData(payload);
  if (rawData.length === 0) {
    return [];
  }
  const safeLatency = isFiniteNumber(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;
  return deduplicateIodaAlerts(rawData)
    .map((entry) => toIodaOutageDto(entry, safeLatency))
    .filter((dto): dto is OutageDto => dto !== null);
}
