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
    await expect(dialog.locator('.timeline-cell').last()).toHaveAttribute('data-cell-status', 'down');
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

  test('collapses and expands System Outages section with accurate ARIA state', async ({ page }) => {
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
    await expect(dialog.locator('.stream-search-toggle-summary')).toHaveText('All systems operational');
    await expect(dialog.locator('.stream-browse-empty')).toContainText('No active incidents detected');
  });

  test('shows unreachable message inside sidebar when API fails', async ({ page }) => {
    await setupAppRoutes(page, { status: 500 });
    await page.goto('/');
    await expect(page.locator('.app-mode-badge')).toHaveAttribute('data-mode', 'unavailable');

    await page.getByRole('button', { name: 'Open outage search' }).click();
    const dialog = page.getByRole('dialog', { name: 'Outage details' });
    await expect(dialog.locator('.sidebar-mode-banner')).toHaveAttribute('data-mode', 'unavailable');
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
      .poll(async () =>
        panel.evaluate((el) => getComputedStyle(el).transform),
      )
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
});
