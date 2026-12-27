import { Injectable } from '@angular/core';
import type { HistoryBucketDto, ServiceHistoryResponseDto } from './history.models';

interface CacheEntry {
  data: ServiceHistoryResponseDto;
  cachedAt: number;
}

export const HISTORY_CACHE_TTL_MS = 30_000;

export function formatUtcTime(epochMs: number): string {
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) {
    return '--:--:--';
  }
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatUtcShortTime(epochMs: number): string {
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) {
    return '--:--';
  }
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatBucketTooltip(bucket: HistoryBucketDto): string {
  const windowLabel = `${formatUtcShortTime(bucket.startMs)}–${formatUtcShortTime(bucket.endMs)} UTC`;
  if (bucket.sampleCount === 0 || bucket.status === 'unknown') {
    return `${windowLabel} · No samples`;
  }
  const statusLabel = bucket.status.toUpperCase();
  const avgLabel =
    bucket.avgLatencyMs !== null ? ` · avg ${bucket.avgLatencyMs.toLocaleString()} ms` : '';
  const sampleLabel = bucket.sampleCount === 1 ? '1 sample' : `${bucket.sampleCount} samples`;
  return `${windowLabel} · ${statusLabel}${avgLabel} · ${sampleLabel}`;
}

@Injectable({
  providedIn: 'root',
})
export class HistoryService {
  private readonly cache = new Map<string, CacheEntry>();

  clearCache(): void {
    this.cache.clear();
  }

  async fetchHistory(
    options: {
      serviceId?: string | null;
      hours?: number;
      signal?: AbortSignal;
      bypassCache?: boolean;
    } = {},
  ): Promise<ServiceHistoryResponseDto | null> {
    const normalizedServiceId = options.serviceId?.trim() || null;
    const hours =
      typeof options.hours === 'number' && Number.isFinite(options.hours)
        ? Math.min(168, Math.max(1, Math.trunc(options.hours)))
        : 24;
    const cacheKey = `${normalizedServiceId ?? '__fleet__'}::${hours}`;

    if (!options.bypassCache) {
      const cached = this.cache.get(cacheKey);
      if (cached && Date.now() - cached.cachedAt < HISTORY_CACHE_TTL_MS) {
        return cached.data;
      }
    }

    const params = new URLSearchParams({ hours: String(hours) });
    if (normalizedServiceId) {
      params.set('service', normalizedServiceId);
    }

    try {
      const response = await fetch(`/api/history?${params.toString()}`, {
        signal: options.signal,
      });
      if (!response.ok) {
        return null;
      }
      const data = (await response.json()) as ServiceHistoryResponseDto;
      if (!data || (data.mode !== 'live' && data.mode !== 'simulated')) {
        return null;
      }
      this.cache.set(cacheKey, {
        data,
        cachedAt: Date.now(),
      });
      return data;
    } catch {
      return null;
    }
  }
}
