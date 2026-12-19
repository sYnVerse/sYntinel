import { describe, expect, it } from 'vitest';
import { ISO2_CENTROIDS, parseIodaAlerts } from './ioda';

describe('parseIodaAlerts', () => {
  it('deduplicates by entity.code keeping highest severity and skips normal alerts', () => {
    const payload = {
      data: [
        {
          datasource: 'bgp',
          entity: { code: 'IR', name: 'Iran', type: 'country' },
          time: 1734609600,
          level: 'warning',
          value: 400,
          historyValue: 800,
        },
        {
          datasource: 'ping-slash24',
          entity: { code: 'IR', name: 'Iran', type: 'country' },
          time: 1734609500,
          level: 'critical',
          value: 10,
          historyValue: 500,
        },
        {
          datasource: 'bgp',
          entity: { code: 'US', name: 'United States', type: 'country' },
          time: 1734609600,
          level: 'normal',
        },
        {
          datasource: 'gtr',
          entity: { code: 'DE', name: 'Deutschland', type: 'country' },
          time: 1734609700,
          level: 'warning',
        },
      ],
    };

    const out = parseIodaAlerts(payload, 210);
    expect(out.length).toBe(2);

    const ir = out.find((o) => o.id === 'ioda-ir')!;
    expect(ir.status).toBe('down');
    expect(ir.platform).toBe('ioda');
    expect(ir.service).toBe('ioda');
    expect(ir.latencyMs).toBe(210);
    expect(ir.timestamp).toBe(1734609500 * 1000);
    expect(ir.link).toBe('https://ioda.inetintel.cc.gatech.edu/');
    expect(ir.description).toContain('Active Probing');
    expect(ir.description).toContain('Iran');
    expect(ir.thumbnail.startsWith('data:image/svg+xml,')).toBe(true);
    expect(Math.abs(ir.latitude - ISO2_CENTROIDS['IR'].latitude)).toBeLessThan(2);

    const de = out.find((o) => o.id === 'ioda-de')!;
    expect(de.status).toBe('degraded');
    expect(de.description).toContain('Darknet (GTR)');
    expect(Math.abs(de.latitude - ISO2_CENTROIDS['DE'].latitude)).toBeLessThan(2);
  });

  it('prefers geolocateFromText when entity name contains a known city or country', () => {
    const payload = {
      data: [
        {
          datasource: 'bgp',
          entity: { code: 'AS12345', name: 'Example Telecom Tokyo', type: 'asn' },
          time: 1734609600,
          level: 'critical',
        },
      ],
    };

    const out = parseIodaAlerts(payload);
    expect(out.length).toBe(1);
    expect(out[0].id).toBe('ioda-as12345');
    expect(Math.abs(out[0].latitude - 35.6762)).toBeLessThan(1);
    expect(Math.abs(out[0].longitude - 139.6503)).toBeLessThan(1);
  });

  it('skips entries that cannot be geolocated cleanly', () => {
    const payload = {
      data: [
        {
          datasource: 'bgp',
          entity: { code: '999999', name: 'Unknown Autonomous System', type: 'asn' },
          time: 1734609600,
          level: 'critical',
        },
        {
          datasource: 'bgp',
          entity: { code: 'ZZ', name: 'Nowhere', type: 'country' },
          time: 1734609600,
          level: 'warning',
        },
      ],
    };

    expect(parseIodaAlerts(payload)).toEqual([]);
  });

  it('handles malformed or empty payloads gracefully', () => {
    expect(parseIodaAlerts(null)).toEqual([]);
    expect(parseIodaAlerts(undefined)).toEqual([]);
    expect(parseIodaAlerts({})).toEqual([]);
    expect(parseIodaAlerts({ data: 'not-an-array' })).toEqual([]);
    expect(parseIodaAlerts({ data: [] })).toEqual([]);
    expect(parseIodaAlerts({ data: [null, {}] })).toEqual([]);
  });
});
