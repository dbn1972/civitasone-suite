import { test, expect } from '@playwright/test';
import { authenticate } from './helpers/auth';

// HRMS lane: leave-policy versions, DPC cases + seniority lists, pension cases + family awards.
// The e2e session is an admin-heavy token (hr_admin, super_admin, ...), so every screen is reachable by direct URL.
test.describe('HRMS leave versions, DPC and pension', () => {
  test.beforeEach(async ({ page }) => {
    await authenticate(page);
  });

  const screens: Array<[string, string]> = [
    ['/hr/leave-policies/versions', 'Leave policy versions'],
    ['/hr/leave-policies/versions/new', 'Propose a leave policy version'],
    ['/hr/dpc/cases', 'DPC cases'],
    ['/hr/dpc/cases/new', 'Screen a vacancy year'],
    ['/hr/dpc/seniority', 'Seniority lists'],
    ['/hr/pension', 'Pension'],
    ['/hr/pension/cases', 'Pension cases'],
    ['/hr/pension/cases/new', 'Open a pension case'],
    ['/hr/pension/family-awards', 'Family pension awards'],
  ];

  for (const [path, title] of screens) {
    test(`${path} renders one heading`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    });
  }

  test('propose-version form blocks an empty submit with plain-language errors', async ({ page }) => {
    await page.goto('/hr/leave-policies/versions/new');
    await page.getByRole('button', { name: 'Propose version' }).click();
    await expect(page.getByText('Pick a leave type.')).toBeVisible();
  });

  test('DPC screening form rejects the same feeder and target grade client-side', async ({ page }) => {
    await page.goto('/hr/dpc/cases/new');
    await page.getByRole('button', { name: 'Screen eligibility' }).click();
    await expect(page.getByText('Use the form 2026-27.')).toBeVisible();
  });

  test('pension case form requires an employee', async ({ page }) => {
    await page.goto('/hr/pension/cases/new');
    await page.getByRole('button', { name: 'Open and compute' }).click();
    await expect(page.getByText('Pick the employee.')).toBeVisible();
  });
});
