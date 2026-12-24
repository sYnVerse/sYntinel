import { describe, expect, it } from 'vitest';
import {
  applyShareableUrlState,
  formatElapsedDuration,
  formatIncidentTimestampUtc,
  parseFocusParam,
  parseShareableUrlState,
  parseStatusFilterParam,
} from './url-state';

describe('Shareable URL state & incident formatting (src/app/url-state.ts)', () => {
  it('parses ?service=, legacy ?outage=, ?status=, and ?focus= params', () => {
    expect(parseShareableUrlState('?service=cloudflare&status=down&focus=1')).toEqual({
      serviceId: 'cloudflare',
      statusFilter: 'down',
      focusMode: true,
    });

    expect(parseShareableUrlState('?outage=legacy-id&status=degraded')).toEqual({
      serviceId: 'legacy-id',
      statusFilter: 'degraded',
      focusMode: false,
    });

    expect(parseShareableUrlState('?service=primary&outage=legacy')).toEqual({
      serviceId: 'primary',
      statusFilter: null,
      focusMode: false,
    });

    expect(parseStatusFilterParam('invalid')).toBeNull();
    expect(parseFocusParam('0')).toBe(false);
    expect(parseFocusParam('true')).toBe(true);
    expect(parseFocusParam('')).toBe(true);
  });

  it('syncs and clears ?service=, ?outage=, ?status=, and ?focus= without losing unrelated params', () => {
    const updated = applyShareableUrlState('https://syntinel.christran.io/?utm=test', {
      serviceId: 'statuspage-cloudflare',
      statusFilter: 'down',
      focusMode: false,
    });
    const u = new URL(updated);
    expect(u.searchParams.get('utm')).toBe('test');
    expect(u.searchParams.get('service')).toBe('statuspage-cloudflare');
    expect(u.searchParams.get('outage')).toBe('statuspage-cloudflare');
    expect(u.searchParams.get('status')).toBe('down');
    expect(u.searchParams.get('focus')).toBeNull();

    const cleared = applyShareableUrlState(updated, {
      serviceId: null,
      statusFilter: null,
      focusMode: true,
    });
    const c = new URL(cleared);
    expect(c.searchParams.get('service')).toBeNull();
    expect(c.searchParams.get('outage')).toBeNull();
    expect(c.searchParams.get('status')).toBeNull();
    expect(c.searchParams.get('focus')).toBe('1');
    expect(c.searchParams.get('utm')).toBe('test');
  });

  it('formats elapsed durations and UTC incident start timestamps cleanly', () => {
    const now = Date.UTC(2026, 11, 24, 12, 0, 0);
    expect(formatElapsedDuration(now - 20_000, now)).toBe('< 1m');
    expect(formatElapsedDuration(now - 18 * 60_000, now)).toBe('18m');
    expect(formatElapsedDuration(now - (2 * 60 + 14) * 60_000, now)).toBe('2h 14m');
    expect(formatElapsedDuration(now - (3 * 24 * 60 + 5 * 60) * 60_000, now)).toBe('3d 5h');
    expect(formatElapsedDuration(undefined, now)).toBe('Unknown');

    expect(formatIncidentTimestampUtc(now)).toBe('2026-12-24 12:00 UTC');
    expect(formatIncidentTimestampUtc(undefined)).toBe('Unknown');
  });
});
