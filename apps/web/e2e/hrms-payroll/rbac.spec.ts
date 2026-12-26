/**
 * E2E: Role-Based Access Control - HR Admin, Employee, Manager, Payroll Officer
 *
 * Each role runs with a session token carrying ONLY that role (authenticateAsRoles in
 * ../helpers/auth.ts), not the shared admin TEST_TOKEN. Assertions are the app's real page gates
 * (hr/layout.tsx, employees, leave, payroll, salary-slips): positive where the role may enter,
 * "Access restricted" / absent links / redirect where it may not. Access decisions come from the
 * session roles; the page.route stubs below only supply browser-side data.
 */
import { test, expect, type Page } from '@playwright/test';
import { authenticateAsRoles } from '../helpers/auth';
import * as fixtures from './fixtures';

/**
 * Per-role sessions. The web app decodes the JWT `roles` claim (no signature check) and every
 * page gate reads it via getSessionRoles(); the mock gateway only needs a Bearer header. So each
 * role below gets a cookie carrying ONLY that role - not the shared admin TEST_TOKEN - and the
 * assertions are the app's real gates (hr/layout.tsx HR_ROLES, employees/page.tsx
 * EMPLOYEE_DIRECTORY_VIEW_ROLES, leave/page.tsx isAdminOrManager, payroll/page.tsx
 * PAYROLL_RUN_READER_ROLES, salary-slips/page.tsx SALARY_ADMIN_ROLES).
 */
const ROLES = {
  hr_admin: { roles: ['hr_admin'], sub: 'e2e-hr-admin' },
  employee: { roles: ['employee'], sub: 'e2e-employee' },
  manager: { roles: ['manager'], sub: 'e2e-manager' },
  payroll_officer: { roles: ['payroll_officer'], sub: 'e2e-payroll-officer' },
  // Holds no HR role at all: hr/layout.tsx must bounce it out of /hr.
  outsider: { roles: ['audit_officer'], sub: 'e2e-outsider' },
} as const;

async function setupWithRole(page: Page, role: keyof typeof ROLES): Promise<void> {
  await authenticateAsRoles(page, [...ROLES[role].roles], ROLES[role].sub);
  // Browser-side data stubs only. Page data is fetched server-side from the mock gateway, so
  // access decisions here come from the session roles, never from these stubs.
  await page.route('**/api/v1/hrms/dashboard', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixtures.hrDashboard) }),
  );
}

const accessRestricted = (page: Page) => page.getByRole('heading', { name: /access restricted/i });
const approvalsLink = (page: Page) => page.locator('#main').getByRole('link', { name: /approval/i });

test.describe('RBAC — HR Admin', () => {
  test.beforeEach(async ({ page }) => {
    await setupWithRole(page, 'hr_admin');
  });

  test('can access employee list with all employees', async ({ page }) => {
    await page.goto('/hr/employees');
    await expect(accessRestricted(page)).toHaveCount(0);
    await expect(page.locator('tbody tr').first()).toBeVisible();
  });

  test('can access leave management and sees the Approvals action', async ({ page }) => {
    await page.goto('/hr/leave');
    await expect(page.locator('#page-heading:visible')).toBeVisible();
    // Scope to <main>: the sidebar's "Approvals" / "Leave approvals" entries also match.
    await expect(approvalsLink(page)).toBeVisible();
  });

  test('can access attendance', async ({ page }) => {
    await page.goto('/hr/attendance');
    await expect(page.locator('#page-heading:visible')).toBeVisible();
  });

  test('can access payroll runs (not access-restricted)', async ({ page }) => {
    await page.goto('/hr/payroll');
    await expect(page.locator('#page-heading:visible')).toBeVisible();
    await expect(accessRestricted(page)).toHaveCount(0);
    await expect(page.locator('tbody tr').first()).toBeVisible();
  });

  test('can access salary slips (not access-restricted)', async ({ page }) => {
    await page.goto('/hr/payroll/salary-slips');
    await expect(page.locator('#page-heading:visible')).toBeVisible();
    await expect(accessRestricted(page)).toHaveCount(0);
  });

  test('dashboard shows full metrics', async ({ page }) => {
    await page.goto('/hr/dashboard');
    await expect(page.getByText(/headcount|head.*count/i).first()).toBeVisible();
  });
});

test.describe('RBAC — Employee (Self-Service)', () => {
  test.beforeEach(async ({ page }) => {
    await setupWithRole(page, 'employee');
  });

  test('is denied the employee directory', async ({ page }) => {
    await page.goto('/hr/employees');
    await expect(accessRestricted(page)).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(0);
  });

  test('can access leave but gets no Approvals action', async ({ page }) => {
    await page.goto('/hr/leave');
    await expect(page.locator('#page-heading:visible')).toBeVisible();
    await expect(accessRestricted(page)).toHaveCount(0);
    await expect(approvalsLink(page)).toHaveCount(0);
  });

  test('is denied payroll runs', async ({ page }) => {
    await page.goto('/hr/payroll');
    await expect(accessRestricted(page)).toBeVisible();
  });

  test('is denied per-employee salary slips', async ({ page }) => {
    await page.goto('/hr/payroll/salary-slips');
    await expect(accessRestricted(page)).toBeVisible();
  });
});

test.describe('RBAC — Manager', () => {
  test.beforeEach(async ({ page }) => {
    await setupWithRole(page, 'manager');
  });

  test('manager can view the employee directory', async ({ page }) => {
    await page.goto('/hr/employees');
    await expect(page.locator('#page-heading:visible')).toBeVisible();
    await expect(accessRestricted(page)).toHaveCount(0);
  });

  test('can access leave approvals', async ({ page }) => {
    await page.goto('/hr/leave');
    // In-page Approvals link renders for managers (isAdminOrManager in hr/leave/page.tsx).
    await expect(approvalsLink(page)).toBeVisible();
  });

  test('can view team attendance', async ({ page }) => {
    await page.goto('/hr/attendance');
    await expect(page.locator('#page-heading:visible')).toBeVisible();
  });

  test('is denied payroll runs', async ({ page }) => {
    await page.goto('/hr/payroll');
    await expect(accessRestricted(page)).toBeVisible();
  });
});

test.describe('RBAC — Payroll Officer', () => {
  test.beforeEach(async ({ page }) => {
    await setupWithRole(page, 'payroll_officer');
  });

  test('can access payroll runs', async ({ page }) => {
    await page.goto('/hr/payroll');
    await expect(page.locator('#page-heading:visible')).toBeVisible();
    await expect(accessRestricted(page)).toHaveCount(0);
    await expect(page.locator('tbody tr').first()).toBeVisible();
  });

  test('can view salary slips', async ({ page }) => {
    await page.route('**/api/v1/payroll/salary-slips*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixtures.salarySlips) }),
    );
    await page.goto('/hr/payroll/salary-slips');
    await expect(page.locator('#page-heading:visible')).toBeVisible();
    await expect(accessRestricted(page)).toHaveCount(0);
  });

  test('gets no leave Approvals action (HR staff / manager only)', async ({ page }) => {
    await page.goto('/hr/leave');
    await expect(page.locator('#page-heading:visible')).toBeVisible();
    await expect(approvalsLink(page)).toHaveCount(0);
  });
});

test.describe('RBAC — role outside HR', () => {
  test('is redirected out of /hr by the layout guard', async ({ page }) => {
    await setupWithRole(page, 'outsider');
    await page.goto('/hr/payroll');
    await expect(page).not.toHaveURL(/\/hr(\/|$)/);
  });
});
