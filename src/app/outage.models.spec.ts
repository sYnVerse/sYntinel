import { describe, expect, it } from 'vitest';
import { toGlobeOutagePoint, type OutageDto } from './outage.models';

describe('outage.models', () => {
  const baseDto: OutageDto = {
    id: 'simulated-github',
    title: 'GitHub',
    description: 'System operational. All health checks passing.',
    link: 'https://www.githubstatus.com',
    thumbnail: 'https://cdn.simpleicons.org/github/10B981',
    latencyMs: 65,
    latitude: 37.7749,
    longitude: -122.4194,
    uncertaintyKm: 80,
    platform: 'simulated',
    status: 'up',
    service: 'github',
    timestamp: 1700000000000,
  };

  describe('toGlobeOutagePoint', () => {
    it('converts a valid OutageDto to a GlobeOutagePoint preserving all fields', () => {
      const point = toGlobeOutagePoint(baseDto);
      expect(point).not.toBeNull();
      expect(point).toEqual({
        ...baseDto,
        markerId: 'simulated-github',
        kind: 'outage',
      });
    });

    it('accepts zero and negative coordinates (equator / prime meridian / southern & western hemispheres)', () => {
      const zeroPoint = toGlobeOutagePoint({ ...baseDto, latitude: 0, longitude: 0 });
      expect(zeroPoint).not.toBeNull();
      expect(zeroPoint?.latitude).toBe(0);
      expect(zeroPoint?.longitude).toBe(0);

      const southernPoint = toGlobeOutagePoint({
        ...baseDto,
        latitude: -33.8688,
        longitude: -70.6693,
      });
      expect(southernPoint).not.toBeNull();
      expect(southernPoint?.latitude).toBe(-33.8688);
      expect(southernPoint?.longitude).toBe(-70.6693);
    });

    it('preserves null and omitted uncertaintyKm values', () => {
      const nullUncertainty = toGlobeOutagePoint({ ...baseDto, uncertaintyKm: null });
      expect(nullUncertainty?.uncertaintyKm).toBeNull();

      const { uncertaintyKm: _, ...withoutUncertainty } = baseDto;
      const omittedUncertainty = toGlobeOutagePoint(withoutUncertainty);
      expect(omittedUncertainty).not.toBeNull();
      expect(omittedUncertainty?.markerId).toBe(baseDto.id);
    });

    it('returns null when id is empty', () => {
      expect(toGlobeOutagePoint({ ...baseDto, id: '' })).toBeNull();
    });

    it('returns null when latitude is NaN or Infinity', () => {
      expect(toGlobeOutagePoint({ ...baseDto, latitude: NaN })).toBeNull();
      expect(toGlobeOutagePoint({ ...baseDto, latitude: Infinity })).toBeNull();
      expect(toGlobeOutagePoint({ ...baseDto, latitude: -Infinity })).toBeNull();
    });

    it('returns null when longitude is NaN or Infinity', () => {
      expect(toGlobeOutagePoint({ ...baseDto, longitude: NaN })).toBeNull();
      expect(toGlobeOutagePoint({ ...baseDto, longitude: Infinity })).toBeNull();
      expect(toGlobeOutagePoint({ ...baseDto, longitude: -Infinity })).toBeNull();
    });
  });
});
