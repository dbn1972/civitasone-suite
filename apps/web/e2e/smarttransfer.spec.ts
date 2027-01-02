import { test, expect } from '@playwright/test';
import { authenticate } from './helpers/auth';

// SmartTransfer screens are reachable by direct URL (nav/tile wiring is a separate integrator step).
test.describe('SmartTransfer', () => {
  test.beforeEach(async ({ page }) => {
    await authenticate(page);
  });

  test('hub links to each area', async ({ page }) => {
    await page.goto('/smarttransfer');
    await expect(page.locator('#page-heading')).toContainText('SmartTransfer');
    await expect(page.getByRole('main').getByRole('link', { name: 'Transfer cycles' })).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: 'Transfer orders' })).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: 'Appeals' })).toBeVisible();
  });

  for (const [path, heading] of [
    ['/smarttransfer/cycles', 'Transfer cycles'],
    ['/smarttransfer/requests', 'Transfer requests'],
    ['/smarttransfer/orders', 'Transfer orders'],
    ['/smarttransfer/relieving', 'Relieving records'],
    ['/smarttransfer/joining', 'Joining records'],
    ['/smarttransfer/preferences', 'Post preferences'],
    ['/smarttransfer/runs', 'Allocation runs'],
    ['/smarttransfer/appeals', 'Appeals'],
  ] as const) {
    test(`${path} renders a list or an honest load state`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('#page-heading')).toContainText(heading);
    });
  }

  test('new cycle form validates before sending', async ({ page }) => {
    await page.goto('/smarttransfer/cycles');
    await page.getByRole('button', { name: 'New cycle' }).click();
    await page.getByRole('button', { name: 'Create cycle' }).click();
    await expect(page.getByText('Enter a cycle name.')).toBeVisible();
  });

  test('new request form opens', async ({ page }) => {
    await page.goto('/smarttransfer/requests/new');
    await expect(page.locator('#page-heading')).toContainText('New transfer request');
    await expect(page.getByRole('button', { name: 'Create request' })).toBeVisible();
  });
});
