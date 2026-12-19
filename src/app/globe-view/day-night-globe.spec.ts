import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createDayNightGlobeMaterial, sunSubSolarPoint } from './day-night-globe';

describe('day-night-globe', () => {
  describe('sunSubSolarPoint', () => {
    it('returns finite [lng, lat] coordinates with latitude bounded by Earth axial tilt', () => {
      const timestamps = [
        Date.UTC(2026, 0, 1, 0, 0, 0),
        Date.UTC(2026, 2, 20, 12, 0, 0),
        Date.UTC(2026, 5, 21, 12, 0, 0),
        Date.UTC(2026, 8, 22, 18, 0, 0),
        Date.UTC(2026, 11, 21, 6, 0, 0),
      ];
      for (const ts of timestamps) {
        const [lng, lat] = sunSubSolarPoint(ts);
        expect(Number.isFinite(lng)).toBe(true);
        expect(Number.isFinite(lat)).toBe(true);
        expect(lat).toBeGreaterThanOrEqual(-24);
        expect(lat).toBeLessThanOrEqual(24);
      }
    });

    it('places sub-solar latitude near +23.4° in June solstice, -23.4° in December solstice, and ~0° at equinox', () => {
      const [, juneLat] = sunSubSolarPoint(Date.UTC(2026, 5, 21, 12, 0, 0));
      const [, decLat] = sunSubSolarPoint(Date.UTC(2026, 11, 21, 12, 0, 0));
      const [, equinoxLat] = sunSubSolarPoint(Date.UTC(2026, 2, 20, 15, 0, 0));

      expect(juneLat).toBeGreaterThan(22);
      expect(decLat).toBeLessThan(-22);
      expect(Math.abs(equinoxLat)).toBeLessThan(1.5);
    });

    it('places sub-solar longitude near 0° at UTC noon', () => {
      const [lng] = sunSubSolarPoint(Date.UTC(2026, 3, 15, 12, 0, 0));
      const normalized = (((lng % 360) + 540) % 360) - 180;
      expect(Math.abs(normalized)).toBeLessThan(5);
    });

    it('places sub-solar longitude near ±180° at UTC midnight', () => {
      const [lng] = sunSubSolarPoint(Date.UTC(2026, 3, 15, 0, 0, 0));
      const normalized = (((lng % 360) + 540) % 360) - 180;
      expect(Math.abs(Math.abs(normalized) - 180)).toBeLessThan(5);
    });
  });

  describe('createDayNightGlobeMaterial', () => {
    it('configures SRGB color space, GLSL3, polygonOffset, and default uniforms', () => {
      const dayTex = new THREE.Texture();
      const nightTex = new THREE.Texture();

      const mat = createDayNightGlobeMaterial(dayTex, nightTex);

      expect(mat).toBeInstanceOf(THREE.ShaderMaterial);
      expect(mat.glslVersion).toBe(THREE.GLSL3);
      expect(dayTex.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(nightTex.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(mat.uniforms['dayTexture'].value).toBe(dayTex);
      expect(mat.uniforms['nightTexture'].value).toBe(nightTex);
      expect(mat.uniforms['globeDayTextureCap'].value).toBe(0.62);
      expect(mat.uniforms['luminanceGain'].value).toBe(1.0);
      expect(mat.uniforms['sunPosition'].value).toBeInstanceOf(THREE.Vector2);
      expect(mat.uniforms['globeRotation'].value).toBeInstanceOf(THREE.Vector2);
      expect(mat.polygonOffset).toBe(true);
      expect(mat.polygonOffsetFactor).toBe(5);
      expect(mat.polygonOffsetUnits).toBe(5);

      mat.dispose();
      dayTex.dispose();
      nightTex.dispose();
    });

    it('accepts a custom globeDayTextureCap value', () => {
      const dayTex = new THREE.Texture();
      const nightTex = new THREE.Texture();

      const mat = createDayNightGlobeMaterial(dayTex, nightTex, 0.28);
      expect(mat.uniforms['globeDayTextureCap'].value).toBe(0.28);

      mat.dispose();
      dayTex.dispose();
      nightTex.dispose();
    });
  });
});
