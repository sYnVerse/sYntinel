import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GlobeOutagePoint } from '../outage.models';
import {
  buildBlastRadiusArcs,
  CLOUD_REGIONS_AND_IXPS,
  countActiveNetworkLayers,
  DEFAULT_GLOBE_NETWORK_LAYERS,
  escapeHtml,
  GLOBE_NETWORK_LAYERS_STORAGE_KEY,
  loadGlobeNetworkLayers,
  MAX_BLAST_RADIUS_ARCS,
  saveGlobeNetworkLayers,
  SUBMARINE_CABLES,
} from './network-layers';

function makeOutage(overrides: Partial<GlobeOutagePoint> = {}): GlobeOutagePoint {
  const id = overrides.id ?? 'simulated-github';
  return {
    id,
    markerId: overrides.markerId ?? id,
    kind: 'outage',
    title: 'GitHub',
    description: 'Operational',
    link: 'https://www.githubstatus.com',
    thumbnail: '',
    latencyMs: 65,
    latitude: 37.7749,
    longitude: -122.4194,
    uncertaintyKm: 80,
    platform: 'simulated',
    status: 'up',
    service: 'github',
    timestamp: 1700000000000,
    ...overrides,
  };
}

describe('network-layers', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('defaults all layers to true', () => {
    expect(GLOBE_NETWORK_LAYERS_STORAGE_KEY).toBe('syntinel.globeLayers.v2');
    expect(DEFAULT_GLOBE_NETWORK_LAYERS).toEqual({
      blastRadiusArcs: true,
      cloudRegionsIxps: true,
      submarineCables: true,
    });
    expect(countActiveNetworkLayers(DEFAULT_GLOBE_NETWORK_LAYERS)).toBe(3);
    expect(loadGlobeNetworkLayers()).toEqual(DEFAULT_GLOBE_NETWORK_LAYERS);
  });

  it('ignores legacy v1 storage entries so returning visitors pick up new defaults', () => {
    localStorage.setItem(
      'syntinel.globeLayers.v1',
      JSON.stringify({
        blastRadiusArcs: false,
        cloudRegionsIxps: false,
        submarineCables: false,
      }),
    );
    expect(loadGlobeNetworkLayers()).toEqual(DEFAULT_GLOBE_NETWORK_LAYERS);
  });

  it('persists and loads layer toggles cleanly via localStorage', () => {
    const state = {
      blastRadiusArcs: true,
      cloudRegionsIxps: false,
      submarineCables: true,
    };
    saveGlobeNetworkLayers(state);
    expect(localStorage.getItem(GLOBE_NETWORK_LAYERS_STORAGE_KEY)).toBe(JSON.stringify(state));
    expect(loadGlobeNetworkLayers()).toEqual(state);
    expect(countActiveNetworkLayers(state)).toBe(2);
  });

  it('handles malformed JSON, non-objects, and partial objects safely', () => {
    localStorage.setItem(GLOBE_NETWORK_LAYERS_STORAGE_KEY, '{not valid json');
    expect(loadGlobeNetworkLayers()).toEqual(DEFAULT_GLOBE_NETWORK_LAYERS);

    localStorage.setItem(GLOBE_NETWORK_LAYERS_STORAGE_KEY, JSON.stringify(['a', 'b']));
    expect(loadGlobeNetworkLayers()).toEqual(DEFAULT_GLOBE_NETWORK_LAYERS);

    localStorage.setItem(GLOBE_NETWORK_LAYERS_STORAGE_KEY, JSON.stringify(null));
    expect(loadGlobeNetworkLayers()).toEqual(DEFAULT_GLOBE_NETWORK_LAYERS);

    localStorage.setItem(
      GLOBE_NETWORK_LAYERS_STORAGE_KEY,
      JSON.stringify({ submarineCables: false, blastRadiusArcs: 'yes', extra: 123 }),
    );
    expect(loadGlobeNetworkLayers()).toEqual({
      blastRadiusArcs: true,
      cloudRegionsIxps: true,
      submarineCables: false,
    });
  });

  it('resists localStorage read/write errors (e.g. private browsing / quota)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    expect(loadGlobeNetworkLayers()).toEqual(DEFAULT_GLOBE_NETWORK_LAYERS);
    expect(() =>
      saveGlobeNetworkLayers({
        blastRadiusArcs: true,
        cloudRegionsIxps: true,
        submarineCables: true,
      }),
    ).not.toThrow();
  });

  it('has valid, unique cloud region and IXP dataset entries', () => {
    expect(CLOUD_REGIONS_AND_IXPS.length).toBeGreaterThanOrEqual(25);
    const ids = new Set<string>();
    const categories = new Set<string>();

    for (const node of CLOUD_REGIONS_AND_IXPS) {
      expect(node.id).toBeTruthy();
      expect(ids.has(node.id)).toBe(false);
      ids.add(node.id);
      categories.add(node.category);

      expect(Number.isFinite(node.lat)).toBe(true);
      expect(Number.isFinite(node.lng)).toBe(true);
      expect(node.lat).toBeGreaterThanOrEqual(-90);
      expect(node.lat).toBeLessThanOrEqual(90);
      expect(node.lng).toBeGreaterThanOrEqual(-180);
      expect(node.lng).toBeLessThanOrEqual(180);
    }

    expect(categories).toEqual(new Set(['aws', 'gcp', 'azure', 'ixp']));
  });

  it('has valid, unique submarine cable dataset entries with >= 2 waypoints each', () => {
    expect(SUBMARINE_CABLES.length).toBeGreaterThanOrEqual(14);
    const ids = new Set<string>();
    let totalVertices = 0;

    for (const cable of SUBMARINE_CABLES) {
      expect(cable.id).toBeTruthy();
      expect(ids.has(cable.id)).toBe(false);
      ids.add(cable.id);
      expect(cable.name).toBeTruthy();
      expect(cable.route).toBeTruthy();
      expect(cable.pnts.length).toBeGreaterThanOrEqual(2);
      totalVertices += cable.pnts.length;

      for (const [lat, lng] of cable.pnts) {
        expect(Number.isFinite(lat)).toBe(true);
        expect(Number.isFinite(lng)).toBe(true);
        expect(lat).toBeGreaterThanOrEqual(-90);
        expect(lat).toBeLessThanOrEqual(90);
        expect(lng).toBeGreaterThanOrEqual(-180);
        expect(lng).toBeLessThanOrEqual(180);
      }
    }

    expect(totalVertices).toBeLessThanOrEqual(250);
  });

  it('returns no arcs when all outages are operational', () => {
    const outages = [
      makeOutage({ id: 'aws', service: 'aws', title: 'AWS us-east-1', status: 'up' }),
      makeOutage({
        id: 'slack',
        service: 'slack',
        title: 'Slack',
        status: 'up',
        latitude: 51.5,
        longitude: -0.12,
      }),
    ];
    expect(buildBlastRadiusArcs(outages)).toEqual([]);
  });

  it('generates directed arcs for aws-collapse and global-dns scenarios without self-loops', () => {
    const outages = [
      makeOutage({
        id: 'aws',
        service: 'aws',
        title: 'AWS us-east-1',
        status: 'down',
        latitude: 38.03,
        longitude: -78.5,
      }),
      makeOutage({
        id: 'aws-dup',
        service: 'aws',
        title: 'AWS same-spot',
        status: 'down',
        latitude: 38.03,
        longitude: -78.5,
      }),
      makeOutage({
        id: 'vercel',
        service: 'vercel',
        title: 'Vercel Edge',
        status: 'degraded',
        latitude: 52.52,
        longitude: 13.4,
      }),
      makeOutage({
        id: 'slack',
        service: 'slack',
        title: 'Slack',
        status: 'degraded',
        latitude: 51.5,
        longitude: -0.12,
      }),
      makeOutage({
        id: 'github',
        service: 'github',
        title: 'GitHub',
        status: 'up',
        latitude: 37.77,
        longitude: -122.41,
      }),
    ];

    const arcs = buildBlastRadiusArcs(outages);
    expect(arcs.length).toBeGreaterThanOrEqual(2);

    const targets = arcs.map((a) => a.targetLabel);
    expect(targets).toContain('Vercel Edge');
    expect(targets).toContain('Slack');
    expect(targets).not.toContain('GitHub');

    for (const arc of arcs) {
      expect(arc.severity).toBe('down');
      expect(arc.sourceLabel).not.toBe(arc.targetLabel);
      const zeroDist =
        Math.abs(arc.startLat - arc.endLat) < 1e-4 && Math.abs(arc.startLng - arc.endLng) < 1e-4;
      expect(zeroDist).toBe(false);
    }
  });

  it('generates degraded arcs when a core provider is degraded and caps total arcs', () => {
    const manyOutages: GlobeOutagePoint[] = [
      makeOutage({
        id: 'cf',
        service: 'cloudflare',
        title: 'Cloudflare',
        status: 'degraded',
        latitude: 30.26,
        longitude: -97.74,
      }),
      makeOutage({
        id: 'aws',
        service: 'aws',
        title: 'AWS us-east-1',
        status: 'degraded',
        latitude: 38.03,
        longitude: -78.5,
      }),
    ];

    for (let i = 0; i < 20; i += 1) {
      manyOutages.push(
        makeOutage({
          id: `svc-${i}`,
          service: `service-${i}`,
          title: `Service ${i}`,
          status: 'down',
          latitude: 10 + i * 2,
          longitude: -50 + i * 4,
        }),
      );
    }

    const arcs = buildBlastRadiusArcs(manyOutages);
    expect(arcs.length).toBe(MAX_BLAST_RADIUS_ARCS);
    expect(arcs.every((a) => a.severity === 'degraded')).toBe(true);
  });

  it('does not treat regional IODA alerts as global DNS core providers', () => {
    const outages = [
      makeOutage({
        id: 'ioda-regional-1',
        service: 'ioda-bgp',
        title: 'Example ISP (DE)',
        platform: 'ioda',
        status: 'down',
        latitude: 51.16,
        longitude: 10.45,
      }),
      makeOutage({
        id: 'slack',
        service: 'slack',
        title: 'Slack',
        status: 'degraded',
        latitude: 51.5,
        longitude: -0.12,
      }),
    ];

    expect(buildBlastRadiusArcs(outages)).toEqual([]);
  });

  it('does not emit duplicate opposite-direction arcs between two down core providers', () => {
    const outages = [
      makeOutage({
        id: 'aws',
        service: 'aws',
        title: 'AWS us-east-1',
        status: 'down',
        latitude: 38.03,
        longitude: -78.5,
      }),
      makeOutage({
        id: 'cloudflare',
        service: 'cloudflare',
        title: 'Cloudflare',
        status: 'down',
        latitude: 30.26,
        longitude: -97.74,
      }),
    ];

    const arcs = buildBlastRadiusArcs(outages);
    expect(arcs).toHaveLength(1);
    const pairKeys = new Set(arcs.map((a) => `${a.sourceLabel}->${a.targetLabel}`));
    const reversePair = `${arcs[0]!.targetLabel}->${arcs[0]!.sourceLabel}`;
    expect(pairKeys.has(reversePair)).toBe(false);
  });

  it('escapes HTML special characters for globe tooltips', () => {
    expect(escapeHtml('<script>"test" & \'x\'</script>')).toBe(
      '&lt;script&gt;&quot;test&quot; &amp; &#39;x&#39;&lt;/script&gt;',
    );
  });
});
