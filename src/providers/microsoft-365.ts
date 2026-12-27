import type { OutageDto } from '../app/outage.models';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';

export const MICROSOFT_365_STATUS_URL = 'https://status.cloud.microsoft/api/posts/m365Consumer';
export const MICROSOFT_365_STATUS_PAGE_URL = 'https://status.cloud.microsoft/';

const MICROSOFT_365_HQ_COORDS = {
  latitude: 47.674,
  longitude: -122.1215,
  uncertaintyKm: 25,
};

const M365_DOWN_RE =
  /\b(outage|down|unavailable|major service interruption|service interruption)\b/i;

export interface Microsoft365ServiceEntry {
  ServiceName?: string;
  ServiceDisplayName?: string;
  Status?: string;
  Title?: string;
  Message?: string;
  LastUpdatedTime?: string;
}

const STATUS_WEIGHT: Record<OutageStatus, number> = {
  up: 1,
  degraded: 2,
  down: 3,
};

function mapServiceStatus(entry: Microsoft365ServiceEntry): OutageStatus {
  const statusText = (entry.Status ?? '').trim();
  if (statusText.toLowerCase() === 'operational') {
    return 'up';
  }
  const combined = `${statusText} ${entry.Title ?? ''} ${entry.Message ?? ''}`;
  return M365_DOWN_RE.test(combined) ? 'down' : 'degraded';
}

export function parseMicrosoft365Status(
  payload: unknown,
  nowMs: number = Date.now(),
  latencyMs = 0,
): OutageDto[] {
  if (!Array.isArray(payload) || payload.length === 0) {
    return [];
  }

  const entries = payload.filter((item): item is Microsoft365ServiceEntry =>
    Boolean(item && typeof item === 'object'),
  );
  if (entries.length === 0) {
    return [];
  }

  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;

  let worstStatus: OutageStatus = 'up';
  let latestTimestamp = -Infinity;
  const impacted: Array<{ entry: Microsoft365ServiceEntry; status: OutageStatus; name: string }> =
    [];

  for (const entry of entries) {
    const status = mapServiceStatus(entry);
    if (STATUS_WEIGHT[status] > STATUS_WEIGHT[worstStatus]) {
      worstStatus = status;
    }

    const parsedTime = Date.parse(entry.LastUpdatedTime || '');
    if (Number.isFinite(parsedTime) && parsedTime > latestTimestamp) {
      latestTimestamp = parsedTime;
    }

    if (status !== 'up') {
      const name =
        (typeof entry.ServiceDisplayName === 'string' && entry.ServiceDisplayName.trim()) ||
        (typeof entry.ServiceName === 'string' && entry.ServiceName.trim()) ||
        'Unknown Service';
      impacted.push({ entry, status, name });
    }
  }

  let description: string;
  if (impacted.length === 0) {
    description = `All monitored Microsoft 365 services (${entries.length}/${entries.length}) are operational.`;
  } else {
    const impactedNames = impacted.map((item) => item.name).join(', ');
    const primary =
      impacted.find((item) => item.status === worstStatus)?.entry ?? impacted[0].entry;
    const headline = (primary.Title ?? '').trim();
    const detail = (primary.Message ?? '').trim();
    const summaryParts = [`Impacted (${impacted.length}/${entries.length}): ${impactedNames}.`];
    if (headline) summaryParts.push(headline);
    if (detail && detail !== headline) summaryParts.push(detail);
    description = truncateText(summaryParts.join(' '), 280);
  }

  const color = statusToColor(worstStatus);
  const jittered = applyDeterministicJitter(
    MICROSOFT_365_HQ_COORDS.latitude,
    MICROSOFT_365_HQ_COORDS.longitude,
    5,
    'microsoft-365-status',
  );

  return [
    {
      id: 'microsoft-365-status',
      title: 'Microsoft 365',
      description,
      link: MICROSOFT_365_STATUS_PAGE_URL,
      thumbnail: getThumbnailUrl('microsoft365', color),
      latencyMs: safeLatency,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      uncertaintyKm: MICROSOFT_365_HQ_COORDS.uncertaintyKm,
      platform: 'microsoft-365',
      status: worstStatus,
      service: 'microsoft365',
      timestamp: Number.isFinite(latestTimestamp) ? latestTimestamp : safeNow,
    },
  ];
}
