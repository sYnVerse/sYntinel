import { expect, test } from '@playwright/test';
import { NORMAL_OUTAGES, setupAppRoutes } from './fixtures';

test.describe('Application shell and mode indicators', () => {
  test('renders branding, GitHub link, footer links, and Simulation Mode badge with no page errors', async ({
    page,
  }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));

    await setupAppRoutes(page, {
      outages: NORMAL_OUTAGES,
      mode: 'simulated',
      provider: 'simulated',
    });
    await page.goto('/');

    await expect(page).toHaveTitle(
      'sYntinel — Real-Time 3D Global Service Outage & Infrastructure Map',
    );
    await expect(page.getByRole('heading', { name: 'sYntinel' })).toBeVisible();
    await expect(page.locator('.site-title')).toHaveCSS('text-transform', 'none');
    const brandIcon = page.locator('.site-brand-icon');
    await expect(brandIcon).toBeVisible();
    await expect(brandIcon).toHaveAttribute('src', '/favicon.svg?v=2');
    await expect
      .poll(() =>
        brandIcon.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
      )
      .toBe(true);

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

  test('serves required static globe texture and GeoJSON assets with HTTP 200', async ({
    request,
  }) => {
    const dayRes = await request.get('/globe/nasa-blue-marble.webp');
    expect(dayRes.status()).toBe(200);
    expect(dayRes.headers()['content-type']).toContain('image/webp');

    const nightRes = await request.get('/globe/nasa-earth-at-night.webp');
    expect(nightRes.status()).toBe(200);
    expect(nightRes.headers()['content-type']).toContain('image/webp');

    const geoRes = await request.get('/globe/ne_110m_admin_0_countries.geojson');
    expect(geoRes.status()).toBe(200);
    expect(geoRes.headers()['content-type']).not.toContain('text/html');
    const geoJson = await geoRes.json();
    expect(geoJson.type).toBe('FeatureCollection');
    expect(Array.isArray(geoJson.features)).toBe(true);
    expect(geoJson.features.length).toBeGreaterThan(100);
  });

  test('serves SEO and AI discovery assets with expected content types', async ({ request }) => {
    const robots = await request.get('/robots.txt');
    expect(robots.status()).toBe(200);
    expect(robots.headers()['content-type']).toContain('text/plain');
    expect(await robots.text()).toContain('Sitemap: https://syntinel.christran.io/sitemap.xml');

    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.status()).toBe(200);
    expect(sitemap.headers()['content-type']).toMatch(/(application|text)\/xml/);
    expect(await sitemap.text()).toContain('https://syntinel.christran.io/');

    const llms = await request.get('/llms.txt');
    expect(llms.status()).toBe(200);
    expect(llms.headers()['content-type']).toContain('text/plain');
    expect(await llms.text()).toContain('sYntinel');

    const manifest = await request.get('/manifest.webmanifest');
    expect(manifest.status()).toBe(200);
    expect(manifest.headers()['content-type']).not.toContain('text/html');
    const manifestJson = await manifest.json();
    expect(manifestJson.start_url).toBe('/');
    expect(manifestJson.theme_color).toBe('#0B1021');
    expect(manifestJson.background_color).toBe('#0F172A');
    expect(typeof manifestJson.description).toBe('string');
    expect(
      manifestJson.icons.some(
        (icon: { src: string; purpose?: string }) =>
          icon.src === '/icon-512-maskable.png?v=2' && icon.purpose === 'maskable',
      ),
    ).toBe(true);

    const og = await request.get('/og-image.png');
    expect(og.status()).toBe(200);
    expect(og.headers()['content-type']).toContain('image/png');
  });

  test('includes SEO metadata, OpenGraph/Twitter tags, and WebApplication JSON-LD', async ({
    page,
  }) => {
    await setupAppRoutes(page, {
      outages: NORMAL_OUTAGES,
      mode: 'simulated',
      provider: 'simulated',
    });
    await page.goto('/');

    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /3D/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://syntinel.christran.io/',
    );
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /sYntinel/);
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute('content', /AWS/);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://syntinel.christran.io/og-image.png',
    );
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
      'content',
      'summary_large_image',
    );
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
      'content',
      'https://syntinel.christran.io/og-image.png',
    );

    const ldJsonText = await page.locator('script[type="application/ld+json"]').textContent();
    expect(ldJsonText).toBeTruthy();
    const ldJson = JSON.parse(ldJsonText!);
    expect(ldJson['@type']).toBe('WebApplication');
    expect(ldJson.url).toBe('https://syntinel.christran.io/');
    expect(ldJson.applicationCategory).toBe('UtilitiesApplication');
  });

  test('loads self-hosted globe assets with zero external GitHub or Google Fonts requests', async ({
    page,
  }) => {
    const requestedUrls: string[] = [];
    const consoleErrors: string[] = [];
    const pageErrors: Error[] = [];
    page.on('request', (req) => requestedUrls.push(req.url()));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err));

    await setupAppRoutes(page, {
      outages: NORMAL_OUTAGES,
      mode: 'simulated',
      provider: 'simulated',
      mockGeoJson: false,
    });
    await page.goto('/');
    await expect(page.locator('.globe-host')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.globe-loading')).toBeHidden({ timeout: 20_000 });

    expect(requestedUrls.some((u) => u.includes('/globe/nasa-blue-marble.webp'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('/globe/nasa-earth-at-night.webp'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('/globe/ne_110m_admin_0_countries.geojson'))).toBe(
      true,
    );
    const hasHost = (urls: string[], host: string): boolean =>
      urls.some((u) => {
        try {
          return new URL(u).hostname === host;
        } catch {
          return false;
        }
      });

    expect(hasHost(requestedUrls, 'raw.githubusercontent.com')).toBe(false);
    expect(hasHost(requestedUrls, 'fonts.googleapis.com')).toBe(false);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
