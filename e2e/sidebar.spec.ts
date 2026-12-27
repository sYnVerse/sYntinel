import { expect, test } from '@playwright/test';
import { NORMAL_OUTAGES, setupAppRoutes } from './fixtures';

test.describe('Outage sidebar browsing, selection, and URL sync', () => {
  test('opens sidebar, sorts outages by severity and latency, selects details, syncs URL, and closes cleanly', async ({
    page,
  }) => {
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/');

    // Wait for catalog load
    await expect(page.locator('.app-mode-badge')).toBeVisible();

    const searchBtn = page.getByRole('button', { name: 'Open outage search' });
    await searchBtn.click();

    const dialog = page.getByRole('dialog', { name: 'Outage details' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('No Outage Selected')).toBeVisible();
    await expect(dialog.locator('.stream-search-toggle-summary')).toHaveText('3 active incidents');

    // Verify sorting: down -> degraded (highest latency first) -> up (highest latency first)
    const cardTitles = dialog.locator('.stream-browse-card-title');
    await expect(cardTitles).toHaveText([
      'AWS us-east-1',
      'Vercel Edge',
      'Slack',
      'Cloudflare (FRA)',
      'GitHub',
    ]);

    // Select AWS us-east-1 (down)
    await dialog.getByRole('button', { name: /AWS us-east-1/ }).click();

    await expect(page).toHaveURL(/outage=simulated-aws-us-east/);
    await expect(dialog.locator('.title')).toHaveText('AWS us-east-1');
    await expect(dialog.locator('.monitor-radar-section')).toHaveAttribute('data-status', 'down');
    await expect(dialog.locator('.status-value')).toHaveText('DOWN');
    await expect(dialog.locator('.timeline-cell')).toHaveCount(30);
    await expect(dialog.locator('.timeline-cell').last()).toHaveAttribute(
      'data-cell-status',
      'down',
    );
    await expect(dialog).toContainText('4,250 ms');
    await expect(dialog).toContainText('38.03, -78.51');
    await expect(dialog).toContainText('SIMULATED API');

    const statusLink = dialog.getByRole('link', { name: 'Open Official Status Page' });
    await expect(statusLink).toHaveAttribute('href', 'https://health.aws.amazon.com');
    await expect(statusLink).toHaveAttribute('target', '_blank');
    await expect(statusLink).toHaveAttribute('rel', /noopener/);

    // Active card highlight moves with selection
    const awsCard = dialog.locator('.stream-browse-card', { hasText: 'AWS us-east-1' });
    await expect(awsCard).toHaveClass(/stream-browse-card--active/);

    // Close sidebar via launch button (now showing Close panel)
    await page.getByRole('button', { name: 'Close panel' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).not.toHaveURL(/outage=/);
    await expect(page.getByRole('button', { name: 'Open outage search' })).toBeVisible();
  });

  test('auto-selects outage from ?outage= deep link', async ({ page }) => {
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/?outage=simulated-slack');

    const dialog = page.getByRole('dialog', { name: 'Outage details' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.title')).toHaveText('Slack');
    await expect(dialog.locator('.status-value')).toHaveText('DEGRADED');
    await expect(dialog.locator('.timeline-header')).toContainText('Degraded Performance');
  });

  test('collapses and expands System Outages section with accurate ARIA state', async ({
    page,
  }) => {
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/');

    await page.getByRole('button', { name: 'Open outage search' }).click();
    const toggle = page.locator('#outage-search-toggle');
    const region = page.locator('#outage-search-expanded');

    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveAttribute('aria-controls', 'outage-search-expanded');
    await expect(region).toBeVisible();

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(region).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(region).toBeVisible();
  });

  test('shows operational empty state when outage catalog is empty', async ({ page }) => {
    await setupAppRoutes(page, { outages: [] });
    await page.goto('/');
    await expect(page.locator('.app-mode-badge')).toBeVisible();

    await page.getByRole('button', { name: 'Open outage search' }).click();
    const dialog = page.getByRole('dialog', { name: 'Outage details' });
    await expect(dialog.locator('.stream-search-toggle-summary')).toHaveText(
      'All systems operational',
    );
    await expect(dialog.locator('.stream-browse-empty')).toContainText(
      'No active incidents detected',
    );
  });

  test('shows unreachable message inside sidebar when API fails', async ({ page }) => {
    await setupAppRoutes(page, { status: 500 });
    await page.goto('/');
    await expect(page.locator('.app-mode-badge')).toHaveAttribute('data-mode', 'unavailable');

    await page.getByRole('button', { name: 'Open outage search' }).click();
    const dialog = page.getByRole('dialog', { name: 'Outage details' });
    await expect(dialog.locator('.sidebar-mode-banner')).toHaveAttribute(
      'data-mode',
      'unavailable',
    );
    await expect(dialog.locator('.stream-browse-empty')).toContainText('Outage API unreachable');
  });

  test('supports dragging the resize edge on desktop to change panel width', async ({ page }) => {
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/');
    await page.getByRole('button', { name: 'Open outage search' }).click();

    const panel = page.getByRole('dialog', { name: 'Outage details' });
    await expect(panel).toHaveClass(/panel--open/);
    // Wait for the 380ms slide-in transform transition to finish so the resize edge is at its resting position.
    await expect
      .poll(async () => panel.evaluate((el) => getComputedStyle(el).transform))
      .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);

    const initialBox = await panel.boundingBox();
    expect(initialBox).not.toBeNull();

    const edge = panel.locator('.resize-edge');
    const edgeBox = await edge.boundingBox();
    expect(edgeBox).not.toBeNull();

    const startX = edgeBox!.x + edgeBox!.width / 2;
    const startY = edgeBox!.y + edgeBox!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 120, startY, { steps: 5 });
    await page.mouse.up();

    const resizedBox = await panel.boundingBox();
    expect(resizedBox).not.toBeNull();
    expect(resizedBox!.width).toBeGreaterThan(initialBox!.width + 80);
  });

  test('renders live persisted 24h uptime log, buckets, uptime %, and transition history from /api/history', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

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
        const buckets = Array.from({ length: 30 }, (_, i) => ({
          startMs: baseMs - (30 - i) * 48 * 60_000,
          endMs: baseMs - (29 - i) * 48 * 60_000,
          status: i < 3 ? 'unknown' : i === 28 ? 'down' : i === 27 ? 'degraded' : 'up',
          avgLatencyMs: i < 3 ? null : i === 28 ? 4100 : 88,
          maxLatencyMs: i < 3 ? null : i === 28 ? 4500 : 120,
          sampleCount: i < 3 ? 0 : 4,
          upCount: i < 3 ? 0 : i === 28 || i === 27 ? 0 : 4,
        }));

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: {
            'X-sYntinel-History-Mode': 'live',
            'Access-Control-Expose-Headers':
              'X-sYntinel-Mode, X-sYntinel-Provider, X-sYntinel-History-Mode',
          },
          body: JSON.stringify({
            mode: 'live',
            provider: 'public-feeds',
            serviceId: service,
            hours,
            generatedAt: baseMs,
            uptimePercent: 93.2,
            totalSamples: 108,
            buckets,
            latencySeries: [
              { timestamp: baseMs - 600_000, latencyMs: 88, status: 'up' },
              { timestamp: baseMs, latencyMs: 4100, status: 'down' },
            ],
            transitions: [
              {
                id: 1,
                serviceId: service || 'statuspage-aws',
                serviceName: 'AWS us-east-1',
                provider: 'public-feeds',
                previousStatus: 'up',
                nextStatus: 'down',
                latencyMs: 4100,
                summary: 'Persisted outage transition from D1.',
                transitionedAt: baseMs - 5 * 60_000,
              },
            ],
          }),
        });
      },
    });

    await page.goto('/?outage=statuspage-aws');

    const dialog = page.getByRole('dialog', { name: 'Outage details' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.timeline-header')).toContainText('Live 24h Uptime Log');
    await expect(dialog.locator('.timeline-header-summary')).toHaveText('93.2% Uptime');
    await expect(dialog.locator('.timeline-cell').nth(0)).toHaveAttribute(
      'data-cell-status',
      'unknown',
    );
    await expect(dialog.locator('.timeline-cell').nth(27)).toHaveAttribute(
      'data-cell-status',
      'degraded',
    );
    await expect(dialog.locator('.timeline-cell').nth(28)).toHaveAttribute(
      'data-cell-status',
      'down',
    );
    await expect(dialog.locator('.history-transitions-section')).toBeVisible();
    await expect(dialog.locator('.history-transition-summary')).toHaveText(
      'Persisted outage transition from D1.',
    );
    expect(consoleErrors).toEqual([]);
  });

  test('falls back cleanly to Simulated 24h Uptime Log when /api/history returns simulated mode', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    const liveOutages = NORMAL_OUTAGES.map((o) =>
      o.id === 'simulated-github'
        ? { ...o, id: 'statuspage-github', platform: 'public-feeds' }
        : { ...o, platform: 'public-feeds' },
    );

    await setupAppRoutes(page, {
      outages: liveOutages,
      mode: 'live',
      provider: 'public-feeds',
    });

    await page.goto('/?outage=statuspage-github');

    const dialog = page.getByRole('dialog', { name: 'Outage details' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.timeline-header')).toContainText('Simulated 24h Uptime Log');
    await expect(dialog.locator('.history-mode-badge')).toHaveText('Simulated');
    await expect(dialog.locator('.history-transitions-section')).toBeHidden();
    expect(consoleErrors).toEqual([]);
  });
});
