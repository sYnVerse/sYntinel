export type ServiceStatus = 'up' | 'degraded' | 'down';

export type HistoryMode = 'live' | 'simulated';

export type UptimeBucketStatus = ServiceStatus | 'unknown';

export interface HistoryBucketDto {
  startMs: number;
  endMs: number;
  status: UptimeBucketStatus;
  avgLatencyMs: number | null;
  maxLatencyMs: number | null;
  sampleCount: number;
  upCount: number;
}

export interface LatencyPointDto {
  timestamp: number;
  latencyMs: number;
  status: ServiceStatus;
}

export interface StatusTransitionDto {
  id?: number;
  serviceId: string;
  serviceName: string;
  provider: string;
  previousStatus: ServiceStatus | null;
  nextStatus: ServiceStatus;
  latencyMs: number;
  summary: string;
  transitionedAt: number;
}

export type ProbeRegion = 'NA' | 'EU' | 'APAC';

export interface RegionalProbeMetricDto {
  serviceId: string;
  region: ProbeRegion;
  target: string;
  protocol: 'ping' | 'http';
  rttMs: number | null;
  packetLoss: number | null;
  status: 'ok' | 'degraded' | 'failed';
  measuredAt: number;
}

export interface ServiceHistoryResponseDto {
  mode: HistoryMode;
  provider: string;
  serviceId: string | null;
  hours: number;
  generatedAt: number;
  uptimePercent: number | null;
  totalSamples: number;
  buckets: HistoryBucketDto[];
  latencySeries: LatencyPointDto[];
  transitions: StatusTransitionDto[];
  regionalLatency?: RegionalProbeMetricDto[];
}
