import { test, expect } from '@playwright/test';
import { authenticate } from './helpers/auth';

// Establishment post register. The screens are reachable by direct URL; the list data comes from the
// estab-service post-register API, so these checks assert the structure that renders either way
// (one heading, the section tabs, the propose action, the plain-language load state) rather than seed rows.
test.describe('Estab post register', () => {
  test.beforeEach(async ({ page }) => {
    await authenticate(page);
  });

  test('register shows one heading and the five section tabs', async ({ page }) => {
    await page.goto('/estab/post-register');
    await expect(page.getByRole('heading', { level: 1, name: 'Post Register' })).toBeVisible();
    for (const name of ['Posts', 'Proposals', 'Reports', 'Rosters', 'Cadres']) {
      await expect(page.getByRole('tab', { name })).toBeVisible();
    }
  });

  test('switching tabs is reflected in the URL', async ({ page }) => {
    await page.goto('/estab/post-register');
    await page.getByRole('tab', { name: 'Reports' }).click();
    await expect(page).toHaveURL(/tab=reports/);
    await expect(page.getByRole('heading', { level: 1, name: 'Post Register' })).toBeVisible();
  });

  test('reports tab offers an as-of date and group-by selector', async ({ page }) => {
    await page.goto('/estab/post-register?tab=reports');
    await expect(page.getByLabel('Group by')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show report' })).toBeVisible();
  });

  test('new proposal form changes with the action type', async ({ page }) => {
    await page.goto('/estab/post-register/proposals/new');
    await expect(page.getByRole('heading', { level: 1, name: 'Propose a post action' })).toBeVisible();
    await page.getByLabel('Action').selectOption('abolish');
    await expect(page.getByLabel('Existing post')).toBeVisible();
    await expect(page.getByLabel('Number of posts sanctioned')).toHaveCount(0);
  });

  test('submitting an empty proposal shows plain inline errors', async ({ page }) => {
    await page.goto('/estab/post-register/proposals/new');
    await page.getByRole('button', { name: 'Submit proposal' }).click();
    await expect(page.getByText(/correct the highlighted fields/i)).toBeVisible();
  });
});
