import { describe, expect, it } from 'vitest';
import {
  GOOGLE_WORKSPACE_DASHBOARD_URL,
  parseGoogleWorkspaceIncidents,
} from './google-workspace';

describe('parseGoogleWorkspaceIncidents', () => {
  const fixedNow = Date.parse('2026-12-20T12:00:00Z');

  it('emits a single healthy anchor item when no active incidents exist', () => {
    const resolvedOnly = [
      {
        id: 'ws-resolved-1',
        service_name: 'Gmail',
        status_impact: 'SERVICE_OUTAGE',
        end: '2026-12-19T12:00:00Z',
        external_desc: 'Resolved outage.',
      },
    ];

    for (const payload of [[], resolvedOnly]) {
      const out = parseGoogleWorkspaceIncidents(payload, fixedNow, 82);
      expect(out.length).toBe(1);
      expect(out[0]).toMatchObject({
        id: 'google-workspace-status',
        title: 'Google Workspace',
        status: 'up',
        platform: 'google-workspace',
        service: 'google',
        link: GOOGLE_WORKSPACE_DASHBOARD_URL,
        latencyMs: 82,
        timestamp: fixedNow,
        latitude: 37.4220,
        longitude: -122.0841,
      });
      expect(out[0].thumbnail).toContain('cdn.simpleicons.org/google/10B981');
    }
  });

  it('maps active SERVICE_OUTAGE, high severity, SERVICE_DISRUPTION, and SERVICE_INFORMATION incidents', () => {
    const incidents = [
      {
        id: 'ws-1',
        service_name: 'Gmail',
        status_impact: 'SERVICE_OUTAGE',
        severity: 'high',
        uri: 'incidents/ws-1',
        modified: '2026-12-20T11:30:00Z',
        most_recent_update: { text: 'Users in London cannot send messages.' },
      },
      {
        id: 'ws-2',
        service_name: 'Google Drive',
        status_impact: 'SERVICE_DISRUPTION',
        severity: 'medium',
        external_desc: 'Elevated latency when uploading files.',
        end: '   ',
      },
      {
        id: 'ws-3',
        service_name: 'Google Meet',
        status_impact: 'SERVICE_INFORMATION',
        external_desc: 'Minor audio quality advisory.',
      },
      {
        id: 'ws-4',
        service_name: 'Google Calendar',
        severity: 'high',
        uri: 'https://www.google.com/appsstatus/dashboard/incidents/ws-4',
      },
    ];

    const out = parseGoogleWorkspaceIncidents(incidents, fixedNow, 120);
    expect(out.length).toBe(4);

    const gmail = out.find((item) => item.id === 'google-workspace-ws-1')!;
    expect(gmail.status).toBe('down');
    expect(gmail.title).toBe('Google Workspace - Gmail');
    expect(gmail.link).toBe('https://www.google.com/appsstatus/dashboard/incidents/ws-1');
    expect(gmail.description).toBe('Users in London cannot send messages.');
    expect(gmail.timestamp).toBe(Date.parse('2026-12-20T11:30:00Z'));
    // Geolocated to London
    expect(Math.abs(gmail.latitude - 51.5074)).toBeLessThan(0.5);
    expect(Math.abs(gmail.longitude - -0.1278)).toBeLessThan(0.5);

    const drive = out.find((item) => item.id === 'google-workspace-ws-2')!;
    expect(drive.status).toBe('degraded');
    expect(drive.description).toBe('Elevated latency when uploading files.');
    expect(drive.timestamp).toBe(fixedNow);
    // Falls back deterministically near Mountain View global coords
    expect(Math.abs(drive.latitude - 37.4220)).toBeLessThan(0.5);
    expect(Math.abs(drive.longitude - -122.0841)).toBeLessThan(0.5);

    const meet = out.find((item) => item.id === 'google-workspace-ws-3')!;
    expect(meet.status).toBe('degraded');

    const calendar = out.find((item) => item.id === 'google-workspace-ws-4')!;
    expect(calendar.status).toBe('down');
    expect(calendar.link).toBe('https://www.google.com/appsstatus/dashboard/incidents/ws-4');
  });

  it('produces deterministic jittered coordinates across repeated parses', () => {
    const incidents = [
      {
        id: 'ws-det',
        service_name: 'Google Docs',
        status_impact: 'SERVICE_DISRUPTION',
        external_desc: 'Editing issues in Tokyo.',
      },
    ];

    const first = parseGoogleWorkspaceIncidents(incidents, fixedNow);
    const second = parseGoogleWorkspaceIncidents(incidents, fixedNow);
    expect(first[0].latitude).toBe(second[0].latitude);
    expect(first[0].longitude).toBe(second[0].longitude);
  });

  it('returns an empty array for malformed non-array payloads', () => {
    expect(parseGoogleWorkspaceIncidents(null, fixedNow)).toEqual([]);
    expect(parseGoogleWorkspaceIncidents(undefined, fixedNow)).toEqual([]);
    expect(parseGoogleWorkspaceIncidents({}, fixedNow)).toEqual([]);
    expect(parseGoogleWorkspaceIncidents('bad', fixedNow)).toEqual([]);
  });
});
