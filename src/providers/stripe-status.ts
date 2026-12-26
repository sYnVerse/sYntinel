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

const STRIPE_DOWN_STATUSES = new Set(['down', 'major', 'outage']);
const STRIPE_DEGRADED_STATUSES = new Set(['degraded', 'minor', 'warn']);

function mapStripeStatus(raw?: string): OutageStatus {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (STRIPE_DOWN_STATUSES.has(normalized)) {
    return 'down';
  }
  return STRIPE_DEGRADED_STATUSES.has(normalized) ? 'degraded' : 'up';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function escalateStatus(current: OutageStatus, next: OutageStatus): OutageStatus {
  if (next === 'down' || current === 'down') return 'down';
  return next === 'degraded' || current === 'degraded' ? 'degraded' : 'up';
}

function collectComponentImpacts(
  baseStatus: OutageStatus,
  statuses: unknown,
): { status: OutageStatus; impactedComponents: string[] } {
  let status = baseStatus;
  const impactedComponents: string[] = [];
  if (!isPlainObject(statuses)) {
    return { status, impactedComponents };
  }
  for (const [component, compStatus] of Object.entries(statuses)) {
    const mapped = mapStripeStatus(typeof compStatus === 'string' ? compStatus : undefined);
    if (mapped === 'up') continue;
    impactedComponents.push(component);
    status = escalateStatus(status, mapped);
  }
  return { status, impactedComponents };
}

function buildStripeDescription(
  status: OutageStatus,
  rawMessage: string,
  impactedComponents: string[],
): string {
  if (status === 'up') {
    return truncateText(rawMessage || 'All Stripe services are operating normally.', 280);
  }
  const parts: string[] = [];
  if (impactedComponents.length > 0) {
    parts.push(`Impacted: ${impactedComponents.join(', ')}.`);
  }
  if (rawMessage) {
    parts.push(rawMessage);
  }
  const fallback = `Stripe reported status: ${status.toUpperCase()}.`;
  return truncateText(parts.length > 0 ? parts.join(' ') : fallback, 280);
}

function parseStripeTimestamp(time: StripeStatusPayload['time'], fallbackMs: number): number {
  let timestamp = NaN;
  if (typeof time === 'number' && Number.isFinite(time)) {
    timestamp = time < 1e12 ? time * 1000 : time;
  } else if (typeof time === 'string' && time.trim()) {
    timestamp = Date.parse(time);
  }
  return Number.isFinite(timestamp) ? timestamp : fallbackMs;
}

export function parseStripeStatus(
  payload: unknown,
  nowMs: number = Date.now(),
  latencyMs = 0,
): OutageDto[] {
  if (!isPlainObject(payload)) {
    return [];
  }

  const data = payload as StripeStatusPayload;
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeLatency = Number.isFinite(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : 0;
  const { status, impactedComponents } = collectComponentImpacts(
    mapStripeStatus(data.largestatus),
    data.statuses,
  );
  const rawMessage = typeof data.message === 'string' ? data.message.trim() : '';
  const jittered = applyDeterministicJitter(
    STRIPE_HQ_COORDS.latitude,
    STRIPE_HQ_COORDS.longitude,
    5,
    'stripe-status',
  );

  return [
    {
      id: 'stripe-status',
      title: 'Stripe',
      description: buildStripeDescription(status, rawMessage, impactedComponents),
      link: STRIPE_STATUS_PAGE_URL,
      thumbnail: getThumbnailUrl('stripe', statusToColor(status)),
      latencyMs: safeLatency,
      latitude: jittered.latitude,
      longitude: jittered.longitude,
      uncertaintyKm: STRIPE_HQ_COORDS.uncertaintyKm,
      platform: 'stripe',
      status,
      service: 'stripe',
      timestamp: parseStripeTimestamp(data.time, safeNow),
    },
  ];
}
