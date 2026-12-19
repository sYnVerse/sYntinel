import { expect, test } from '@playwright/test';
import { NORMAL_OUTAGES, setupAppRoutes } from './fixtures';

test.describe('Network-engineer globe layers control', () => {
  test('toggles all 3 layers, updates active badge, persists across reload, and hides in Focus Mode', async ({
    page,
  }) => {
    await setupAppRoutes(page, { outages: NORMAL_OUTAGES });
    await page.goto('/');

    const layersBtn = page.getByRole('button', { name: 'Globe layers' });
    await expect(layersBtn).toBeVisible();
    await expect(layersBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(layersBtn.locator('.layers-toggle-btn__badge')).toHaveCount(0);

    await layersBtn.click();
    await expect(layersBtn).toHaveAttribute('aria-expanded', 'true');

    const popover = page.locator('#globe-layers-popover');
    await expect(popover).toBeVisible();

    const blastSwitch = popover.getByRole('switch', { name: /Blast-Radius Arcs/ });
    const cloudSwitch = popover.getByRole('switch', { name: /Cloud Regions & IXPs/ });
    const cablesSwitch = popover.getByRole('switch', { name: /Submarine Cables/ });

    await expect(blastSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(cloudSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(cablesSwitch).toHaveAttribute('aria-checked', 'false');

    await blastSwitch.click();
    await expect(blastSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(layersBtn.locator('.layers-toggle-btn__badge')).toHaveText('1');

    await cloudSwitch.click();
    await expect(cloudSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(layersBtn.locator('.layers-toggle-btn__badge')).toHaveText('2');

    await cablesSwitch.click();
    await expect(cablesSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(layersBtn.locator('.layers-toggle-btn__badge')).toHaveText('3');

    // Reload and verify persistence
    await page.reload();
    await expect(layersBtn).toBeVisible();
    await expect(layersBtn.locator('.layers-toggle-btn__badge')).toHaveText('3');

    await layersBtn.click();
    await expect(page.getByRole('switch', { name: /Blast-Radius Arcs/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch', { name: /Cloud Regions & IXPs/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch', { name: /Submarine Cables/ })).toHaveAttribute('aria-checked', 'true');

    // Dismiss with Escape
    await page.keyboard.press('Escape');
    await expect(page.locator('#globe-layers-popover')).toBeHidden();

    // Toggle a layer back off and verify aria-checked and badge decrement
    await layersBtn.click();
    await expect(popover).toBeVisible();
    await popover.getByRole('switch', { name: /Submarine Cables/ }).click();
    await expect(popover.getByRole('switch', { name: /Submarine Cables/ })).toHaveAttribute('aria-checked', 'false');
    await expect(layersBtn.locator('.layers-toggle-btn__badge')).toHaveText('2');

    // Dismiss with outside click
    await page.locator('.site-title').click({ force: true });
    await expect(popover).toBeHidden();

    // Entering Focus Mode hides the Layers control
    await page.getByRole('button', { name: 'Enter Focus mode' }).click();
    await expect(page.locator('.layers-control')).toBeHidden();
    await expect(page.locator('.focus-mode-transition-overlay')).toBeHidden({ timeout: 10_000 });

    // Exiting Focus Mode restores it with persisted badge
    await page.getByRole('button', { name: 'Exit Focus mode' }).click();
    await expect(layersBtn).toBeVisible();
    await expect(layersBtn.locator('.layers-toggle-btn__badge')).toHaveText('2');
  });
});
