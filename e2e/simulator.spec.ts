import { expect, test } from '@playwright/test';
import {
  AWS_COLLAPSE_OUTAGES,
  GLOBAL_DNS_OUTAGES,
  NORMAL_OUTAGES,
  setupAppRoutes,
  SOLAR_FLARE_OUTAGES,
} from './fixtures';

test.describe('Disaster Simulator workflows', () => {
  test('triggers all disaster presets, verifies API query params, updates list and selected detail, and resets', async ({
    page,
  }) => {
    const requestedSimulates: string[] = [];

    await setupAppRoutes(page, {
      handler: async (simulate, route) => {
        requestedSimulates.push(simulate);
        const dataset =
          simulate === 'solar-flare'
            ? SOLAR_FLARE_OUTAGES
            : simulate === 'global-dns'
              ? GLOBAL_DNS_OUTAGES
              : simulate === 'aws-collapse'
                ? AWS_COLLAPSE_OUTAGES
                : NORMAL_OUTAGES;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: {
            'X-sYntinel-Mode': 'simulated',
            'X-sYntinel-Provider': 'simulated',
            'Access-Control-Expose-Headers': 'X-sYntinel-Mode, X-sYntinel-Provider',
          },
          body: JSON.stringify(dataset),
        });
      },
    });

    await page.goto('/?outage=simulated-github');

    const dialog = page.getByRole('dialog', { name: 'Outage details' });
    await expect(dialog.locator('.title')).toHaveText('GitHub');
    await expect(dialog.locator('.status-value')).toHaveText('UP');

    // Expand Disaster Simulator panel
    const simToggle = page.locator('#simulator-toggle');
    await expect(simToggle).toHaveAttribute('aria-expanded', 'false');
    await simToggle.click();
    await expect(simToggle).toHaveAttribute('aria-expanded', 'true');

    const normalBtn = page.getByRole('button', { name: 'Normal Simulation' });
    const solarBtn = page.getByRole('button', { name: /Solar Flare/ });
    const dnsBtn = page.getByRole('button', { name: /DNS Backbone Collapsed/ });
    const awsBtn = page.getByRole('button', { name: /AWS Cloud Core Outage/ });
    await expect(normalBtn).toHaveClass(/simulator-btn--active/);

    // 1. Trigger Solar Flare -> GitHub becomes DOWN and all 5 incidents active
    await solarBtn.click();
    await expect(solarBtn).toHaveClass(/simulator-btn--active/);
    await expect(dialog.locator('.status-value')).toHaveText('DOWN');
    await expect(dialog.locator('.desc')).toContainText('Solar storm magnetic interference');
    await expect(dialog.locator('.stream-search-toggle-summary')).toHaveText('5 active incidents');
    await expect(page.locator('.app-mode-badge')).toHaveAttribute('title', /Override active/);
    await expect(dialog.locator('.sidebar-mode-banner')).toContainText(
      'Disaster preset override active',
    );

    // 2. Trigger DNS Backbone Collapsed -> GitHub becomes DEGRADED
    await dnsBtn.click();
    await expect(dnsBtn).toHaveClass(/simulator-btn--active/);
    await expect(dialog.locator('.status-value')).toHaveText('DEGRADED');
    await expect(dialog.locator('.desc')).toContainText('Domain names resolving slowly');

    // 3. Trigger AWS Cloud Core Outage -> GitHub returns to UP, 3 active incidents
    await awsBtn.click();
    await expect(awsBtn).toHaveClass(/simulator-btn--active/);
    await expect(dialog.locator('.status-value')).toHaveText('UP');
    await expect(dialog.locator('.stream-search-toggle-summary')).toHaveText('3 active incidents');

    // 4. Reset to Normal Simulation
    await normalBtn.click();
    await expect(normalBtn).toHaveClass(/simulator-btn--active/);
    await expect(page.locator('.app-mode-badge')).toHaveAttribute('title', /Simulated Sandbox/);
    await expect(dialog.locator('.sidebar-mode-banner')).toContainText(
      'Running in simulated sandbox mode',
    );

    expect(requestedSimulates).toEqual(
      expect.arrayContaining(['none', 'solar-flare', 'global-dns', 'aws-collapse']),
    );
  });
});
