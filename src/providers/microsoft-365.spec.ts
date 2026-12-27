import { describe, expect, it } from 'vitest';
import {
  MICROSOFT_365_STATUS_PAGE_URL,
  parseMicrosoft365Status,
  type Microsoft365ServiceEntry,
} from './microsoft-365';

const SERVICE_NAMES = [
  'Microsoft 365 (Consumer)',
  'Outlook.com',
  'OneDrive',
  'Microsoft Teams Free',
  'Microsoft Copilot',
  'Office for the web (Consumer)',
  'Microsoft Lists',
  'Microsoft To-Do',
  'Microsoft Whiteboard',
  'Phone Link',
];

function makeAllOperationalEntries(timestamp = '2026-12-20T11:50:00Z'): Microsoft365ServiceEntry[] {
  return SERVICE_NAMES.map((name) => ({
    ServiceDisplayName: name,
    Status: 'Operational',
    Title: 'Everything is up and running',
    Message: '',
    LastUpdatedTime: timestamp,
  }));
}

describe('parseMicrosoft365Status', () => {
  const fixedNow = Date.parse('2026-12-20T12:00:00Z');

  it('collapses 10 operational services into a single up summary item', () => {
    const out = parseMicrosoft365Status(makeAllOperationalEntries(), fixedNow, 75);
    expect(out.length).toBe(1);
    expect(out[0]).toMatchObject({
      id: 'microsoft-365-status',
      title: 'Microsoft 365',
      status: 'up',
      platform: 'microsoft-365',
      service: 'microsoft365',
      link: MICROSOFT_365_STATUS_PAGE_URL,
      latencyMs: 75,
      timestamp: Date.parse('2026-12-20T11:50:00Z'),
    });
    expect(out[0].description).toBe(
      'All monitored Microsoft 365 services (10/10) are operational.',
    );
    expect(out[0].thumbnail).toContain('thesvg@main/public/icons/microsoft-office/default.svg');
    expect(Math.abs(out[0].latitude - 47.674)).toBeLessThan(0.5);
    expect(Math.abs(out[0].longitude - -122.1215)).toBeLessThan(0.5);
  });

  it('rolls up degraded services into a single degraded item listing impacted names', () => {
    const entries = makeAllOperationalEntries('2026-12-20T11:00:00Z');
    entries[1] = {
      ServiceDisplayName: 'Outlook.com',
      Status: 'Service degradation',
      Title: 'Intermittent delays sending mail',
      Message: 'Some users may experience delays sending or receiving email.',
      LastUpdatedTime: '2026-12-20T11:55:00Z',
    };
    entries[2] = {
      ServiceDisplayName: 'OneDrive',
      Status: 'Advisory',
      Title: 'Sync delays on mobile',
      Message: 'Mobile sync may be slow.',
      LastUpdatedTime: '2026-12-20T11:45:00Z',
    };

    const out = parseMicrosoft365Status(entries, fixedNow, 130);
    expect(out.length).toBe(1);
    expect(out[0].status).toBe('degraded');
    expect(out[0].description).toContain('Impacted (2/10): Outlook.com, OneDrive.');
    expect(out[0].description).toContain('Intermittent delays sending mail');
    expect(out[0].timestamp).toBe(Date.parse('2026-12-20T11:55:00Z'));
  });

  it('rolls up to down when any service reports an outage or unavailability', () => {
    const entries = makeAllOperationalEntries('2026-12-20T11:00:00Z');
    entries[3] = {
      ServiceDisplayName: 'Microsoft Teams Free',
      Status: 'Advisory',
      Title: 'Slow chat delivery',
      Message: 'Messages are slightly delayed.',
      LastUpdatedTime: '2026-12-20T11:20:00Z',
    };
    entries[4] = {
      ServiceDisplayName: 'Microsoft Copilot',
      Status: 'Service interruption',
      Title: 'Copilot outage',
      Message: 'Service is currently unavailable for consumer accounts.',
      LastUpdatedTime: '2026-12-20T11:58:00Z',
    };

    const out = parseMicrosoft365Status(entries, fixedNow, 210);
    expect(out.length).toBe(1);
    expect(out[0].status).toBe('down');
    expect(out[0].description).toContain(
      'Impacted (2/10): Microsoft Teams Free, Microsoft Copilot.',
    );
    expect(out[0].description).toContain('Copilot outage');
    expect(out[0].timestamp).toBe(Date.parse('2026-12-20T11:58:00Z'));
  });

  it('returns an empty array for empty or malformed payloads', () => {
    expect(parseMicrosoft365Status([], fixedNow)).toEqual([]);
    expect(parseMicrosoft365Status(null, fixedNow)).toEqual([]);
    expect(parseMicrosoft365Status(undefined, fixedNow)).toEqual([]);
    expect(parseMicrosoft365Status({}, fixedNow)).toEqual([]);
    expect(parseMicrosoft365Status('bad', fixedNow)).toEqual([]);
  });
});
