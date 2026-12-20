import { describe, expect, it } from 'vitest';
import { parseSlackStatus, SLACK_STATUS_PAGE_URL } from './slack-status';

describe('parseSlackStatus', () => {
  const fixedNow = Date.parse('2026-12-20T12:00:00Z');

  it('emits a single operational Slack item when status is ok and no incidents are active', () => {
    const out = parseSlackStatus(
      {
        status: 'ok',
        date_updated: '2026-12-20T11:55:00Z',
        active_incidents: [],
      },
      fixedNow,
      64,
    );

    expect(out.length).toBe(1);
    expect(out[0]).toMatchObject({
      id: 'slack-status',
      title: 'Slack',
      status: 'up',
      platform: 'slack',
      service: 'slack',
      link: SLACK_STATUS_PAGE_URL,
      latencyMs: 64,
      timestamp: Date.parse('2026-12-20T11:55:00Z'),
    });
    expect(out[0].thumbnail).toContain('thesvg@main/public/icons/slack/default.svg');
    expect(Math.abs(out[0].latitude - 37.7749)).toBeLessThan(0.5);
    expect(Math.abs(out[0].longitude - -122.4194)).toBeLessThan(0.5);
  });

  it('rolls up active degraded incidents and links to the latest incident URL', () => {
    const out = parseSlackStatus(
      {
        status: 'active',
        date_updated: '2026-12-20T11:50:00Z',
        active_incidents: [
          {
            id: 1,
            title: 'Delayed file uploads',
            type: 'incident',
            status: 'active',
            url: 'https://slack-status.com/2026-12/incident-1',
            date_updated: '2026-12-20T11:40:00Z',
            services: ['Files'],
          },
          {
            id: 2,
            title: 'Trouble loading threads',
            type: 'incident',
            status: 'active',
            url: 'https://slack-status.com/2026-12/incident-2',
            date_updated: '2026-12-20T11:52:00Z',
            services: ['Messaging', 'Files'],
          },
        ],
      },
      fixedNow,
      115,
    );

    expect(out.length).toBe(1);
    expect(out[0].status).toBe('degraded');
    expect(out[0].link).toBe('https://slack-status.com/2026-12/incident-2');
    expect(out[0].description).toContain('Impacted: Files, Messaging.');
    expect(out[0].description).toContain('Trouble loading threads');
    expect(out[0].timestamp).toBe(Date.parse('2026-12-20T11:52:00Z'));
  });

  it('rolls up to down when any active incident is an outage', () => {
    const out = parseSlackStatus(
      {
        status: 'active',
        active_incidents: [
          {
            id: 99,
            title: 'Service outage affecting messaging',
            type: 'outage',
            url: 'https://slack-status.com/2026-12/outage-99',
            date_updated: '2026-12-20T11:58:00Z',
            services: ['Messaging'],
          },
        ],
      },
      fixedNow,
      250,
    );

    expect(out.length).toBe(1);
    expect(out[0].status).toBe('down');
    expect(out[0].link).toBe('https://slack-status.com/2026-12/outage-99');
  });

  it('returns an empty array for malformed payloads', () => {
    expect(parseSlackStatus(null, fixedNow)).toEqual([]);
    expect(parseSlackStatus(undefined, fixedNow)).toEqual([]);
    expect(parseSlackStatus([], fixedNow)).toEqual([]);
    expect(parseSlackStatus('bad', fixedNow)).toEqual([]);
  });
});
