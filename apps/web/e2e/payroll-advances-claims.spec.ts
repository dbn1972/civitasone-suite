import { test, expect } from '@playwright/test';
import { authenticate } from './helpers/auth';

// Payroll government advances + employee claims (reachable by direct URL; the HR-hub tile is a later integrator step).
test.describe('Payroll — government advances', () => {
  test.beforeEach(async ({ page }) => {
    await authenticate(page);
  });

  test('list shows the heading, filter and primary actions', async ({ page }) => {
    await page.goto('/hr/payroll/govt-advances');
    await expect(page.getByRole('heading', { name: 'Government advances', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply filter' })).toBeVisible();
    await expect(page.locator('a[href="/hr/payroll/govt-advances/new"]').first()).toBeVisible();
  });

  test('apply form validates before sending anything', async ({ page }) => {
    await page.goto('/hr/payroll/govt-advances/new');
    await expect(page.getByRole('heading', { name: 'New government advance', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Submit request' }).click();
    await expect(page.getByText(/Enter the amount in rupees/)).toBeVisible();
  });

  test('advance types admin screen loads', async ({ page }) => {
    await page.goto('/hr/payroll/govt-advances/types');
    await expect(page.getByRole('heading', { name: 'Advance types', level: 1 })).toBeVisible();
  });

  test('recoveries-by-month screen loads with a month picker', async ({ page }) => {
    await page.goto('/hr/payroll/govt-advances/recoveries');
    await expect(page.getByRole('heading', { name: 'Advance recoveries by month', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show recoveries' })).toBeVisible();
  });
});

test.describe('Payroll — employee claims', () => {
  test.beforeEach(async ({ page }) => {
    await authenticate(page);
  });

  test('list shows the heading and both filters', async ({ page }) => {
    await page.goto('/hr/payroll/claims');
    await expect(page.getByRole('heading', { name: 'Employee claims', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply filters' })).toBeVisible();
  });

  test('submit form offers the four claim types and the live preview panel', async ({ page }) => {
    await page.goto('/hr/payroll/claims/new');
    await expect(page.getByRole('heading', { name: 'New claim', level: 1 })).toBeVisible();
    for (const name of ['Leave travel (LTC)', 'Medical', "Children's education (CEA)", 'Tour (TA/DA)']) {
      await expect(page.getByRole('tab', { name })).toBeVisible();
    }
    await expect(page.getByText('Entitlement preview')).toBeVisible();
    await page.getByRole('tab', { name: 'Medical' }).click();
    await expect(page.getByLabel(/Hospital or clinic/)).toBeVisible();
    await page.getByRole('button', { name: 'Submit claim' }).click();
    await expect(page.getByText(/missing or need a correction/)).toBeVisible();
  });

  test('entitlement rules admin screen loads', async ({ page }) => {
    await page.goto('/hr/payroll/claims/rules');
    await expect(page.getByRole('heading', { name: 'Claim entitlement rules', level: 1 })).toBeVisible();
  });
});
