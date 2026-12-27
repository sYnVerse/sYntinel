import { expect, test } from '@playwright/test';
import { NORMAL_OUTAGES, setupAppRoutes } from './fixtures';

test.describe('My Stack watchlist, search, and multi-facet filters', () => {
  test('filters sidebar by search/status/category, pins to localStorage, and displays My Stack Only banners across reload', async ({
    page,
  }) => {
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/');
    await page.getByRole('button', { name: 'Open outage search' }).click();

    const searchInput = page.getByTestId('sidebar-search-input');
    await expect(searchInput).toBeVisible();

    // Empty My Stack state
    await page.getByTestId('my-stack-toggle').click();
    await expect(page.getByTestId('my-stack-banner')).toHaveAttribute('data-stack-state', 'empty');
    await page.getByTestId('my-stack-toggle').click();

    // Search filter
    await searchInput.fill('Slack');
    await expect(page.locator('.stream-browse-item')).toHaveCount(1);
    await expect(page.locator('.stream-browse-card-title')).toHaveText('Slack');
    await searchInput.fill('');

    // Status filter
    await page.locator('[data-status-filter="down"]').click();
    await expect(page.locator('.stream-browse-item')).toHaveCount(1);
    await expect(page.locator('.stream-browse-card-title')).toHaveText('AWS us-east-1');
    await page.locator('[data-status-filter="down"]').click();

    // Pin operational GitHub -> healthy banner
    await page.getByTestId('pin-service-simulated-github').click();
    await page.getByTestId('my-stack-toggle').click();
    await expect(page.getByTestId('my-stack-banner')).toHaveAttribute(
      'data-stack-state',
      'healthy',
    );
    await expect(page.getByTestId('my-stack-banner')).toContainText(
      'All 1 pinned service is operational',
    );

    // Pin down AWS -> impacted banner
    await page.getByTestId('my-stack-toggle').click();
    await page.getByTestId('pin-service-simulated-aws-us-east').click();
    await page.getByTestId('my-stack-toggle').click();
    await expect(page.getByTestId('my-stack-banner')).toHaveAttribute(
      'data-stack-state',
      'impacted',
    );
    await expect(page.getByTestId('my-stack-banner')).toContainText(
      '1 of 2 pinned services impacted',
    );

    // Reload verifies localStorage persistence
    await page.reload();
    await page.getByRole('button', { name: 'Open outage search' }).click();
    await expect(page.getByTestId('my-stack-toggle')).toContainText('2');
    await page.getByTestId('my-stack-toggle').click();
    await expect(page.locator('.stream-browse-item')).toHaveCount(2);
  });
});
