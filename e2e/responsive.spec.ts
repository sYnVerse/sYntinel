import { expect, test } from '@playwright/test';
import { NORMAL_OUTAGES, setupAppRoutes } from './fixtures';

test.describe('Responsive / portable mobile layout', () => {
  test('opens full-width sidebar without resize handle and hides Focus Mode button while sidebar is open', async ({
    page,
  }) => {
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'sYntinel' })).toBeVisible();
    const focusBtn = page.getByRole('button', { name: 'Enter Focus mode' });
    await expect(focusBtn).toBeVisible();

    await page.getByRole('button', { name: 'Open outage search' }).click();

    const panel = page.getByRole('dialog', { name: 'Outage details' });
    await expect(panel).toBeVisible();
    await expect(panel).toHaveClass(/panel--mobile-full/);
    await expect(panel.locator('.resize-edge')).toHaveCount(0);
    await expect(focusBtn).toBeHidden();

    // Selecting an outage works cleanly without horizontal document overflow
    await panel.getByRole('button', { name: /AWS us-east-1/ }).click();
    await expect(panel.locator('.title')).toHaveText('AWS us-east-1');

    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflowPx).toBeLessThanOrEqual(1);

    // Closing sidebar restores Focus Mode launch button
    await page.getByRole('button', { name: 'Close panel' }).click();
    await expect(panel).toBeHidden();
    await expect(focusBtn).toBeVisible();
  });

  test('activates portable UI behavior in short landscape viewports', async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/');

    const focusBtn = page.getByRole('button', { name: 'Enter Focus mode' });
    await expect(focusBtn).toBeVisible();

    await page.getByRole('button', { name: 'Open outage search' }).click();
    await expect(focusBtn).toBeHidden();
  });
});
