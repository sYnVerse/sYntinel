import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import worker from './workers';
import {
  BADGE_CACHE_CONTROL,
  MAX_BADGE_LABEL_LENGTH,
  escapeXml,
  normalizeBadgeStyle,
  queryBadgeData,
  renderStatusBadgeSvg,
  sanitizeBadgeLabel,
} from './badge';
import type { D1Database, D1PreparedStatement, D1Result } from './history';

const dummyCtx: ExecutionContext = {
  waitUntil: () => {},
  passThroughOnException: () => {},
};

function makeRequest(path: string, init?: RequestInit): Request {
  return new Request(`https://syntinel.christran.io${path}`, init);
}

function createMockBadgeDb(options: {
  globalRow?: { total: number; down_count: number; degraded_count: number } | null;
  services?: Record<string, 'up' | 'degraded' | 'down'>;
  shouldThrow?: Error;
}): { db: D1Database; queries: string[] } {
  const queries: string[] = [];
  const makeStmt = (sql: string, bound: unknown[] = []): D1PreparedStatement => ({
    bind: (...values: unknown[]) => makeStmt(sql, values),
    all: async <T>(): Promise<D1Result<T>> => ({ results: [], success: true }),
    first: async <T>(): Promise<T | null> => {
      queries.push(sql);
      if (options.shouldThrow) {
        throw options.shouldThrow;
      }
      if (sql.includes('COUNT(*)')) {
        return (options.globalRow ?? {
          total: 0,
          down_count: 0,
          degraded_count: 0,
        }) as unknown as T;
      }
      if (sql.includes('WHERE service_id = ?')) {
        const rawId = bound[0];
        const id = new Set(['string', 'number']).has(typeof rawId) ? String(rawId) : '';
        const status = options.services?.[id];
        if (!status) return null;
        return { service_id: id, status } as unknown as T;
      }
      return null;
    },
    run: async (): Promise<D1Result> => ({ results: [], success: true }),
  });

  return {
    db: {
      prepare: (sql: string) => makeStmt(sql),
      batch: async () => [],
    },
    queries,
  };
}

