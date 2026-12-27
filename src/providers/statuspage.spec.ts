import { describe, expect, it } from 'vitest';
import { parseStatuspageSummary, STATUSPAGE_PROVIDERS } from './statuspage';
import { getLogoForName, getThumbnailUrl } from './icons';

describe('parseStatuspageSummary', () => {
  const github = STATUSPAGE_PROVIDERS.find((p) => p.slug === 'github')!;

  it('defines 18 curated providers with unique slugs and https summary URLs', () => {
    expect(STATUSPAGE_PROVIDERS.length).toBe(18);
    const slugs = new Set(STATUSPAGE_PROVIDERS.map((p) => p.slug));
    expect(slugs.size).toBe(18);
    expect(slugs.has('digitalocean')).toBe(true);
    expect(slugs.has('figma')).toBe(true);
    expect(slugs.has('atlassian')).toBe(true);
    expect(slugs.has('npm')).toBe(true);
    expect(slugs.has('netlify')).toBe(true);
    expect(slugs.has('supabase')).toBe(true);
    expect(slugs.has('sentry')).toBe(true);
    expect(slugs.has('expo')).toBe(true);
    expect(slugs.has('stripe')).toBe(false);
    expect(slugs.has('datadog')).toBe(false);
    expect(STATUSPAGE_PROVIDERS.find((p) => p.slug === 'anthropic')?.statusPageUrl).toBe(
      'https://status.claude.com',
    );
    expect(STATUSPAGE_PROVIDERS.find((p) => p.slug === 'zoom')?.statusPageUrl).toBe(
      'https://www.zoomstatus.com',
    );
    for (const provider of STATUSPAGE_PROVIDERS) {
      expect(provider.summaryUrl.startsWith('https://')).toBe(true);
      expect(provider.summaryUrl.endsWith('/api/v2/summary.json')).toBe(true);
    }
  });

  it('maps status indicators accurately', () => {
    const cases: Array<[string, 'up' | 'degraded' | 'down']> = [
      ['none', 'up'],
      ['minor', 'degraded'],
      ['maintenance', 'degraded'],
      ['major', 'down'],
      ['critical', 'down'],
    ];

    for (const [indicator, expected] of cases) {
      const dto = parseStatuspageSummary(
        github,
        { status: { indicator, description: indicator } },
        123.4,
      );
      expect(dto.status).toBe(expected);
      expect(dto.latencyMs).toBe(123);
      expect(dto.platform).toBe('statuspage');
      expect(dto.service).toBe('github');
      expect(dto.id).toBe('statuspage-github');
    }
  });

  it('extracts the most recent unresolved incident and truncates long updates', () => {
    const longBody = 'Investigating elevated error rates across API endpoints. '.repeat(10);
    const updatedAt = '2026-12-19T12:00:00Z';
    const dto = parseStatuspageSummary(
      github,
      {
        page: { updated_at: updatedAt },
        status: { indicator: 'major', description: 'Partial System Outage' },
        incidents: [
          {
            id: 'old-resolved',
            name: 'Resolved incident',
            status: 'resolved',
            updated_at: '2026-12-19T11:59:00Z',
            shortlink: 'https://stspg.io/resolved',
            incident_updates: [{ body: 'All clear.' }],
          },
          {
            id: 'older-active',
            name: 'Older active',
            status: 'investigating',
            updated_at: '2026-12-19T10:00:00Z',
            shortlink: 'https://stspg.io/older',
            incident_updates: [{ body: 'Old update.' }],
          },
          {
            id: 'newest-active',
            name: 'API Outage',
            status: 'identified',
            updated_at: '2026-12-19T11:30:00Z',
            shortlink: 'https://stspg.io/newest',
            incident_updates: [{ body: longBody }],
          },
        ],
      },
      245,
    );

    expect(dto.status).toBe('down');
    expect(dto.link).toBe('https://stspg.io/newest');
    expect(dto.description.startsWith('API Outage: Investigating elevated error rates')).toBe(true);
    expect(dto.description.endsWith('…')).toBe(true);
    expect(dto.description.length).toBeLessThanOrEqual(280);
    expect(dto.timestamp).toBe(Date.parse(updatedAt));
  });

  it('refines coordinates from degraded component region hints', () => {
    const dto = parseStatuspageSummary(
      github,
      {
        status: { indicator: 'minor', description: 'Degraded Performance' },
        components: [
          { name: 'London Edge', status: 'operational' },
          { name: 'Tokyo Actions Runner', status: 'degraded_performance' },
        ],
      },
      80,
    );

    expect(dto.status).toBe('degraded');
    // Tokyo is around (35.6762, 139.6503)
    expect(Math.abs(dto.latitude - 35.6762)).toBeLessThan(1);
    expect(Math.abs(dto.longitude - 139.6503)).toBeLessThan(1);
  });

  it('handles malformed or empty payloads gracefully without throwing', () => {
    for (const bad of [null, undefined, {}, 'invalid', []]) {
      const dto = parseStatuspageSummary(github, bad, -5);
      expect(dto.status).toBe('up');
      expect(dto.latencyMs).toBe(0);
      expect(dto.link).toBe(github.statusPageUrl);
      expect(Number.isFinite(dto.latitude)).toBe(true);
      expect(Number.isFinite(dto.longitude)).toBe(true);
    }
  });

  it('promotes status to degraded when an unresolved incident exists with indicator none', () => {
    const dto = parseStatuspageSummary(
      github,
      {
        status: { indicator: 'none', description: 'All Systems Operational' },
        incidents: [
          {
            id: 'inc-active',
            name: 'Elevated webhook latency',
            status: 'investigating',
            updated_at: '2026-12-19T12:00:00Z',
            shortlink: 'https://stspg.io/webhook',
            incident_updates: [{ body: 'Investigating delays.' }],
          },
        ],
      },
      90,
    );

    expect(dto.status).toBe('degraded');
    expect(dto.link).toBe('https://stspg.io/webhook');
    expect(dto.description).toContain('Elevated webhook latency');
  });

  it('produces deterministic coordinates across repeated parses', () => {
    const first = parseStatuspageSummary(github, { status: { indicator: 'none' } }, 50);
    const second = parseStatuspageSummary(github, { status: { indicator: 'none' } }, 50);
    expect(first.latitude).toBe(second.latitude);
    expect(first.longitude).toBe(second.longitude);
  });

  it('maps new provider slugs and safe icon URLs', () => {
    expect(getLogoForName('Anthropic API')).toBe('anthropic');
    expect(getLogoForName('Discord Gateway')).toBe('discord');
    expect(getLogoForName('DigitalOcean Droplets')).toBe('digitalocean');
    expect(getLogoForName('Figma Design')).toBe('figma');
    expect(getLogoForName('Linear App')).toBe('linear');
    expect(getLogoForName('Reddit Web')).toBe('reddit');
    expect(getLogoForName('Twilio SMS')).toBe('twilio');
    expect(getLogoForName('IODA BGP')).toBe('ioda');

    expect(getThumbnailUrl('twilio', '10B981')).toContain(
      'thesvg@main/public/icons/twilio/default.svg',
    );
    expect(getThumbnailUrl('ioda', 'EF4444').startsWith('data:image/svg+xml,')).toBe(true);
    expect(getThumbnailUrl('anthropic', 'F59E0B')).toBe(
      'https://cdn.simpleicons.org/anthropic/F59E0B',
    );
    expect(getThumbnailUrl('digitalocean', '10B981')).toBe(
      'https://cdn.simpleicons.org/digitalocean/10B981',
    );
    expect(getThumbnailUrl('figma', '10B981')).toBe('https://cdn.simpleicons.org/figma/10B981');
  });
});
