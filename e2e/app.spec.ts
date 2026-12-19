import { expect, test } from '@playwright/test';
import { NORMAL_OUTAGES, setupAppRoutes } from './fixtures';

test.describe('Application shell and mode indicators', () => {
  test('renders branding, GitHub link, footer links, and Simulation Mode badge with no page errors', async ({
    page,
  }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));

    await setupAppRoutes(page, { outages: NORMAL_OUTAGES, mode: 'simulated', provider: 'simulated' });
    await page.goto('/');

    await expect(page).toHaveTitle('sYntinel');
    await expect(page.getByRole('heading', { name: 'sYntinel' })).toBeVisible();

    const githubLink = page.getByRole('link', { name: 'GitHub' });
    await expect(githubLink).toHaveAttribute('href', 'https://github.com/sYnVerse/sYntinel');
    await expect(githubLink).toHaveAttribute('target', '_blank');
    await expect(githubLink).toHaveAttribute('rel', /noopener/);

    const badge = page.locator('.app-mode-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-mode', 'simulated');
    await expect(badge).toContainText('Simulation Mode');
    await expect(badge).toHaveAttribute('title', /Simulated Sandbox/);

    const footer = page.locator('.app-footer-overlay');
    await expect(footer).toBeVisible();
    await expect(footer.getByRole('link', { name: 'christran.io' })).toHaveAttribute(
      'href',
      'https://christran.io',
    );
    await expect(footer.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
      'href',
      'https://christran.io/privacy',
    );
    await expect(footer.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute(
      'href',
      'https://christran.io/terms',
    );

    await expect(page.locator('.globe-host')).toBeVisible();
    await expect(page.locator('.globe-loading')).toBeHidden({ timeout: 20_000 });
    expect(pageErrors).toEqual([]);
  });

  test('displays Live: PINGDOM badge when API returns live pingdom headers', async ({ page }) => {
    await setupAppRoutes(page, {
      outages: NORMAL_OUTAGES.map((o) => ({ ...o, platform: 'pingdom' })),
      mode: 'live',
      provider: 'pingdom',
    });
    await page.goto('/');

    const badge = page.locator('.app-mode-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-mode', 'live');
    await expect(badge).toContainText('Live: PINGDOM');
    await expect(badge).toHaveAttribute('title', /real-time outages/i);
  });

  test('displays Live: STATUSGATOR badge when API returns live statusgator headers', async ({
    page,
  }) => {
    await setupAppRoutes(page, {
      outages: NORMAL_OUTAGES.map((o) => ({ ...o, platform: 'statusgator' })),
      mode: 'live',
      provider: 'statusgator',
    });
    await page.goto('/');

    const badge = page.locator('.app-mode-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-mode', 'live');
    await expect(badge).toContainText('Live: STATUSGATOR');
  });

  test('displays API Unavailable badge when /api/outages returns HTTP 500', async ({ page }) => {
    await setupAppRoutes(page, { status: 500 });
    await page.goto('/');

    const badge = page.locator('.app-mode-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-mode', 'unavailable');
    await expect(badge).toContainText('API Unavailable');
    await expect(badge).toHaveAttribute('title', /Could not reach \/api\/outages/);
  });

  test('serves required static globe texture assets with HTTP 200', async ({ request }) => {
    const dayRes = await request.get('/globe/nasa-blue-marble.jpg');
    expect(dayRes.status()).toBe(200);
    expect(dayRes.headers()['content-type']).toContain('image/');

    const nightRes = await request.get('/globe/nasa-earth-at-night.jpg');
    expect(nightRes.status()).toBe(200);
    expect(nightRes.headers()['content-type']).toContain('image/');
  });
});
