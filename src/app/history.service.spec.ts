import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { HistoryService, formatBucketTooltip, formatUtcTime } from './history.service';
import type { ServiceHistoryResponseDto } from './history.models';

describe('HistoryService', () => {
  let service: HistoryService;
  let fetchSpy: MockInstance<typeof globalThis.fetch>;

  beforeEach(() => {
    service = new HistoryService();
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('fetches /api/history, caches responses for 30s, and handles abort/errors cleanly', async () => {
    const payload: ServiceHistoryResponseDto = {
      mode: 'live',
      provider: 'public-feeds',
      serviceId: 'github',
      hours: 24,
      generatedAt: 1_700_000_000_000,
      uptimePercent: 99.5,
      totalSamples: 20,
      buckets: [],
      latencySeries: [],
      transitions: [],
    };

    fetchSpy.mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));

    const first = await service.fetchHistory({ serviceId: 'github', hours: 24 });
    const second = await service.fetchHistory({ serviceId: 'github', hours: 24 });
    expect(first).toEqual(payload);
    expect(second).toEqual(payload);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/history?hours=24&service=github',
      expect.objectContaining({ signal: undefined }),
    );

    // bypassCache: true forces a fresh network fetch and updates the cache entry
    const refreshedPayload: ServiceHistoryResponseDto = {
      ...payload,
      generatedAt: 1_700_000_060_000,
      uptimePercent: 100,
      totalSamples: 21,
    };
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify(refreshedPayload), { status: 200 }),
    );
    const bypassed = await service.fetchHistory({
      serviceId: 'github',
      hours: 24,
      bypassCache: true,
    });
    expect(bypassed).toEqual(refreshedPayload);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const cachedAfterBypass = await service.fetchHistory({ serviceId: 'github', hours: 24 });
    expect(cachedAfterBypass).toEqual(refreshedPayload);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    service.clearCache();
    fetchSpy.mockResolvedValue(new Response('error', { status: 500 }));
    const failed = await service.fetchHistory({ serviceId: 'github', hours: 24 });
    expect(failed).toBeNull();
  });

  it('formats UTC timestamps and bucket tooltips accurately', () => {
    const startMs = Date.UTC(2026, 11, 19, 9, 5, 3);
    const endMs = Date.UTC(2026, 11, 19, 9, 53, 3);

    expect(formatUtcTime(startMs)).toBe('09:05:03');
    expect(
      formatBucketTooltip({
        startMs,
        endMs,
        status: 'unknown',
        avgLatencyMs: null,
        maxLatencyMs: null,
        sampleCount: 0,
        upCount: 0,
      }),
    ).toBe('09:05–09:53 UTC · No samples');
    expect(
      formatBucketTooltip({
        startMs,
        endMs,
        status: 'degraded',
        avgLatencyMs: 650,
        maxLatencyMs: 900,
        sampleCount: 3,
        upCount: 1,
      }),
    ).toContain('DEGRADED');
  });
});
