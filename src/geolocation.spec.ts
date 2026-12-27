import { describe, expect, it } from 'vitest';
import {
  applyJitter,
  CityCoordinates,
  CountryCoordinates,
  EmojiFlagToCountry,
  geolocateFromText,
} from './geolocation';

describe('geolocation', () => {
  function approxDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371;
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  describe('dataset integrity', () => {
    it('contains valid latitude/longitude bounds for all cities and countries', () => {
      for (const [city, loc] of Object.entries(CityCoordinates)) {
        expect(Number.isFinite(loc.latitude), `city ${city} lat finite`).toBe(true);
        expect(Number.isFinite(loc.longitude), `city ${city} lng finite`).toBe(true);
        expect(loc.latitude, `city ${city} lat >= -90`).toBeGreaterThanOrEqual(-90);
        expect(loc.latitude, `city ${city} lat <= 90`).toBeLessThanOrEqual(90);
        expect(loc.longitude, `city ${city} lng >= -180`).toBeGreaterThanOrEqual(-180);
        expect(loc.longitude, `city ${city} lng <= 180`).toBeLessThanOrEqual(180);
      }

      for (const [country, loc] of Object.entries(CountryCoordinates)) {
        expect(Number.isFinite(loc.latitude), `country ${country} lat finite`).toBe(true);
        expect(Number.isFinite(loc.longitude), `country ${country} lng finite`).toBe(true);
        expect(loc.latitude, `country ${country} lat >= -90`).toBeGreaterThanOrEqual(-90);
        expect(loc.latitude, `country ${country} lat <= 90`).toBeLessThanOrEqual(90);
        expect(loc.longitude, `country ${country} lng >= -180`).toBeGreaterThanOrEqual(-180);
        expect(loc.longitude, `country ${country} lng <= 180`).toBeLessThanOrEqual(180);
      }
    });

    it('has non-empty EmojiFlagToCountry mappings', () => {
      expect(Object.keys(EmojiFlagToCountry).length).toBeGreaterThan(50);
    });
  });

  describe('applyJitter', () => {
    it('returns exact coordinates when rangeKm is 0', () => {
      const result = applyJitter(37.7749, -122.4194, 0);
      expect(result.latitude).toBeCloseTo(37.7749, 6);
      expect(result.longitude).toBeCloseTo(-122.4194, 6);
      expect(result.uncertaintyKm).toBe(0);
    });

    it('applies offset bounded by rangeKm and defaults uncertaintyKm to 2', () => {
      const originLat = 35.6762;
      const originLng = 139.6503;

      const defaultRes = applyJitter(originLat, originLng);
      expect(defaultRes.uncertaintyKm).toBe(2);
      expect(
        approxDistanceKm(originLat, originLng, defaultRes.latitude, defaultRes.longitude),
      ).toBeLessThanOrEqual(2.05);

      for (let i = 0; i < 20; i++) {
        const res = applyJitter(originLat, originLng, 50);
        expect(res.uncertaintyKm).toBe(50);
        expect(
          approxDistanceKm(originLat, originLng, res.latitude, res.longitude),
        ).toBeLessThanOrEqual(51);
      }
    });
  });

  describe('geolocateFromText', () => {
    it('returns null for empty or unmatched text', () => {
      expect(geolocateFromText('')).toBeNull();
      expect(geolocateFromText('Core billing worker timeout')).toBeNull();
      expect(geolocateFromText('Platform latency check')).toBeNull();
    });

    it('respects word boundaries so short aliases like "la" or "hk" do not false-match inside words', () => {
      expect(geolocateFromText('Platform health check')).toBeNull();
      expect(geolocateFromText('Planned maintenance window')).toBeNull();
      expect(geolocateFromText('Checkpoints nominal')).toBeNull();
    });

    it('matches city names case-insensitively including multi-word cities', () => {
      const tokyo = geolocateFromText('API edge node tokyo degraded');
      expect(tokyo).not.toBeNull();
      expect(approxDistanceKm(tokyo!.latitude, tokyo!.longitude, 35.6762, 139.6503)).toBeLessThan(
        5,
      );
      expect(tokyo!.uncertaintyKm).toBe(2.5);

      const sf = geolocateFromText('San Francisco ingress gateway down');
      expect(sf).not.toBeNull();
      expect(approxDistanceKm(sf!.latitude, sf!.longitude, 37.7749, -122.4194)).toBeLessThan(5);
    });

    it('extracts location hints from brackets, pins, prepositions, and separators', () => {
      const bracketed = geolocateFromText('[Tokyo] CDN cache miss');
      expect(bracketed).not.toBeNull();
      expect(
        approxDistanceKm(bracketed!.latitude, bracketed!.longitude, 35.6762, 139.6503),
      ).toBeLessThan(5);

      const fullWidth = geolocateFromText('【Osaka】 Payment API');
      expect(fullWidth).not.toBeNull();
      expect(
        approxDistanceKm(fullWidth!.latitude, fullWidth!.longitude, 34.6937, 135.5023),
      ).toBeLessThan(5);

      const pinned = geolocateFromText('📍 Bangkok primary DB');
      expect(pinned).not.toBeNull();
      expect(approxDistanceKm(pinned!.latitude, pinned!.longitude, 13.7563, 100.5018)).toBeLessThan(
        5,
      );

      const prep = geolocateFromText('Outage detected in Paris');
      expect(prep).not.toBeNull();
      expect(approxDistanceKm(prep!.latitude, prep!.longitude, 48.8566, 2.3522)).toBeLessThan(5);

      const sep = geolocateFromText('Cloud API | Berlin');
      expect(sep).not.toBeNull();
      expect(approxDistanceKm(sep!.latitude, sep!.longitude, 52.52, 13.405)).toBeLessThan(5);
    });

    it('prefers city matches over emoji flags and country names', () => {
      const res = geolocateFromText('🇯🇵 Osaka service outage Japan');
      expect(res).not.toBeNull();
      expect(res!.uncertaintyKm).toBe(2.5);
      expect(approxDistanceKm(res!.latitude, res!.longitude, 34.6937, 135.5023)).toBeLessThan(5);
    });

    it('falls back to emoji flag when no city is present', () => {
      const res = geolocateFromText('🇩🇪 Core backbone alert');
      expect(res).not.toBeNull();
      expect(res!.uncertaintyKm).toBe(CountryCoordinates['germany'].uncertaintyKm);
      expect(
        approxDistanceKm(
          res!.latitude,
          res!.longitude,
          CountryCoordinates['germany'].latitude,
          CountryCoordinates['germany'].longitude,
        ),
      ).toBeLessThanOrEqual(CountryCoordinates['germany'].uncertaintyKm! + 5);
    });

    it('falls back to country name when neither city nor emoji flag is present', () => {
      const res = geolocateFromText('Regional degradation across Australia');
      expect(res).not.toBeNull();
      expect(res!.uncertaintyKm).toBe(CountryCoordinates['australia'].uncertaintyKm);
      expect(
        approxDistanceKm(
          res!.latitude,
          res!.longitude,
          CountryCoordinates['australia'].latitude,
          CountryCoordinates['australia'].longitude,
        ),
      ).toBeLessThanOrEqual(CountryCoordinates['australia'].uncertaintyKm! + 10);
    });
  });
});
