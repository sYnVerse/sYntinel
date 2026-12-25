import type { ServiceStatus, UptimeBucketStatus } from '../history.models';

export type FocusTimeframeHours = 1 | 6 | 24 | 168;
export type FocusScope = 'service' | 'fleet';
export type FocusLogSeverityFilter = 'all' | 'down' | 'degraded';

export const FOCUS_STATUS_SORT_ORDER: Record<ServiceStatus, number> = {
  down: 0,
  degraded: 1,
  up: 2,
};

export interface FocusLatencyBar {
  heightPercent: number;
  status: ServiceStatus;
  title: string;
}

export interface FocusLatencyAxisLabels {
  minLabel: string;
  maxLabel: string;
  startLabel: string;
  endLabel: string;
}

export interface FocusUptimeBucketView {
  status: UptimeBucketStatus;
  title: string;
}

export interface FocusFleetCounts {
  up: number;
  degraded: number;
  down: number;
  total: number;
  upPercent: number;
  degradedPercent: number;
  downPercent: number;
}

export interface FocusIncidentContext {
  status: ServiceStatus;
  isActive: boolean;
  label: string;
  description: string;
  link: string | null;
}

export interface FocusHeartbeatEntry {
  time: string;
  latencyMs: number;
  status: ServiceStatus;
}

export interface FocusSimulatedLogEntry {
  time: string;
  message: string;
  color: string;
}

export function toSafeHttpsUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
