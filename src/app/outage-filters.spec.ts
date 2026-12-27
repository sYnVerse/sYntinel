import { beforeEach, describe, expect, it } from 'vitest';
import {
  MY_STACK_STORAGE_KEY,
  classifyOutageCategory,
  computeMyStackSummary,
  filterOutages,
  loadMyStackIds,
  saveMyStackIds,
} from './outage-filters';
import type { OutageDto } from './outage.models';

function makeOutage(overrides: Partial<OutageDto> = {}): OutageDto {
  return {
    id: 'statuspage-cloudflare',
    title: 'Cloudflare',
    description: 'System operational.',
    link: 'https://www.cloudflarestatus.com',
    thumbnail: '',
    latencyMs: 50,
    latitude: 30,
    longitude: -97,
    platform: 'public-feeds',
    status: 'up',
    service: 'cloudflare',
    timestamp: 1700000000000,
    ...overrides,
  };
}

describe('Outage filters & My Stack helpers (src/app/outage-filters.ts)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('classifies services into expected categories', () => {
    expect(
      classifyOutageCategory(
        makeOutage({ id: 'custom-synx', platform: 'custom', service: 'custom', title: 'synx' }),
      ),
    ).toBe('My Services');
    expect(
      classifyOutageCategory(
        makeOutage({
          id: 'ioda-us',
          platform: 'public-feeds',
          service: 'ioda',
          title: 'IODA BGP US',
        }),
      ),
    ).toBe('ISP/BGP');
    expect(
      classifyOutageCategory(
        makeOutage({ id: 'statuspage-openai', service: 'openai', title: 'OpenAI' }),
      ),
    ).toBe('AI');
    expect(
      classifyOutageCategory(
        makeOutage({ id: 'statuspage-cloudflare', service: 'cloudflare', title: 'Cloudflare' }),
      ),
    ).toBe('CDN/DNS');
    expect(
      classifyOutageCategory(
        makeOutage({ id: 'aws-us-east', service: 'amazonaws', title: 'AWS us-east-1' }),
      ),
    ).toBe('Cloud');
    expect(
      classifyOutageCategory(
        makeOutage({ id: 'statuspage-github', service: 'github', title: 'GitHub' }),
      ),
    ).toBe('DevTools');
  });

  it('filters by search, status, category, and My Stack Only', () => {
    const list = [
      makeOutage({
        id: 'cf',
        title: 'Cloudflare',
        service: 'cloudflare',
        status: 'down',
        description: 'DNS routing outage in FRA',
      }),
      makeOutage({
        id: 'gh',
        title: 'GitHub',
        service: 'github',
        status: 'up',
        description: 'Actions healthy',
      }),
      makeOutage({
        id: 'ai',
        title: 'OpenAI',
        service: 'openai',
        status: 'degraded',
        description: 'API slow',
      }),
      makeOutage({
        id: 'my',
        title: 'synx.christran.io',
        service: 'custom',
        platform: 'custom',
        status: 'up',
      }),
    ];

    expect(
      filterOutages(list, {
        search: 'fra',
        statuses: new Set(),
        categories: new Set(),
        myStackOnly: false,
        pinnedIds: new Set(),
      }).map((o) => o.id),
    ).toEqual(['cf']);
    expect(
      filterOutages(list, {
        search: '',
        statuses: new Set(['down', 'degraded']),
        categories: new Set(),
        myStackOnly: false,
        pinnedIds: new Set(),
      }).map((o) => o.id),
    ).toEqual(['cf', 'ai']);
    expect(
      filterOutages(list, {
        search: '',
        statuses: new Set(),
        categories: new Set(['My Services']),
        myStackOnly: false,
        pinnedIds: new Set(),
      }).map((o) => o.id),
    ).toEqual(['my']);
    expect(
      filterOutages(list, {
        search: '',
        statuses: new Set(),
        categories: new Set(),
        myStackOnly: true,
        pinnedIds: new Set(['gh', 'my']),
      }).map((o) => o.id),
    ).toEqual(['gh', 'my']);
  });

  it('persists and loads pinned My Stack IDs in localStorage and handles corrupt data', () => {
    saveMyStackIds(new Set(['cf', 'gh']));
    expect(Array.from(loadMyStackIds()).sort()).toEqual(['cf', 'gh']);

    localStorage.setItem(MY_STACK_STORAGE_KEY, '{corrupt');
    expect(loadMyStackIds().size).toBe(0);

    localStorage.setItem(MY_STACK_STORAGE_KEY, JSON.stringify(['ok', 123, '  ']));
    expect(Array.from(loadMyStackIds())).toEqual(['ok']);
  });

  it('computes My Stack summary for empty, healthy, and impacted states', () => {
    const outages = [
      makeOutage({ id: 'a', status: 'up' }),
      makeOutage({ id: 'b', status: 'degraded' }),
      makeOutage({ id: 'c', status: 'down' }),
    ];

    expect(computeMyStackSummary(outages, new Set()).state).toBe('empty');
    expect(computeMyStackSummary(outages, new Set(['a']))).toEqual({
      total: 1,
      down: 0,
      degraded: 0,
      up: 1,
      impacted: 0,
      state: 'healthy',
    });
    expect(computeMyStackSummary(outages, new Set(['a', 'b', 'c']))).toEqual({
      total: 3,
      down: 1,
      degraded: 1,
      up: 1,
      impacted: 2,
      state: 'impacted',
    });
  });
});
