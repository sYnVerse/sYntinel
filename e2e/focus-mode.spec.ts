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
    await expect(dashboard.locator('.focus-dashboard-status-tag')).toHaveText('ALL OPERATIONAL');
    await expect(dashboard.locator('.metric-value')).toHaveText('48 ms');
    await expect(dashboard.locator('.node-dot')).toHaveCount(12);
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
    await page.goto('/?focus=1');

    await expect(page.locator('app-root')).toHaveClass(/app-root--focus-mode/);
    await expect(page.locator('.focus-dashboard-title')).toHaveText('GitHub');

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

    await page.goto('/?outage=statuspage-aws&focus=1');
    const dashboard = page.locator('.focus-dashboard');
    await expect(dashboard).toBeVisible();
    await expect(dashboard.locator('.focus-history-mode-badge')).toHaveText('LIVE 24H HISTORY');
    await expect(dashboard.locator('.bar-sim')).toHaveCount(3);
    await expect(dashboard.locator('.log-msg').first()).toContainText(
      'Live Focus Mode incident transition.',
    );
  });
});
