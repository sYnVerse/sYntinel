import { expect, test } from '@playwright/test';
import { NORMAL_OUTAGES, setupAppRoutes } from './fixtures';

test.describe('Focus Mode dashboard and transitions', () => {
  test('enters Focus Mode, hides chrome, shows dashboard, syncs URL, and exits cleanly', async ({
    page,
  }) => {
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/');
    await expect(page.locator('.app-mode-badge')).toBeVisible();

    await page.getByRole('button', { name: 'Enter Focus mode' }).click();

    await expect(page).toHaveURL(/focus=1/);
    await expect(page.locator('app-root')).toHaveClass(/app-root--focus-mode/);
    await expect(page.locator('.site-brand')).toBeHidden();
    await expect(page.locator('.app-footer-overlay')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Open outage search' })).toBeHidden();

    const dashboard = page.locator('.focus-dashboard');
    await expect(dashboard).toBeVisible();
    await expect(dashboard.locator('.focus-dashboard-title')).toHaveText('Global Network Systems');
    await expect(dashboard.locator('.focus-dashboard-status-tag')).toHaveText('1 DOWN');
    await expect(dashboard.locator('.node-dot')).toHaveCount(0);
    await expect(dashboard.locator('[data-testid="focus-fleet-counts"]')).toContainText('Up 2');
    await expect(dashboard.locator('[data-testid="focus-fleet-counts"]')).toContainText('Degraded 2');
    await expect(dashboard.locator('[data-testid="focus-fleet-counts"]')).toContainText('Down 1');
    await expect(dashboard.locator('.log-line')).toHaveCount(3);

    // Wait for transition overlay to disappear before exiting
    await expect(page.locator('.focus-mode-transition-overlay')).toBeHidden({ timeout: 10_000 });

    await page.getByRole('button', { name: 'Exit Focus mode' }).click();
    await expect(page).not.toHaveURL(/focus=/);
    await expect(page.locator('app-root')).not.toHaveClass(/app-root--focus-mode/);
    await expect(page.locator('.site-brand')).toBeVisible();
    await expect(page.locator('.app-footer-overlay')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open outage search' })).toBeVisible();
  });

  test('preserves currently selected outage when entering Focus Mode', async ({ page }) => {
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/?outage=simulated-aws-us-east');

    const dialog = page.getByRole('dialog', { name: 'Outage details' });
    await expect(dialog.locator('.title')).toHaveText('AWS us-east-1');

    await page.getByRole('button', { name: 'Enter Focus mode' }).click();
    await expect(page).toHaveURL(/outage=simulated-aws-us-east/);
    await expect(page).toHaveURL(/focus=1/);
    await expect(dialog).toBeHidden();

    const dashboard = page.locator('.focus-dashboard');
    await expect(dashboard.locator('.focus-dashboard-title')).toHaveText('AWS us-east-1');
    await expect(dashboard.locator('.focus-dashboard-status-tag')).toHaveText('DOWN');
    await expect(dashboard.locator('.metric-value')).toContainText('4,250 ms');
  });

  test('deep-links directly into Focus Mode via ?focus=1 and supports reduced motion', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    const outagesResponse = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/outages' && res.status() === 200,
      { timeout: 20_000 },
    );
    await page.goto('/?focus=1');

    await expect(page.locator('app-root')).toHaveClass(/app-root--focus-mode/);
    await outagesResponse;
    await expect(page.locator('.focus-dashboard-title')).toHaveText('GitHub', {
      timeout: 20_000,
    });

    await page.getByRole('button', { name: 'Exit Focus mode' }).click();
    await expect(page.locator('.focus-mode-transition-overlay')).toBeHidden({ timeout: 10_000 });
    await expect(page.locator('.site-brand')).toBeVisible();
  });

  test('renders live persisted latency series and transitions in Focus Mode when /api/history is live', async ({
    page,
  }) => {
    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);
    const liveOutages = NORMAL_OUTAGES.map((o) =>
      o.id === 'simulated-aws-us-east'
        ? { ...o, id: 'statuspage-aws', platform: 'public-feeds' }
        : { ...o, platform: 'public-feeds' },
    );

    await setupAppRoutes(page, {
      outages: liveOutages,
      mode: 'live',
      provider: 'public-feeds',
      historyHandler: async (service, hours, route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: {
            'X-sYntinel-History-Mode': 'live',
          },
          body: JSON.stringify({
            mode: 'live',
            provider: 'public-feeds',
            serviceId: service,
            hours,
            generatedAt: baseMs,
            uptimePercent: 95.0,
            totalSamples: 20,
            buckets: [],
            latencySeries: [
              { timestamp: baseMs - 600_000, latencyMs: 80, status: 'up' },
              { timestamp: baseMs - 300_000, latencyMs: 1100, status: 'degraded' },
              { timestamp: baseMs, latencyMs: 4200, status: 'down' },
            ],
            transitions: [
              {
                id: 1,
                serviceId: service || 'statuspage-aws',
                serviceName: 'AWS us-east-1',
                provider: 'public-feeds',
                previousStatus: 'degraded',
                nextStatus: 'down',
                latencyMs: 4200,
                summary: 'Live Focus Mode incident transition.',
                transitionedAt: baseMs,
              },
            ],
          }),
        });
      },
    });

    const targetHistoryResponse = page.waitForResponse(
      (res) => {
        const url = new URL(res.url());
        return (
          url.pathname === '/api/history' &&
          url.searchParams.get('service') === 'statuspage-aws' &&
          url.searchParams.get('hours') === '24' &&
          res.status() === 200
        );
      },
      { timeout: 20_000 },
    );
    await page.goto('/?outage=statuspage-aws&focus=1');
    const dashboard = page.locator('.focus-dashboard');
    await expect(dashboard).toBeVisible();
    await targetHistoryResponse;
    await expect(dashboard.locator('.focus-history-mode-badge')).toHaveText('LIVE 24H HISTORY', {
      timeout: 20_000,
    });
    await expect(dashboard.locator('.bar-sim')).toHaveCount(3);
    await expect(dashboard.locator('.log-msg').first()).toContainText(
      'Live Focus Mode incident transition.',
    );
  });

  test('supports interactive timeframe switching (7d), Global Fleet toggle, service pills, and D1 telemetry with zero console errors', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });

    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);
    const liveOutages = NORMAL_OUTAGES.map((o) => ({
      ...o,
      id: o.id.replace('simulated-', 'statuspage-'),
      platform: 'public-feeds',
    }));
    const seenHistoryRequests: Array<{ service: string | null; hours: number }> = [];

    await setupAppRoutes(page, {
      outages: liveOutages,
      mode: 'live',
      provider: 'public-feeds',
      historyHandler: async (service, hours, route) => {
        seenHistoryRequests.push({ service, hours });
        const buckets = Array.from({ length: 30 }, (_, idx) => ({
          startMs: baseMs - (30 - idx) * 60_000,
          endMs: baseMs - (29 - idx) * 60_000,
          status: idx === 29 ? 'down' : 'up',
          avgLatencyMs: idx === 29 ? 4200 : 85,
          maxLatencyMs: idx === 29 ? 4200 : 120,
          sampleCount: 4,
          upCount: idx === 29 ? 2 : 4,
        }));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: {
            'X-sYntinel-History-Mode': 'live',
          },
          body: JSON.stringify({
            mode: 'live',
            provider: 'public-feeds',
            serviceId: service,
            hours,
            generatedAt: baseMs,
            uptimePercent: 98.3,
            totalSamples: 120,
            buckets,
            latencySeries: [
              { timestamp: baseMs - 600_000, latencyMs: 80, status: 'up' },
              { timestamp: baseMs - 300_000, latencyMs: 1100, status: 'degraded' },
              { timestamp: baseMs, latencyMs: 4200, status: 'down' },
            ],
            transitions:
              hours === 168
                ? []
                : [
                    {
                      id: 42,
                      serviceId: service || 'statuspage-aws-us-east',
                      serviceName: 'AWS us-east-1',
                      provider: 'public-feeds',
                      previousStatus: 'up',
                      nextStatus: 'down',
                      latencyMs: 4200,
                      summary: 'Primary gateway unreachable.',
                      transitionedAt: baseMs,
                    },
                  ],
          }),
        });
      },
    });

    const initialHistoryResponse = page.waitForResponse(
      (res) => {
        const url = new URL(res.url());
        return (
          url.pathname === '/api/history' &&
          url.searchParams.get('service') === 'statuspage-aws-us-east' &&
          url.searchParams.get('hours') === '24' &&
          res.status() === 200
        );
      },
      { timeout: 20_000 },
    );
    await page.goto('/?outage=statuspage-aws-us-east&focus=1');
    const dashboard = page.getByRole('region', { name: 'Focus mode NOC dashboard' });
    await expect(dashboard).toBeVisible();
    await initialHistoryResponse;
    await expect
      .poll(
        () =>
          seenHistoryRequests.some(
            (r) => r.service === 'statuspage-aws-us-east' && r.hours === 24,
          ),
        { timeout: 20_000 },
      )
      .toBe(true);
    await expect(dashboard.locator('.focus-history-mode-badge')).toHaveText('LIVE 24H HISTORY', {
      timeout: 20_000,
    });
    await expect(dashboard.locator('[data-testid="focus-sla-uptime"]')).toHaveText('98.3%');
    await expect(dashboard.locator('[data-testid="focus-sla-samples"]')).toHaveText('120');
    await expect(dashboard.locator('[data-testid="focus-sla-peak"]')).toHaveText('4,200 ms');
    await expect(dashboard.locator('.focus-uptime-cell')).toHaveCount(30);
    await expect(dashboard.locator('.node-dot')).toHaveCount(0);
    await expect(dashboard.locator('.focus-transition-row')).toHaveCount(1);
    await expect(dashboard.locator('.focus-last-snapshot')).toContainText('12:00:00 UTC');

    // Toggle Global Fleet
    await dashboard.getByRole('button', { name: 'Global Fleet' }).click();
    await expect(dashboard.locator('.focus-dashboard-title')).toHaveText('Global Network Systems');
    await expect
      .poll(() => seenHistoryRequests.some((r) => r.service === null && r.hours === 24))
      .toBe(true);

    // Switch timeframe to 7d (empty transitions -> shows no-incidents badge + D1 heartbeats)
    await dashboard.getByRole('button', { name: '7d' }).click();
    await expect(dashboard.locator('.focus-history-mode-badge')).toHaveText('LIVE 7D HISTORY');
    await expect(dashboard.locator('.focus-no-incidents-badge')).toHaveText(
      'No outages recorded in this window',
    );
    await expect(dashboard.locator('.focus-heartbeat-line')).toHaveCount(3);
    await expect
      .poll(() => seenHistoryRequests.some((r) => r.service === null && r.hours === 168))
      .toBe(true);

    // Click a service pill (Slack) to jump directly to it
    await dashboard.locator('.focus-service-pill[data-service-id="statuspage-slack"]').click();
    await expect(dashboard.locator('.focus-dashboard-title')).toHaveText('Slack');
    await expect(page).toHaveURL(/outage=statuspage-slack/);
    await expect
      .poll(() => seenHistoryRequests.some((r) => r.service === 'statuspage-slack' && r.hours === 168))
      .toBe(true);

    expect(consoleErrors).toEqual([]);
  });

  test('prevents mini-globe and Exit Focus button from overlapping dashboard across viewports', async ({
    page,
  }) => {
    const viewports = [
      { width: 390, height: 844, expectMiniGlobeVisible: false },
      { width: 768, height: 1024, expectMiniGlobeVisible: false },
      { width: 1011, height: 768, expectMiniGlobeVisible: false },
      { width: 1024, height: 768, expectMiniGlobeVisible: false },
      { width: 1280, height: 720, expectMiniGlobeVisible: false },
      { width: 1440, height: 900, expectMiniGlobeVisible: true },
      { width: 1920, height: 1080, expectMiniGlobeVisible: true },
    ];

    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/?focus=1');
    const grid = page.locator('.focus-dashboard-grid');
    const exitBtn = page.getByRole('button', { name: 'Exit Focus mode' });
    await expect(grid).toBeVisible();

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(100);

      const layout = await page.evaluate(() => {
        const rectsOverlap = (a: DOMRect, b: DOMRect): boolean =>
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

        const gridEl = document.querySelector('.focus-dashboard-grid') as HTMLElement | null;
        const exitEl = document.querySelector('.focus-mode-launch--exit') as HTMLElement | null;
        const globeEl = document.querySelector('app-globe-view.globe-view--focus') as HTMLElement | null;

        const gridRect = gridEl?.getBoundingClientRect() ?? null;
        const exitRect = exitEl?.getBoundingClientRect() ?? null;
        const globeDisplay = globeEl ? getComputedStyle(globeEl).display : 'none';
        const globeVisible = !!globeEl && globeDisplay !== 'none';
        const globeRect = globeVisible ? globeEl!.getBoundingClientRect() : null;

        return {
          globeVisible,
          globeOverlapsGrid: !!(globeRect && gridRect && rectsOverlap(globeRect, gridRect)),
          exitOverlapsGrid: !!(exitRect && gridRect && rectsOverlap(exitRect, gridRect)),
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });

      expect(layout.globeVisible, `mini-globe visibility at ${vp.width}x${vp.height}`).toBe(
        vp.expectMiniGlobeVisible,
      );
      expect(layout.globeOverlapsGrid, `mini-globe overlap at ${vp.width}x${vp.height}`).toBe(false);
      expect(layout.exitOverlapsGrid, `exit button overlap at ${vp.width}x${vp.height}`).toBe(false);
      expect(layout.overflowX, `horizontal overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
    }
    await expect(exitBtn).toBeVisible();
  });

  test('emits zero THREE.js console warnings on / and /?focus=1', async ({ page }) => {
    const threeWarnings: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'warning' && msg.text().includes('THREE.')) {
        threeWarnings.push(msg.text());
      }
    });

    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/');
    await expect(page.locator('.app-mode-badge')).toBeVisible();
    await expect(page.locator('.layers-toggle-btn__badge')).toHaveText('3');
    await page.waitForTimeout(1500);

    await page.goto('/?focus=1');
    await expect(page.locator('.focus-dashboard')).toBeVisible();
    await page.waitForTimeout(1500);

    expect(threeWarnings).toEqual([]);
  });
});