describe('SVG status badges (src/badge.ts & /api/badge/:service.svg)', () => {
  let consoleErrorSpy: MockInstance<typeof console.error>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('escapes XML special characters safely', () => {
    expect(escapeXml(`<script>alert("x")</script>&'`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&apos;',
    );
  });

  it('normalizes style and truncates overly long labels', () => {
    expect(normalizeBadgeStyle(null)).toBe('flat');
    expect(normalizeBadgeStyle('flat')).toBe('flat');
    expect(normalizeBadgeStyle('FOR-THE-BADGE')).toBe('for-the-badge');
    expect(normalizeBadgeStyle('unknown-style')).toBe('flat');

    const longLabel = 'a'.repeat(MAX_BADGE_LABEL_LENGTH + 20);
    const sanitized = sanitizeBadgeLabel(longLabel, 'syntinel');
    expect(sanitized.length).toBe(MAX_BADGE_LABEL_LENGTH);
    expect(sanitized.endsWith('…')).toBe(true);
    expect(sanitizeBadgeLabel('   ', 'fallback')).toBe('fallback');
  });

  it('renders flat and for-the-badge SVG pills with expected colors and escaping', () => {
    const flatSvg = renderStatusBadgeSvg({
      label: 'cf<xss>&"test"',
      status: 'up',
      message: 'operational',
      style: 'flat',
    });
    expect(flatSvg).toContain('role="img"');
    expect(flatSvg).toContain('height="20"');
    expect(flatSvg).toContain('#10b981');
    expect(flatSvg).toContain('cf&lt;xss&gt;&amp;&quot;test&quot;');
    expect(flatSvg).not.toContain('<xss>');

    const largeSvg = renderStatusBadgeSvg({
      label: 'github',
      status: 'down',
      message: 'down',
      style: 'for-the-badge',
    });
    expect(largeSvg).toContain('height="28"');
    expect(largeSvg).toContain('#ef4444');
    expect(largeSvg).toContain('GITHUB');
    expect(largeSvg).toContain('DOWN');
  });

  it('queries global and individual service statuses using service_latest_status', async () => {
    const { db, queries } = createMockBadgeDb({
      globalRow: { total: 10, down_count: 2, degraded_count: 1 },
      services: { cloudflare: 'degraded', github: 'up' },
    });

    const globalData = await queryBadgeData(db, 'global');
    expect(globalData).toEqual({ label: 'syntinel', status: 'down', message: '2 down' });

    const cfData = await queryBadgeData(db, 'cloudflare');
    expect(cfData).toEqual({ label: 'cloudflare', status: 'degraded', message: 'degraded' });

    const ghData = await queryBadgeData(db, 'github');
    expect(ghData).toEqual({ label: 'github', status: 'up', message: 'operational' });

    const missingData = await queryBadgeData(db, 'does-not-exist');
    expect(missingData).toEqual({ label: 'does-not-exist', status: 'unknown', message: 'unknown' });

    for (const q of queries) {
      expect(q).toContain('service_latest_status');
      expect(q).not.toContain('status_snapshots');
    }
  });

  it('serves /api/badge/global.svg for up, degraded, down, and empty DB states', async () => {
    const cases: Array<{
      row: { total: number; down_count: number; degraded_count: number };
      expectedColor: string;
      expectedText: string;
    }> = [
      {
        row: { total: 8, down_count: 0, degraded_count: 0 },
        expectedColor: '#10b981',
        expectedText: 'operational',
      },
      {
        row: { total: 8, down_count: 0, degraded_count: 3 },
        expectedColor: '#f59e0b',
        expectedText: '3 degraded',
      },
      {
        row: { total: 8, down_count: 1, degraded_count: 2 },
        expectedColor: '#ef4444',
        expectedText: '1 down',
      },
      {
        row: { total: 0, down_count: 0, degraded_count: 0 },
        expectedColor: '#64748b',
        expectedText: 'no data',
      },
    ];

    for (const tc of cases) {
      const { db } = createMockBadgeDb({ globalRow: tc.row });
      const res = await worker.fetch(makeRequest('/api/badge/global.svg'), { DB: db }, dummyCtx);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe('image/svg+xml; charset=utf-8');
      expect(res.headers.get('Cache-Control')).toBe(BADGE_CACHE_CONTROL);
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');

      const svg = await res.text();
      expect(svg).toContain(tc.expectedColor);
      expect(svg).toContain(tc.expectedText);
    }
  });

  it('serves /api/badge/:service.svg with style and label query params and XSS escaping', async () => {
    const { db } = createMockBadgeDb({ services: { 'statuspage-cloudflare': 'up' } });
    const res = await worker.fetch(
      makeRequest(
        '/api/badge/statuspage-cloudflare.svg?style=for-the-badge&label=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
      ),
      { DB: db },
      dummyCtx,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml; charset=utf-8');
    expect(res.headers.get('Cache-Control')).toBe(BADGE_CACHE_CONTROL);

    const svg = await res.text();
    expect(svg).toContain('height="28"');
    expect(svg).toContain('#10b981');
    expect(svg).toContain('&lt;SCRIPT&gt;ALERT(1)&lt;/SCRIPT&gt;');
    expect(svg).not.toContain('<script>');
    expect(svg).not.toContain('<SCRIPT>');
  });

  it('returns an unknown fallback badge for unrecognized services, missing DB, D1 errors, or malformed URI', async () => {
    const { db } = createMockBadgeDb({ services: {} });
    const unknownRes = await worker.fetch(makeRequest('/api/badge/nope.svg'), { DB: db }, dummyCtx);
    expect(unknownRes.status).toBe(200);
    expect(await unknownRes.text()).toContain('unknown');

    const noDbRes = await worker.fetch(makeRequest('/api/badge/github.svg'), {}, dummyCtx);
    expect(noDbRes.status).toBe(200);
    expect(await noDbRes.text()).toContain('#64748b');

    const { db: throwingDb } = createMockBadgeDb({ shouldThrow: new Error('D1 read failure') });
    const errRes = await worker.fetch(
      makeRequest('/api/badge/global.svg'),
      { DB: throwingDb },
      dummyCtx,
    );
    expect(errRes.status).toBe(200);
    expect(await errRes.text()).toContain('unknown');
    expect(consoleErrorSpy).toHaveBeenCalled();

    const badUriRes = await worker.fetch(
      makeRequest('/api/badge/%E0%A4%A.svg'),
      { DB: db },
      dummyCtx,
    );
    expect(badUriRes.status).toBe(200);
    expect(await badUriRes.text()).toContain('unknown');
  });
});
