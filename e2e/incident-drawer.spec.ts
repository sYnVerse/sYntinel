import { expect, test } from '@playwright/test';
import { NORMAL_OUTAGES, setupAppRoutes } from './fixtures';

test.describe('Incident detail drawer and shareable URL state', () => {
  test('opens incident drawer with metadata, components, timeline, and syncs ?service= and ?status= across reload', async ({
    page,
  }) => {
    const startedAt = Date.now() - 2 * 60 * 60_000;
    const enriched = NORMAL_OUTAGES.map((o) =>
      o.id === 'simulated-aws-us-east'
        ? {
            ...o,
            region: 'US East (N. Virginia)',
            startedAt,
            affectedComponents: ['EC2', 'EBS'],
            incidentUpdates: [
              {
                status: 'investigating',
                body: 'Engineers are investigating elevated API error rates.',
                timestamp: startedAt + 60_000,
              },
            ],
          }
        : o,
    );

    await setupAppRoutes(page, { outages: enriched });
    await page.goto('/?service=simulated-aws-us-east&status=down');

    const dialog = page.getByRole('dialog', { name: 'Outage details' });
    await expect(dialog.locator('.title')).toHaveText('AWS us-east-1');
    await expect(dialog.getByTestId('incident-region')).toHaveText('US East (N. Virginia)');
    await expect(dialog.getByTestId('incident-elapsed')).toContainText('2h');
    await expect(dialog.getByTestId('incident-affected-components')).toContainText('EC2');
    await expect(dialog.getByTestId('incident-affected-components')).toContainText('EBS');
    await expect(dialog.getByTestId('incident-timeline-updates')).toContainText(
      'Engineers are investigating elevated API error rates.',
    );

    // Status filter restored from ?status=down -> only 1 service shown
    await expect(dialog.locator('.stream-browse-card')).toHaveCount(1);

    // Switch status filter to All -> syncs URL and clears ?status=
    await dialog.locator('[data-drawer-status="all"]').click();
    await expect(page).not.toHaveURL(/status=/);
    await expect(dialog.locator('.stream-browse-card')).toHaveCount(5);

    // Filter to degraded -> updates URL ?status=degraded
    await dialog.locator('[data-drawer-status="degraded"]').click();
    await expect(page).toHaveURL(/status=degraded/);
    await expect(page).toHaveURL(/service=simulated-aws-us-east/);
    await expect(dialog.locator('.stream-browse-card')).toHaveCount(2);

    // Reload restores both selected service and degraded filter
    await page.reload();
    await expect(dialog.locator('.title')).toHaveText('AWS us-east-1');
    await expect(dialog.locator('.stream-browse-card')).toHaveCount(2);
  });
});
