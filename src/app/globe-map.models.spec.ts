import { describe, expect, it } from 'vitest';
import { isGlobeOutageMapPoint, mapPointMarkerId } from './globe-map.models';
import type { GlobeOutagePoint } from './outage.models';

describe('globe-map.models', () => {
  const samplePoint: GlobeOutagePoint = {
    id: 'pingdom-42',
    markerId: 'pingdom-42',
    kind: 'outage',
    title: 'API Gateway',
    description: 'Down',
    link: 'https://my.pingdom.com/',
    thumbnail: 'https://cdn.simpleicons.org/statusgator/EF4444',
    latencyMs: 5000,
    latitude: 51.5074,
    longitude: -0.1278,
    platform: 'pingdom',
    status: 'down',
    service: 'statusgator',
    timestamp: 1700000000000,
  };

  it('identifies outage map points via isGlobeOutageMapPoint', () => {
    expect(isGlobeOutageMapPoint(samplePoint)).toBe(true);
    const other = { ...samplePoint, kind: 'other' } as unknown as GlobeOutagePoint;
    expect(isGlobeOutageMapPoint(other)).toBe(false);
  });

  it('returns the markerId from mapPointMarkerId', () => {
    expect(mapPointMarkerId(samplePoint)).toBe('pingdom-42');
  });
});
