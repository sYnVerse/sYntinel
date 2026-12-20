import type { OutageDto } from '../app/outage.models';
import { geolocateFromText } from '../geolocation';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';
import { parseRssFeed } from './rss';

export const AZURE_STATUS_FEED_URL = 'https://azure.status.microsoft/en-us/status/feed/';
export const AZURE_STATUS_PAGE_URL = 'https://azure.status.microsoft/en-us/status';

export interface AzureRegionCoords {
  latitude: number;
  longitude: number;
  label: string;
}

export const AZURE_REGION_COORDS: Record<string, AzureRegionCoords> = {
  'east us': { latitude: 37.3719, longitude: -79.8164, label: 'East US (Virginia)' },
  'east us 2': { latitude: 36.6681, longitude: -78.3889, label: 'East US 2 (Virginia)' },
  'west us': { latitude: 37.7830, longitude: -122.4170, label: 'West US (California)' },
  'west us 2': { latitude: 47.2330, longitude: -119.8520, label: 'West US 2 (Washington)' },
  'west us 3': { latitude: 33.4484, longitude: -112.0740, label: 'West US 3 (Phoenix)' },
  'central us': { latitude: 41.5908, longitude: -93.6208, label: 'Central US (Iowa)' },
  'north central us': { latitude: 41.8819, longitude: -87.6278, label: 'North Central US (Illinois)' },
  'south central us': { latitude: 29.4167, longitude: -98.5000, label: 'South Central US (Texas)' },
  'west europe': { latitude: 52.3676, longitude: 4.9041, label: 'West Europe (Netherlands)' },
  'north europe': { latitude: 53.3478, longitude: -6.2597, label: 'North Europe (Ireland)' },
  'uk south': { latitude: 50.9410, longitude: -0.7990, label: 'UK South (London)' },
  'france central': { latitude: 46.3772, longitude: 2.3730, label: 'France Central (Paris)' },
  'germany west central': { latitude: 50.1109, longitude: 8.6821, label: 'Germany West Central (Frankfurt)' },
  'southeast asia': { latitude: 1.3521, longitude: 103.8198, label: 'Southeast Asia (Singapore)' },
  'east asia': { latitude: 22.2670, longitude: 114.1880, label: 'East Asia (Hong Kong)' },
  'japan east': { latitude: 35.6800, longitude: 139.7700, label: 'Japan East (Tokyo)' },
  'australia east': { latitude: -33.8600, longitude: 151.2094, label: 'Australia East (Sydney)' },
  'canada central': { latitude: 43.6530, longitude: -79.3830, label: 'Canada Central (Toronto)' },
  'brazil south': { latitude: -23.5500, longitude: -46.6330, label: 'Brazil South (São Paulo)' },
  'central india': { latitude: 18.5822, longitude: 73.9197, label: 'Central India (Pune)' },
};

const AZURE_ANCHOR_REGIONS = ['east us', 'west europe', 'southeast asia'] as const;
const AZURE_HQ_COORDS = { latitude: 47.6740, longitude: -122.1215, uncertaintyKm: 1500 };

const AZURE_DOWN_RE =
  /\b(outage|unavailable|down|critical|major service interruption|service interruption)\b/i;

function inferAzureStatus(text: string): OutageStatus {
  return AZURE_DOWN_RE.test(text) ? 'down' : 'degraded';
}

function matchAzureRegion(text: string): { key: string; coords: AzureRegionCoords } | null {
  const lower = text.toLowerCase();
  const entries = Object.entries(AZURE_REGION_COORDS).sort((a, b) => b[0].length - a[0].length);
  for (const [key, coords] of entries) {
    const re = new RegExp(`(?<![\\w])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'i');
    if (re.test(lower)) {
      return { key, coords };
    }
  }
  return null;
}

function sanitizeId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function createAnchorPoints(timestampMs: number, latencyMs: number): OutageDto[] {
  const color = statusToColor('up');
  return AZURE_ANCHOR_REGIONS.map((regionKey) => {
    const coords = AZURE_REGION_COORDS[regionKey];
    const slug = regionKey.replace(/\s+/g, '-');
    return {
      id: `azure-anchor-${slug}`,
      title: `Azure ${coords.label}`,
      description: 'All Microsoft Azure services operational in this region.',
      link: AZURE_STATUS_PAGE_URL,
      thumbnail: getThumbnailUrl('microsoftazure', color),
      latencyMs,
      latitude: coords.latitude,
      longitude: coords.longitude,
      uncertaintyKm: 25,
      platform: 'azure',
      status: 'up',
      service: 'microsoftazure',
      timestamp: timestampMs,
    };
  });
}

export function parseAzureRss(
  xml: unknown,
  nowMs: number = Date.now(),
  latencyMs = 0,
): OutageDto[] {
  if (typeof xml !== 'string') {
    return [];
  }

  const channel = parseRssFeed(xml);
  if (!channel) {
    return [];
  }

  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;
  const buildTime = Date.parse(channel.lastBuildDate || '');
  const channelTimestamp = Number.isFinite(buildTime) ? buildTime : safeNow;

  if (channel.items.length === 0) {
    return createAnchorPoints(channelTimestamp, safeLatency);
  }

  const results: OutageDto[] = [];

  for (let i = 0; i < channel.items.length; i++) {
    const item = channel.items[i];
    const title = item.title || 'Microsoft Azure Incident';
    const combinedText = `${title} ${item.description} ${item.categories.join(' ')}`.trim();
    const status = inferAzureStatus(combinedText);
    const color = statusToColor(status);

    const rawId = item.guid || item.link || `${title}-${item.pubDate || i}`;
    const itemKey = sanitizeId(rawId) || `${i}`;

    const parsedPubDate = Date.parse(item.pubDate || '');
    const timestamp = Number.isFinite(parsedPubDate) ? parsedPubDate : channelTimestamp;

    const description = truncateText(
      item.description || `Active Microsoft Azure ${status === 'down' ? 'outage' : 'degradation'} reported.`,
      280,
    );

    const link =
      item.link && (item.link.startsWith('http://') || item.link.startsWith('https://'))
        ? item.link
        : AZURE_STATUS_PAGE_URL;

    const azureRegion = matchAzureRegion(combinedText);
    const geoMatch = azureRegion ? null : geolocateFromText(combinedText, { jitter: false });

    const baseLat = azureRegion?.coords.latitude ?? geoMatch?.latitude ?? AZURE_HQ_COORDS.latitude;
    const baseLng = azureRegion?.coords.longitude ?? geoMatch?.longitude ?? AZURE_HQ_COORDS.longitude;
    const rangeKm = azureRegion || geoMatch ? 5 : 25;
    const uncertaintyKm = azureRegion
      ? 25
      : geoMatch
        ? (geoMatch.uncertaintyKm ?? 50)
        : AZURE_HQ_COORDS.uncertaintyKm;

    const jittered = applyDeterministicJitter(baseLat, baseLng, rangeKm, `azure-${itemKey}`);

    results.push({
      id: `azure-${itemKey}`,
      title: title.toLowerCase().startsWith('azure') ? title : `Azure ${title}`,
      description,
      link,
      thumbnail: getThumbnailUrl('microsoftazure', color),
      latencyMs: safeLatency,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      uncertaintyKm,
      platform: 'azure',
      status,
      service: 'microsoftazure',
      timestamp,
    });
  }

  return results;
}
