import type { OutageDto } from '../app/outage.models';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';

export const SLACK_STATUS_URL = 'https://slack-status.com/api/v2.0.0/current';
export const SLACK_STATUS_PAGE_URL = 'https://slack-status.com/';

const SLACK_HQ_COORDS = {
  latitude: 37.7749,
  longitude: -122.4194,
  uncertaintyKm: 25,
};

export interface SlackIncident {
  id?: number | string;
  title?: string;
  type?: string;
  status?: string;
  url?: string;
  date_created?: string;
  date_updated?: string;
  services?: string[];
}

export interface SlackStatusPayload {
  status?: string;
  date_updated?: string;
  active_incidents?: SlackIncident[];
}

export function parseSlackStatus(
  payload: unknown,
  nowMs: number = Date.now(),
  latencyMs = 0,
): OutageDto[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return [];
  }

  const data = payload as SlackStatusPayload;
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;
  const incidents = Array.isArray(data.active_incidents)
    ? data.active_incidents.filter((item): item is SlackIncident =>
        Boolean(item && typeof item === 'object'),
      )
    : [];

  let status: OutageStatus = 'up';
  let description = 'Slack is up and running.';
  let link = SLACK_STATUS_PAGE_URL;
  let timestamp = Date.parse(data.date_updated || '');

  if (incidents.length > 0) {
    const hasOutage = incidents.some((inc) => {
      const type = (inc.type ?? '').trim().toLowerCase();
      const title = (inc.title ?? '').trim().toLowerCase();
      return type === 'outage' || /\b(outage|unavailable|down)\b/.test(title);
    });
    status = hasOutage ? 'down' : 'degraded';

    const sorted = [...incidents].sort((a, b) => {
      const ta = Date.parse(a.date_updated || a.date_created || '') || 0;
      const tb = Date.parse(b.date_updated || b.date_created || '') || 0;
      return tb - ta;
    });
    const latest = sorted[0];
    if (typeof latest.url === 'string' && latest.url.trim().startsWith('http')) {
      link = latest.url.trim();
    }
    const latestTime = Date.parse(latest.date_updated || latest.date_created || '');
    if (Number.isFinite(latestTime)) {
      timestamp = latestTime;
    }

    const impactedServices = Array.from(
      new Set(
        incidents.flatMap((inc) =>
          Array.isArray(inc.services)
            ? inc.services.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            : [],
        ),
      ),
    );
    const titles = incidents
      .map((inc) => (typeof inc.title === 'string' ? inc.title.trim() : ''))
      .filter((t) => t.length > 0);
    const parts: string[] = [];
    if (impactedServices.length > 0) {
      parts.push(`Impacted: ${impactedServices.join(', ')}.`);
    }
    if (titles.length > 0) {
      parts.push(titles.join('; '));
    }
    description = truncateText(
      parts.length > 0
        ? parts.join(' ')
        : `Active Slack ${status === 'down' ? 'outage' : 'incident'} reported.`,
      280,
    );
  } else if (typeof data.status === 'string' && data.status.trim().toLowerCase() !== 'ok') {
    status = 'degraded';
    description = `Slack status reported as ${data.status.trim()}.`;
  }

  const jittered = applyDeterministicJitter(
    SLACK_HQ_COORDS.latitude,
    SLACK_HQ_COORDS.longitude,
    5,
    'slack-status',
  );
  const color = statusToColor(status);

  return [
    {
      id: 'slack-status',
      title: 'Slack',
      description,
      link,
      thumbnail: getThumbnailUrl('slack', color),
      latencyMs: safeLatency,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      uncertaintyKm: SLACK_HQ_COORDS.uncertaintyKm,
      platform: 'slack',
      status,
      service: 'slack',
      timestamp: Number.isFinite(timestamp) ? timestamp : safeNow,
    },
  ];
}
