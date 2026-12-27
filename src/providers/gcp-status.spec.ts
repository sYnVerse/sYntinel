import { describe, expect, it } from 'vitest';
import { GCP_REGION_COORDS, parseGcpIncidents } from './gcp-status';

describe('parseGcpIncidents', () => {
  const fixedNow = Date.parse('2026-12-19T12:00:00Z');

  it('emits 3 operational anchor points when no active incidents exist', () => {
    const resolvedOnly = [
      {
        id: 'resolved-1',
        service_name: 'Compute Engine',
        status_impact: 'SERVICE_OUTAGE',
        end: '2026-12-18T12:00:00Z',
        affected_locations: [{ id: 'us-central1' }],
      },
    ];

    const emptyOut = parseGcpIncidents([], fixedNow, 95);
    const resolvedOut = parseGcpIncidents(resolvedOnly, fixedNow, 95);

    for (const list of [emptyOut, resolvedOut]) {
      expect(list.length).toBe(3);
      expect(list.map((o) => o.id)).toEqual([
        'gcp-anchor-us-east1',
        'gcp-anchor-europe-west4',
        'gcp-anchor-asia-northeast1',
      ]);
      for (const item of list) {
        expect(item.status).toBe('up');
        expect(item.platform).toBe('gcp');
        expect(item.service).toBe('googlecloud');
        expect(item.latencyMs).toBe(95);
        expect(item.timestamp).toBe(fixedNow);
      }
    }
  });

  it('emits one OutageDto per affected known region and maps severity/status_impact', () => {
    const incidents = [
      {
        id: 'inc-1',
        service_name: 'BigQuery',
        status_impact: 'SERVICE_OUTAGE',
        severity: 'high',
        uri: '/incidents/inc-1',
        modified: '2026-12-19T11:45:00Z',
        most_recent_update: { text: 'Query execution errors in multiple regions.' },
        currently_affected_locations: [
          { id: 'us-east4' },
          { id: 'europe-west2' },
          { id: 'us-east4' }, // duplicate should collapse
        ],
      },
      {
        id: 'inc-2',
        service_name: 'Cloud Storage',
        status_impact: 'SERVICE_DISRUPTION',
        severity: 'medium',
        external_desc: 'Elevated latency observed.',
        affected_locations: [{ id: 'asia-southeast1' }],
      },
      {
        id: 'inc-3',
        service_name: 'Cloud Logging',
        status_impact: 'SERVICE_INFORMATION',
        external_desc: 'Informational advisory.',
        affected_locations: [{ id: 'unknown-region-99' }],
      },
    ];

    const out = parseGcpIncidents(incidents, fixedNow, 150);
    expect(out.length).toBe(4);

    const usEast4 = out.find((o) => o.id === 'gcp-inc-1-us-east4')!;
    expect(usEast4.status).toBe('down');
    expect(usEast4.link).toBe('https://status.cloud.google.com/incidents/inc-1');
    expect(usEast4.description).toBe('Query execution errors in multiple regions.');
    expect(Math.abs(usEast4.latitude - GCP_REGION_COORDS['us-east4'].latitude)).toBeLessThan(0.5);

    const euWest2 = out.find((o) => o.id === 'gcp-inc-1-europe-west2')!;
    expect(euWest2.status).toBe('down');
    expect(Math.abs(euWest2.latitude - GCP_REGION_COORDS['europe-west2'].latitude)).toBeLessThan(
      0.5,
    );

    const asiaSe1 = out.find((o) => o.id === 'gcp-inc-2-asia-southeast1')!;
    expect(asiaSe1.status).toBe('degraded');
    expect(asiaSe1.description).toBe('Elevated latency observed.');

    const global = out.find((o) => o.id === 'gcp-inc-3-global')!;
    expect(global.status).toBe('degraded');
    expect(global.title).toContain('Global');
    expect(global.timestamp).toBe(fixedNow);
  });

  it('treats whitespace-only end as active and geolocates unknown regions via title text', () => {
    const incidents = [
      {
        id: 'inc-extra',
        service_name: 'Cloud Run',
        status_impact: 'SERVICE_DISRUPTION',
        end: '   ',
        affected_locations: [{ id: 'europe-southwest1', title: 'Madrid' }],
      },
    ];

    const first = parseGcpIncidents(incidents, fixedNow);
    const second = parseGcpIncidents(incidents, fixedNow);
    expect(first.length).toBe(1);
    expect(first[0].id).toBe('gcp-inc-extra-europe-southwest1');
    expect(Math.abs(first[0].latitude - 40.4168)).toBeLessThan(0.5);
    expect(Math.abs(first[0].longitude - -3.7038)).toBeLessThan(0.5);
    expect(first[0].latitude).toBe(second[0].latitude);
    expect(first[0].longitude).toBe(second[0].longitude);
  });

  it('returns an empty array for malformed non-array payloads', () => {
    expect(parseGcpIncidents(null, fixedNow)).toEqual([]);
    expect(parseGcpIncidents(undefined, fixedNow)).toEqual([]);
    expect(parseGcpIncidents({}, fixedNow)).toEqual([]);
    expect(parseGcpIncidents('bad', fixedNow)).toEqual([]);
  });
});
