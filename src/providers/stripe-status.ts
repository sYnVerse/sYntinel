import type { OutageDto } from '../app/outage.models';
import {
  applyDeterministicJitter,
  getThumbnailUrl,
  statusToColor,
  truncateText,
  type OutageStatus,
} from './icons';

export const STRIPE_STATUS_URL = 'https://status.stripe.com/current';
export const STRIPE_STATUS_PAGE_URL = 'https://status.stripe.com/';

const STRIPE_HQ_COORDS = {
  latitude: 37.6547,
  longitude: -122.4077,
  uncertaintyKm: 25,
};

export interface StripeStatusPayload {
  largestatus?: string;
  message?: string;
  time?: string | number;
  statuses?: Record<string, string>;
}

function mapStripeStatus(raw?: string): OutageStatus {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (normalized === 'down' || normalized === 'major' || normalized === 'outage') {
    return 'down';
  }
  if (normalized === 'degraded' || normalized === 'minor' || normalized === 'warn') {
    return 'degraded';
  }
  return 'up';
}

export function parseStripeStatus(
  payload: unknown,
  nowMs: number = Date.now(),
  latencyMs = 0,
): OutageDto[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return [];
  }

  const data = payload as StripeStatusPayload;
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;

  let status = mapStripeStatus(data.largestatus);
  const impactedComponents: string[] = [];

  if (data.statuses && typeof data.statuses === 'object' && !Array.isArray(data.statuses)) {
    for (const [component, compStatus] of Object.entries(data.statuses)) {
      const mapped = mapStripeStatus(compStatus);
      if (mapped !== 'up') {
        impactedComponents.push(component);
        if (mapped === 'down') {
          status = 'down';
        } else if (status === 'up') {
          status = 'degraded';
        }
      }
    }
  }

  let description: string;
  const rawMessage = typeof data.message === 'string' ? data.message.trim() : '';
  if (status === 'up') {
    description = truncateText(rawMessage || 'All Stripe services are operating normally.', 280);
  } else {
    const parts: string[] = [];
    if (impactedComponents.length > 0) {
      parts.push(`Impacted: ${impactedComponents.join(', ')}.`);
    }
    if (rawMessage) {
      parts.push(rawMessage);
    }
    description = truncateText(
      parts.length > 0 ? parts.join(' ') : `Stripe reported status: ${status.toUpperCase()}.`,
      280,
    );
  }

  let timestamp = NaN;
  if (typeof data.time === 'number' && Number.isFinite(data.time)) {
    timestamp = data.time < 1e12 ? data.time * 1000 : data.time;
  } else if (typeof data.time === 'string' && data.time.trim()) {
    timestamp = Date.parse(data.time);
  }

  const jittered = applyDeterministicJitter(
    STRIPE_HQ_COORDS.latitude,
    STRIPE_HQ_COORDS.longitude,
    5,
    'stripe-status',
  );
  const color = statusToColor(status);

  return [
    {
      id: 'stripe-status',
      title: 'Stripe',
      description,
      link: STRIPE_STATUS_PAGE_URL,
      thumbnail: getThumbnailUrl('stripe', color),
      latencyMs: safeLatency,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      uncertaintyKm: STRIPE_HQ_COORDS.uncertaintyKm,
      platform: 'stripe',
      status,
      service: 'stripe',
      timestamp: Number.isFinite(timestamp) ? timestamp : safeNow,
    },
  ];
}
