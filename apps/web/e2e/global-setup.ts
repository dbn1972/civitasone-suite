import http from 'node:http';
import type { FullConfig } from '@playwright/test';
import { SCENARIO_SUB_PREFIX } from './helpers/auth';

const PORT = 4001;

const PAGINATION = { hasMore: false, pageSize: 50 };

/** YYYY-MM-DD for N days from today, so date-sensitive fixtures never age into the past. */
function daysFromToday(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * ISO instant at noon IST, N IST-calendar days from today (IST). The approvals inbox counts
 * "Raised N days ago" / "Due in N days" in IST calendar days (inboxModel istDay), so seeds for those
 * are anchored on the IST day, not the runner's UTC date; otherwise a run after ~18:30 UTC is off by one.
 */
function istNoonFromToday(n: number): string {
  const DAY = 86_400_000;
  const IST = 5.5 * 3_600_000;
  const istToday = Math.floor((Date.now() + IST) / DAY);
  return new Date((istToday + n) * DAY + 12 * 3_600_000 - IST).toISOString();
}

// Fixtures keyed by path (query strings stripped at request time)
const FIXTURES: Record<string, unknown> = {
  // Audit trail — auditEventsListSchema expects array of auditEventApiSchema objects
  '/api/audit/events': [
    {
      id: 'a0000000-0000-0000-0000-000000000001',
      tenantId: 'a0000000-0000-0000-0000-000000000002',
      type: 'user.login',
      actor: { email: 'admin@example.com', name: 'Admin' },
      target: null,
      payload: {},
      severity: 'info',
      occurredAt: '2024-01-01T00:00:00Z',
    },
  ],

  // Finance — chart of accounts has no responseSchema, just mapAccounts
  '/api/v1/finance/accounts': {
    data: [
      { code: '1001', name: 'Cash', type: 'asset', currency: 'INR', balanceDisplay: '5,000', status: 'active' },
      { code: '2001', name: 'Accounts Payable', type: 'liability', currency: 'INR', balanceDisplay: '2,000', status: 'active' },
    ],
  },

  // Finance payments — paymentsListSchema = paginatedSchema(paymentSummarySchema)
  '/api/v1/finance/payments': {
    data: [{ referenceId: 'PAY-001', beneficiary: 'Tech Supplies Ltd', amountDisplay: '10,000', status: 'Queued' }],
    pagination: PAGINATION,
  },

  // Finance GL journals
  '/api/v1/finance/journals': [],

  '/api/v1/finance/dashboard': {
    budgetUtilisationPct: 75,
    pendingSanctions: 3,
    paymentsThisMonth: 12,
    totalExpenditure: 500000,
  },

  '/api/v1/finance/budgets': [],
  '/api/v1/finance/sanctions': [],
  '/api/v1/finance/bills': [],
  '/api/v1/finance/advances': [],
  '/api/v1/finance/statements': [],
  '/api/v1/finance/utilization-certificates': [],

  // HRMS Finance — HRMS-facing routes (S17 E2E fixtures)
  // Travel claims: Level 5 employee with AC-III fare — entitlement must resolve to Sleeper
  '/api/v1/finance/travel-claims': [
    {
      id: 'tc-e2e-001',
      employee: { name: 'Suresh Nair', employeeNo: 'EMP-L5-001', payLevel: 5 },
      from: 'Delhi',
      to: 'Mumbai',
      departureDate: '2026-08-01',
      returnDate: '2026-08-03',
      purpose: 'Official Inspection',
      fareClass: 'AC-III',
      fareAmountMinor: 120000,
      daAmountMinor: 50000,
      hotelAmountMinor: 80000,
      hotelNights: 2,
      totalAmountMinor: 250000,
      auditStatus: 'Pending',
    },
  ],
  // Medical claims: CGHS/CS(MA) outdoor claim
  '/api/v1/finance/medical-claims': [
    {
      id: 'mc-e2e-001',
      employee: { name: 'Kavita Sharma', employeeNo: 'EMP-M-001' },
      treatmentDate: '2026-07-15',
      hospital: 'CGHS Dispensary, New Delhi',
      diagnosis: 'Upper Respiratory Infection',
      claimType: 'Outdoor',
      amountMinor: 50000,
      cghsWard: 'General',
      referralStatus: 'Not Required',
      status: 'Pending',
    },
  ],

  // REL-023: these 5 HRMS-facing benefit routes moved from /finance/* to
  // /hr/* (see the finance/{advances,travel,medical,expenses,loans}/page.tsx
  // redirect stubs -- "called finance-service routes that 404, superseded by
  // the working hrms equivalent"), but no mock-gateway fixture was ever added
  // for the NEW api paths these pages actually call (each is a fresh
  // endpoint, not a rename of the /api/v1/finance/* ones above) -- every one
  // of the 5 pages was silently rendering its empty state. Same scenarios as
  // the /api/v1/finance/* fixtures above, reshaped to match each page's own
  // mapper (mapAdvances.ts / page.tsx inline mappers).
  '/api/v1/hrms/salary-advances': [
    {
      id: 'sa-e2e-001',
      employeeId: 'EMP-001',
      employee: { name: 'Ravi Kumar', employeeNo: 'EMP-001' },
      amountMinor: 5000000,
      purpose: 'Medical emergency',
      recoveryMonths: 6,
      recoveredMinor: 1000000,
      requestDate: '2026-08-01',
      status: 'approved',
    },
  ],
  '/api/v1/hrms/travel-requests': {
    data: [
      {
        id: 'tr-e2e-001',
        purpose: 'Official Inspection',
        destination: 'Mumbai',
        from_date: '2026-08-01',
        to_date: '2026-08-03',
        mode: 'Air',
        status: 'approved',
      },
    ],
  },
  '/api/v1/hrms/medical/claims': [
    {
      id: 'mc-e2e-001',
      employee_id: 'EMP-M-001',
      claim_type: 'Outdoor',
      amount_minor: 50000,
      hospital_name: 'CGHS Dispensary, New Delhi',
      diagnosis: 'Upper Respiratory Infection',
      status: 'pending',
      created_at: '2026-07-15T00:00:00Z',
    },
  ],
  '/api/v1/hrms/expenses': [
    {
      id: 'exp-e2e-001',
      category: 'Office Supplies',
      amount: 500000,
      description: 'Stationery for Q3',
      date: '2026-08-01',
      status: 'pending',
      created_at: '2026-08-01T00:00:00Z',
    },
  ],
  '/api/v1/hrms/loans': [
    {
      id: 'loan-e2e-001',
      employeeId: 'EMP-HBA-001',
      employeeName: 'Vikram Mehta',
      department: 'Roads & Transport',
      loanType: 'House Building Advance (HBA)',
      sanctionedAmountMinor: 250000000,
      emiMinor: 2500000,
      outstandingMinor: 180000000,
      totalEmis: 120,
      emisPaid: 24,
      status: 'active',
    },
  ],

  // HR employees — employeesListSchema = paginatedSchema(employeeSummarySchema)
  '/api/v1/hrms/employees': {
    data: [
      // REL-023: employeeNo was missing entirely -- DataTable.tsx only wraps
      // column 0 (employeeNo) in the row's clickable <a>, so with no value
      // to render that anchor had zero content and zero size ("hidden" to
      // Playwright, even though its aria-label -- built from
      // identifyingColumnKey="name" -- correctly said "Open Ravi Kumar").
      { id: 'EMP-001', employeeNo: 'EMP-001', name: 'Ravi Kumar', department: 'IT', status: 'Active' },
      { id: 'EMP-002', employeeNo: 'EMP-002', name: 'Priya Singh', department: 'Finance', status: 'Active' },
    ],
    pagination: PAGINATION,
  },

  '/api/v1/hrms/leave-applications': { data: [] },
  // REL-010: was `[]` — every /hr/leave E2E run always hit the DataTable's
  // empty state, whose "View approvals" action then duplicated the page
  // header's own "Approvals" link (both getByRole('link', {name:/approval/i}))
  // -- a strict-mode violation that looked like a rendering bug but was really
  // this fixture never having been populated. Shape matches
  // LeaveRequestDetailSchema (packages/schemas/src/web.ts) -- `appliedAt` is
  // required there, which the old empty array trivially satisfied and this
  // one must not skip.
  '/api/v1/hrms/leave-requests': [
    { id: 'lr-e2e-001', employeeId: 'emp-001', employeeName: 'Ravi Kumar', leaveType: 'Casual Leave', fromDate: '2024-07-15', toDate: '2024-07-16', days: 2, status: 'approved', reason: 'Personal work', appliedAt: '2024-07-10T09:00:00Z' },
    { id: 'lr-e2e-002', employeeId: 'emp-002', employeeName: 'Priya Singh', leaveType: 'Earned Leave', fromDate: '2024-08-01', toDate: '2024-08-05', days: 5, status: 'pending', reason: 'Family vacation', appliedAt: '2024-07-20T09:00:00Z' },
  ],
  '/api/v1/hrms/attendance/summary': { data: [] },
  '/api/v1/hrms/attendance': [
    { id: 'att-001', employeeId: 'emp-001', employeeName: 'Ravi Kumar', date: '2024-07-15', status: 'present', department: 'IT', checkIn: '09:00', checkOut: '18:00', hoursWorked: 9 },
    { id: 'att-002', employeeId: 'emp-002', employeeName: 'Priya Singh', date: '2024-07-15', status: 'present', department: 'Finance', checkIn: '09:15', checkOut: '17:45', hoursWorked: 8.5 },
    { id: 'att-003', employeeId: 'emp-003', employeeName: 'Ankit Verma', date: '2024-07-15', status: 'absent', department: 'HR', hoursWorked: 0 },
    { id: 'att-004', employeeId: 'emp-004', employeeName: 'Meera Patel', date: '2024-07-15', status: 'on_leave', department: 'Legal', hoursWorked: 0 },
  ],
  '/api/v1/hrms/attendance/regularisations': [
    { id: 'reg-001', employeeId: 'emp-003', employeeName: 'Ankit Verma', date: '2024-07-10', requestedStatus: 'present', reason: 'Was on field duty', requestedAt: '2024-07-11T09:00:00Z', status: 'pending' },
  ],
  '/api/v1/hrms/dashboard': { headcount: 2, attendanceTodayPct: 95, pendingLeaves: 0, payrollDue: 0 },
  // REL-010: was `[]`. hr/recruitment/page.tsx (a server component; page.route()
  // in the per-test spec files never reaches its SSR fetch) always saw an empty
  // list, so the openings table's EmptyState rendered instead of real rows --
  // "displays job openings table" found no <tbody tr>, and its message text
  // ("...appear here once published.") duplicated the "Published (Public)"
  // stat label for getByText(/published/i). `status` here matches the raw
  // values apps/web/e2e/hrms-payroll/fixtures.ts already used for this
  // module's other (browser-fetch) tests -- kept in step, not renamed.
  '/api/v1/hrms/job-openings': [
    { id: 'job-e2e-001', jobTitle: 'Senior Software Engineer', department: 'IT', vacancies: 3, status: 'published', applicationsReceived: 28, postedDate: '2024-07-01', applicationDeadline: '2024-08-31' },
    { id: 'job-e2e-002', jobTitle: 'Accounts Officer', department: 'Finance', vacancies: 1, status: 'open', applicationsReceived: 15, postedDate: '2024-07-10', applicationDeadline: '2024-08-15' },
  ],
  '/api/v1/hrms/appraisals': [],
  // REL-023: missing entirely -- /hr/workforce/wfh always rendered its
  // DataTable's EmptyState (no columnheaders at all in that state).
  '/api/v1/hrms/wfh-requests': [
    { id: 'wfh-e2e-001', employeeId: 'EMP-0001', employeeName: 'Kavita Sharma', department: 'Finance',
      fromDate: '2026-09-15', toDate: '2026-09-16', days: '2', reason: 'Childcare', status: 'approved' },
    { id: 'wfh-e2e-002', employeeId: 'EMP-0002', employeeName: 'Rohit Verma', department: 'IT',
      fromDate: '2026-09-20', toDate: '2026-09-20', days: '1', reason: 'Medical follow-up', status: 'pending' },
  ],
  // REL-023: missing entirely -- /hr/workforce/overtime rendered EmptyState,
  // whose own "+ New Request" CTA duplicates the PageHeader's "+ New Request"
  // link (the exact REL-010 duplicate-CTA pattern), and the empty-state h4
  // "No overtime requests yet" collides with the page's own h1 under a
  // substring-matching getByRole('heading', {name:'Overtime Requests'}).
  // Envelope is { data: [...] } -- this loader has no bare-array fallback.
  '/api/v1/hrms/overtime-requests': {
    data: [
      { id: 'ot-e2e-001', employeeId: 'EMP-0003', requestDate: '2026-09-10', hoursRequested: '3.5',
        reason: 'Month-end closing', status: 'pending', approvedBy: null, approvedAt: null },
      { id: 'ot-e2e-002', employeeId: 'EMP-0004', requestDate: '2026-09-08', hoursRequested: '2',
        reason: 'Server migration window', status: 'approved', approvedBy: 'EMP-0010', approvedAt: '2026-09-09' },
    ],
  },
  // REL-023: missing entirely -- /hr/workforce/staffing-plan only renders its
  // role="region" aria-label="Staffing plan table" wrapper (and the real
  // <table>) when items.length > 0; with no fixture it fell back to a plain
  // DataTable empty state instead, so the test's region locator never matched.
  '/api/v1/hrms/staffing-plan': [
    { id: 'sp-e2e-001', department: 'Finance', cadre: 'Group A', sanctionedPosts: 40, filled: 34, vacant: 6,
      fillPercentage: 85, lastReview: '2026-06-30', status: 'active' },
    { id: 'sp-e2e-002', department: 'IT', cadre: 'Group B', sanctionedPosts: 20, filled: 12, vacant: 8,
      fillPercentage: 60, lastReview: '2026-06-30', status: 'active' },
  ],
  // REL-023: missing entirely. Note this is intentionally a *test fixture*,
  // not a production fallback -- COMP-004 (see hr/shifts/page.tsx) deliberately
  // removed a hardcoded GOVT_SHIFTS fallback the app used to fabricate when the
  // real API returned zero rows; the E2E spec's "GoI standard shifts seeded"
  // comment predates that removal and needs its own mock-gateway data now.
  '/api/v1/hrms/shifts': [
    { id: 'shift-e2e-001', name: 'General Duty', startTime: '09:00', endTime: '17:30', breakMinutes: 30,
      workingMinutes: 480, applicableTo: 'All Departments', status: 'active' },
    { id: 'shift-e2e-002', name: 'Morning Shift', startTime: '06:00', endTime: '14:00', breakMinutes: 30,
      workingMinutes: 450, applicableTo: 'Security, Facilities', status: 'active' },
  ],
  '/api/v1/hrms/training-programs': [],
  // REL-023: was `[]` -- no fixture at all meant OrgChartClient always
  // rendered zero <li role="treeitem">, failing every org-chart E2E
  // assertion (tree renders, keyboard nav) regardless of the page's own
  // logic. Nested tree matching OrgChartNode { id, name, designation,
  // department, reportsTo, children }.
  '/api/v1/hrms/org-chart': [
    {
      id: 'oc-001', name: 'Ananya Krishnan', designation: 'Secretary', department: 'Administration', reportsTo: null,
      children: [
        {
          id: 'oc-002', name: 'Vikram Seth', designation: 'Joint Secretary', department: 'Finance', reportsTo: 'oc-001',
          children: [
            { id: 'oc-003', name: 'Priya Menon', designation: 'Deputy Secretary', department: 'Finance', reportsTo: 'oc-002', children: [] },
          ],
        },
        {
          id: 'oc-004', name: 'Rajesh Nambiar', designation: 'Joint Secretary', department: 'IT', reportsTo: 'oc-001',
          children: [],
        },
      ],
    },
  ],
  // The list endpoint returns { data, meta } -- meta.counts feeds the stat tiles, the status tabs and
  // the overdue alert banner (a bare array leaves every count at 0, so the banner never rendered).
  '/api/v1/hrms/onboarding': {
    data: [
        { id: 'ob-001', employee: 'Sunita Rao', department: 'Finance', joiningDate: '2026-08-11',
          reportingManager: 'CFO Mahesh Iyer', officeLocation: 'Block C, Udyog Bhavan, New Delhi - 110 001',
          stepsCompleted: 2, totalSteps: 5, overdue: 0, progress: '40', status: 'in_progress',
          checklist: [
            { id: 'docs', label: 'Documents Submitted', status: 'completed', dueDay: 1 },
            { id: 'id-card', label: 'ID Card Issued', status: 'completed', dueDay: 3 },
            { id: 'workstation', label: 'Workstation Assigned', status: 'in_progress', dueDay: 3 },
            { id: 'it-access', label: 'IT Access Created', status: 'pending', dueDay: 7 },
            { id: 'induction', label: 'Induction Completed', status: 'pending', dueDay: 7 },
          ],
          documents: [
            { id: 'doc-appt', name: 'Appointment Letter', required: true, status: 'verified', category: 'document' },
            { id: 'doc-id', name: 'Government ID Proof', required: true, status: 'uploaded', category: 'document' },
            { id: 'doc-address', name: 'Address Proof', required: true, status: 'pending', category: 'document' },
            { id: 'doc-education', name: 'Education Certificate', required: true, status: 'pending', category: 'document' },
            { id: 'doc-pan', name: 'PAN Card', required: true, status: 'uploaded', category: 'document' },
            { id: 'doc-bank', name: 'Bank Account Details', required: true, status: 'pending', category: 'document' },
          ],
          tasks: [
            { id: 't1', title: 'Complete document submission', milestoneDay: 1, status: 'completed' },
            { id: 't2', title: 'Collect ID card', milestoneDay: 3, status: 'completed' },
            { id: 't3', title: 'Workstation setup', milestoneDay: 3, status: 'in_progress' },
            { id: 't4', title: 'IT access & VPN setup', milestoneDay: 7, status: 'pending' },
            { id: 't5', title: 'HR induction session', milestoneDay: 7, status: 'pending' },
            { id: 't6', title: 'Probation review meeting', milestoneDay: 30, status: 'pending' },
          ],
        },
        { id: 'ob-002', employee: 'Rajesh Nambiar', department: 'IT', joiningDate: '2026-08-01',
          reportingManager: 'Director IT', officeLocation: 'Block A, Electronics Niketan, CGO Complex, New Delhi - 110 003',
          stepsCompleted: 1, totalSteps: 5, overdue: 2, progress: '20', status: 'overdue',
          checklist: [
            { id: 'docs', label: 'Documents Submitted', status: 'completed', dueDay: 1 },
            { id: 'id-card', label: 'ID Card Issued', status: 'overdue', dueDay: 3 },
            { id: 'workstation', label: 'Workstation Assigned', status: 'overdue', dueDay: 3 },
            { id: 'it-access', label: 'IT Access Created', status: 'pending', dueDay: 7 },
            { id: 'induction', label: 'Induction Completed', status: 'pending', dueDay: 7 },
          ],
          documents: [
            { id: 'doc-appt', name: 'Appointment Letter', required: true, status: 'verified', category: 'document' },
            { id: 'doc-id', name: 'Government ID Proof', required: true, status: 'pending', category: 'document' },
            { id: 'doc-address', name: 'Address Proof', required: true, status: 'pending', category: 'document' },
            { id: 'doc-education', name: 'Education Certificate', required: true, status: 'pending', category: 'document' },
            { id: 'doc-pan', name: 'PAN Card', required: true, status: 'pending', category: 'document' },
            { id: 'doc-bank', name: 'Bank Account Details', required: true, status: 'pending', category: 'document' },
          ],
          tasks: [
            { id: 't1', title: 'Complete document submission', milestoneDay: 1, status: 'completed' },
            { id: 't2', title: 'Collect ID card', milestoneDay: 3, status: 'overdue' },
            { id: 't3', title: 'Workstation setup', milestoneDay: 3, status: 'overdue' },
            { id: 't4', title: 'IT access & VPN setup', milestoneDay: 7, status: 'pending' },
            { id: 't5', title: 'HR induction session', milestoneDay: 7, status: 'pending' },
          ],
        },
      ],
    meta: { total: 2, limit: 50, offset: 0, counts: { total: 2, inProgress: 1, overdue: 1, completed: 0 } },
  },

  // COMP-015: hr/onboarding/[id]'s document checklist now fetches its own
  // employee-scoped endpoint (GET /v1/hrms/employees/:id/onboarding-documents)
  // instead of reading a `documents` field off the summary row above -- that
  // field (still present on the ob-001/ob-002 rows above) is now dead data,
  // kept only because page.tsx no longer reads it. Reusing the same doc-*
  // ids/statuses those dead fields already used, since onboarding-s12.spec.ts's
  // doc-card-doc-appt / doc-card-doc-address locators were written against
  // exactly that data and predate this endpoint split.
  '/api/v1/hrms/employees/ob-001/onboarding-documents': {
    data: [
      { docType: 'doc-appt', required: true, status: 'verified', receivedAt: '2026-08-12T00:00:00Z', verifiedBy: 'hr-e2e-fixture', verifiedAt: '2026-08-13T00:00:00Z' },
      { docType: 'doc-id', required: true, status: 'uploaded', receivedAt: '2026-08-12T00:00:00Z', verifiedBy: null, verifiedAt: null },
      { docType: 'doc-address', required: true, status: 'pending', receivedAt: null, verifiedBy: null, verifiedAt: null },
      { docType: 'doc-education', required: true, status: 'pending', receivedAt: null, verifiedBy: null, verifiedAt: null },
      { docType: 'doc-pan', required: true, status: 'uploaded', receivedAt: '2026-08-12T00:00:00Z', verifiedBy: null, verifiedAt: null },
      { docType: 'doc-bank', required: true, status: 'pending', receivedAt: null, verifiedBy: null, verifiedAt: null },
    ],
  },
  '/api/v1/hrms/employees/ob-002/onboarding-documents': {
    data: [
      { docType: 'doc-appt', required: true, status: 'verified', receivedAt: '2026-08-02T00:00:00Z', verifiedBy: 'hr-e2e-fixture', verifiedAt: '2026-08-03T00:00:00Z' },
      { docType: 'doc-id', required: true, status: 'pending', receivedAt: null, verifiedBy: null, verifiedAt: null },
      { docType: 'doc-address', required: true, status: 'pending', receivedAt: null, verifiedBy: null, verifiedAt: null },
      { docType: 'doc-education', required: true, status: 'pending', receivedAt: null, verifiedBy: null, verifiedAt: null },
      { docType: 'doc-pan', required: true, status: 'pending', receivedAt: null, verifiedBy: null, verifiedAt: null },
      { docType: 'doc-bank', required: true, status: 'pending', receivedAt: null, verifiedBy: null, verifiedAt: null },
    ],
  },

  // REL-023 tranche 5: page.tsx (hr/onboarding/[id]) builds BOTH the
  // checklist AND the task calendar from this one per-employee endpoint
  // (GET /v1/hrms/employees/:id/onboarding-tasks) -- there was no fixture
  // for it at all, so `fetchJson`'s [] default made checklist.length === 0
  // and the page always rendered its "No onboarding tasks set up yet"
  // EmptyState instead of the checklist/calendar grid, for every joinee.
  // Status is only ever 'pending'/'completed' here (matching the real
  // backend contract page.tsx documents) -- page.tsx's own deriveStatus()
  // computes "overdue" from dueByDay vs. today, never trust an "overdue"
  // written here.
  '/api/v1/hrms/employees/ob-001/onboarding-tasks': {
    data: [
      { id: 't1', title: 'Complete document submission', dueByDay: 1, status: 'completed' },
      { id: 'docs', title: 'Documents Submitted', dueByDay: 1, status: 'completed' },
      { id: 'id-card', title: 'ID Card Issued', dueByDay: 3, status: 'completed' },
      { id: 'workstation', title: 'Workstation Assigned', dueByDay: 3, status: 'pending' },
      { id: 'it-access', title: 'IT Access Created', dueByDay: 7, status: 'pending' },
    ],
  },
  '/api/v1/hrms/employees/ob-002/onboarding-tasks': {
    data: [
      { id: 't1', title: 'Complete document submission', dueByDay: 1, status: 'completed' },
      { id: 'docs', title: 'Documents Submitted', dueByDay: 1, status: 'completed' },
      { id: 'id-card', title: 'ID Card Issued', dueByDay: 3, status: 'pending' },
      { id: 'workstation', title: 'Workstation Assigned', dueByDay: 3, status: 'pending' },
      { id: 'it-access', title: 'IT Access Created', dueByDay: 7, status: 'pending' },
    ],
  },

  // REL-023: was `{ data: [] }` -- /hr/payroll (PayrollRunsList) always saw
  // zero runs, so "displays payroll runs table" found no <tbody tr> and
  // "shows correct run statuses" found no "draft" text ("paid" alone was a
  // false-positive pass -- it also occurs in the page's own "Employees Paid"
  // StatCard label, present regardless of run data). IDs match the two runs
  // the per-test page.route() fixtures (helpers.ts / fixtures.ts) and the
  // individual-run-detail tests already assume exist (`/hr/payroll/run-001`,
  // `/hr/payroll/run-003`) -- kept in step, not renamed.
  //
  // Bare array, NOT `{ data: [...] }`: getPayrollRunDetails() (loaders.ts)
  // validates the raw response against PayrollRunDetailListSchema =
  // z.array(...) *before* mapResponse ever runs (apiClient.ts's fetchJson
  // parses responseSchema against the untouched body) -- wrapping it would
  // fail that array schema outright and silently fall back to source:"error"
  // + empty, which is exactly what a `{ data: [] }` shape had been doing.
  '/api/v1/payroll/runs': [
    { id: 'run-001', runDate: '2024-07-31', payPeriod: '2024-07', employeeCount: 2, grossAmount: 150000, netAmount: 135000, deductions: 15000, grossMinor: '15000000', netMinor: '13500000', deductionsMinor: '1500000', status: 'paid' },
    { id: 'run-003', runDate: '2024-09-30', payPeriod: '2024-09', employeeCount: 2, grossAmount: 150000, netAmount: 135000, deductions: 15000, grossMinor: '15000000', netMinor: '13500000', deductionsMinor: '1500000', status: 'draft' },
  ],
  // REL-023: missing entirely -- /hr/payroll (create-run-form gating, via
  // getPayrollStructures()) and /hr/payroll/structures's own "Salary
  // Structure Cards" section both only render non-empty content when
  // structures.length > 0. Bare array for the same reason as payroll/runs
  // above -- PayrollStructureListSchema is z.array(...), and
  // getPayrollStructures() applies it before mapResponse runs (unlike
  // structures/page.tsx's own inline getData(), which has no responseSchema
  // and tolerates either shape -- this fixture now satisfies both callers).
  '/api/v1/payroll/structures': [
    { id: 'ps-e2e-001', name: 'Standard Pay Structure', isDefault: true, status: 'active' },
    { id: 'ps-e2e-002', name: 'Executive Pay Structure', isDefault: false, status: 'active' },
  ],
  '/api/v1/payroll/salary-slips': [],
  // REL-023: missing entirely -- hr/transfer/page.tsx fetches this exact
  // path server-side (note: distinct from /api/v1/hrms/transfers*, which
  // helpers.ts's page.route() mocks for OTHER, client-fetched consumers --
  // that mock never reaches this SSR page, same blast-radius shape as the
  // helpers/auth.ts finding in tranche 3). No fixture at all meant
  // TransferPage's `raw` was always `[]`, so "shows transfer order table"
  // found no <tbody tr>. Shape matches TransferRow (page.tsx's own inline
  // mapResponse degrades employeeId/fromDeptId/toDeptId if the friendlier
  // employee/fromOffice/toOffice fields are absent -- provided directly here).
  '/api/v1/hrms/lifecycle/transfers': [
    { id: 'tr-e2e-001', employeeId: 'emp-001', employee: 'Ravi Kumar', fromOffice: 'IT — HQ', toOffice: 'IT — Regional Office', effectiveDate: '2024-08-01', orderNo: 'TO/2024/001', status: 'order_issued' },
    { id: 'tr-e2e-002', employeeId: 'emp-002', employee: 'Priya Singh', fromOffice: 'Finance — HQ', toOffice: 'Finance — Branch', effectiveDate: '2024-07-15', relievedDate: '2024-07-14', orderNo: 'TO/2024/002', status: 'relieved' },
  ],

    // Procurement vendors — VendorDetailListSchema = z.array(VendorDetailSchema)
  '/api/v1/procurement/vendors': [
    {
      id: 'eeeeeeee-0001-0000-0000-000000000001',
      vendorCode: 'VEN-BEL-001',
      name: 'Bharat Electronics',
      gstin: '27AABCB1234F1Z5',
      category: 'Electronics',
      empanelmentStatus: 'empanelled',
      rating: 4.8,
      contactPerson: 'Suresh Babu',
    },
  ],

  '/api/v1/procurement/pos': { data: [] },
  '/api/v1/procurement/approvals': { data: [] },
  '/api/v1/procurement/dashboard': { pendingIndents: 0, activePOs: 0, grnsThisMonth: 0, contractRenewalsDue: 0 },
  // REL-010: was `[]`. procurement/indents/page.tsx only renders the
  // filterable DataTable (and its search/filter toolbar) when rows.length > 0;
  // an empty list renders EmptyState instead, so "list pages show search
  // toolbar" was looking for an input that was never in the DOM at all --
  // not a selector-naming problem on its own.
  '/api/v1/procurement/indents': [
    // estimatedAmount is minor units (paise, see lib/formatters.ts
    // formatMoney) -- chosen so its formatted rupee text never contains
    // "500", which "indents list loads without server error" greps for as a
    // stand-in for a leaked HTTP 500 (UX-003).
    { id: '11111111-0001-0000-0000-000000000001', indentNo: 'IND/2024/0001', requestedBy: 'Ravi Kumar', department: 'IT', itemCount: 3, estimatedAmount: 3200000, requestDate: '2024-07-01', requiredByDate: '2024-07-20', status: 'pending_approval' },
  ],
  '/api/v1/procurement/rfqs': [],
  // REL-010: was `[]`. procurement/grn/page.tsx follows the same
  // render-EmptyState-when-empty pattern as indents above; its EmptyState
  // repeats the header's "+ New GRN" CTA verbatim, which is how "GRN page
  // loads without error" hit a strict-mode "resolved to 2 elements" — both
  // links are real, both go to the same place, and the underlying cause was
  // this list never having a row to end that empty state.
  '/api/v1/procurement/grns': [
    { id: '11111111-0002-0000-0000-000000000005', grnNo: 'GRN/2024/0005', poRef: 'PO-2024-001', vendor: 'Bharat Electronics', receivedDate: '2024-08-05', itemCount: 2, totalValue: 450000, status: 'accepted', threeWayMatch: true },
  ],
  '/api/v1/procurement/tenders': [],

  // CRM contacts — crmContactsListSchema = paginatedSchema(crmContactApiSchema)
  '/api/v1/crm/contacts': {
    data: [
      {
        id: 'c0000000-0000-0000-0000-000000000001',
        name: 'Anita Desai',
        email: 'anita@example.com',
        phone: '+91-9876543210',
        company: 'GoI Dept',
        status: 'active',
      },
    ],
    pagination: PAGINATION,
  },

  '/api/v1/crm/deals': { data: [], pagination: PAGINATION },
  '/api/v1/crm/activities': { data: [], pagination: PAGINATION },
  '/api/v1/crm/dashboard': { totalContacts: 1, openDeals: 0, activitiesToday: 0, pipelineValue: 0 },

  // Citizen / helpdesk tickets — TicketDetailListSchema = z.array(TicketDetailSchema)
  '/api/v1/citizen/tickets': [
    {
      id: 't0000000-0000-0000-0000-000000000001',
      ticketNo: 'TKT-001',
      subject: 'Unable to access portal',
      requesterName: 'Ravi Shankar',
      priority: 'high',
      slaStatus: 'within_sla',
      status: 'open',
      channel: 'web',
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
      comments: [],
    },
  ],

  '/api/v1/citizen/analytics/sla-rules': {
    data: [{ queue: 'General', targetDisplay: '4 hours', breachedCount: 0 }],
  },
  '/api/v1/citizen/analytics/metrics': {
    data: [{ label: 'Total Tickets', value: '1', note: 'This month' }],
  },
  '/api/v1/citizen/requests': [
    {
      id: 'req-001',
      requestNo: 'REQ-001',
      serviceType: 'Birth Certificate',
      citizenName: 'Ramesh Kumar',
      citizenPhone: '+91-9876543210',
      submittedAt: '2024-01-01T00:00:00Z',
      expectedResolutionDate: '2024-01-08',
      status: 'submitted',
    },
  ],
  '/api/v1/citizen/rti': [
    {
      id: 'rti-001',
      rtiNo: 'RTI-001',
      subject: 'Budget Expenditure Details FY 2024',
      applicantName: 'Priya Sharma',
      filedDate: '2024-01-01',
      deadlineDate: '2024-01-31',
      status: 'received',
    },
  ],
  '/api/v1/helpdesk/tickets': { data: [], pagination: PAGINATION },

  // Identity / tenant admin — satisfies both AdminUserSummaryListSchema and userListResponseSchema
  '/api/identity/users': [
    {
      id: 'u0000000-0000-0000-0000-000000000001',
      tenantId: 't0000000-0000-0000-0000-000000000001',
      email: 'admin@example.com',
      name: 'Admin User',
      empCode: null,
      status: 'active',
      mfaEnabled: true,
      version: 1,
      roles: ['admin'],
      lastLoginAt: '2024-01-01T00:00:00Z',
      createdAt: '2024-01-01T00:00:00Z',
    },
  ],

  '/api/identity/sessions': [],

  // Policy roles — satisfies both AdminRoleSummaryListSchema and roleListResponseSchema
  '/api/policy/roles': [
    {
      id: 'r0000000-0000-0000-0000-000000000001',
      tenantId: 't0000000-0000-0000-0000-000000000001',
      name: 'admin',
      description: 'System administrator',
      status: 'active',
      version: 1,
      isSystemRole: true,
      userCount: 1,
      createdAt: '2024-01-01T00:00:00Z',
    },
  ],

  // Admin — tenantModulesResponseSchema = dataListSchema(tenantSettingSchema)
  '/api/v1/admin/tenant/modules': {
    data: [{ name: 'finance' }, { name: 'hr' }, { name: 'procurement' }],
  },
  '/api/v1/admin/health': { status: 'ok', services: [{ service: 'finance-service', status: 'ok' }] },
  '/api/v1/admin/health/readiness': { overall: 95, productionReady: true, allGreen: true },
  '/api/v1/admin/operations': {
    checkedAt: '2024-01-01T00:00:00.000Z',
    pm2Available: true,
    summary: { totalProcesses: 3, onlineProcesses: 3, workersOnline: 1, workersTotal: 1, failedJobs: 0, outboxPending: 0, queueHealthy: true },
    processes: [
      { name: 'admin', kind: 'service', status: 'online', restarts: 0, cpuPct: 1, memoryMb: 80, uptimeSeconds: 7200 },
      { name: 'gateway', kind: 'infrastructure', status: 'online', restarts: 0, cpuPct: 2, memoryMb: 90, uptimeSeconds: 7200 },
      { name: 'admin-worker', kind: 'worker', status: 'online', restarts: 0, cpuPct: 1, memoryMb: 64, uptimeSeconds: 3600 },
    ],
    queue: { healthy: true, detail: 'queue health check passed' },
    schedulers: [{ name: 'Admin break-glass auto-close', ownerProcess: 'admin-worker', schedule: 'Every 60 seconds', status: 'online' }],
    outbox: { pending: 0 },
    recentErrors: [],
    externalMonitorRecommendation: [{ tool: 'Uptime Kuma', purpose: 'External uptime checks for web, gateway, and /ready endpoints' }],
  },
  '/api/v1/admin/api-keys': [],

  // Billing / subscription
  '/api/v1/billing/subscriptions': null,
  '/api/v1/billing/plans': [{ id: 'PLN-001', label: 'Basic Plan', sublabel: 'Up to 10 users', status: 'active', meta: 'INR 999/mo' }],

  // Other modules — empty arrays for unlisted routes
  '/api/v1/audit/dashboard': { openObservations: 0, riskRegisterItems: 0, cagParas: 0, compliancePct: 0 },
  '/api/v1/audit/risks': [],
  '/api/v1/audit/plan': [],
  '/api/v1/audit/compliance': [],
  '/api/v1/audit/exports': [],
  '/api/v1/audit/breakglass': [],

  '/api/v1/project/dashboard': { totalProjects: 1, onTrackPct: 100, delayed: 0, totalOutlay: 500000000 },
  '/api/v1/project/projects': [
    {
      id: 'prj-001',
      projectCode: 'PROJ-001',
      name: 'Highway Expansion Phase 1',
      scheme: 'PMGSY',
      department: 'Roads & Transport',
      startDate: '2024-01-01',
      totalBudget: 50000000000,
      expenditure: 20000000000,
      completionPct: 40,
      status: 'active',
    },
  ],
  '/api/v1/project/milestones': [
    {
      id: 'ms-001',
      projectId: 'prj-001',
      projectName: 'Highway Expansion Phase 1',
      title: 'Land Acquisition',
      dueDate: '2024-03-31',
      completedDate: '2024-03-15',
      status: 'completed',
    },
  ],
  '/api/v1/project/fund-releases': [],
  '/api/v1/project/schemes': [
    {
      id: 'sch-001',
      schemeCode: 'PMGSY-2024',
      name: 'Pradhan Mantri Gram Sadak Yojana',
      ministry: 'Rural Development',
      fundingType: 'centrally_sponsored',
      totalAllocation: 10000000000,
      releasedAmount: 5000000000,
      projectCount: 15,
      status: 'active',
    },
  ],

  '/api/v1/grants/dashboard': { totalGrants: 1, disbursedAmount: 25000000, pendingUCs: 0, totalGrantees: 1 },
  '/api/v1/grants/grants': [
    {
      id: 'grn-001',
      grantNo: 'GRANT-001',
      title: 'Rural Water Supply Scheme',
      granteeName: 'Rajasthan State Govt',
      totalAmount: 50000000,
      disbursedAmount: 25000000,
      pendingAmount: 25000000,
      sanctionDate: '2024-01-15',
      status: 'active',
    },
  ],
  '/api/v1/grants/grantees': [
    {
      id: 'gte-001',
      granteeCode: 'GTE-001',
      name: 'Rajasthan State Govt',
      // REL-023 tranche 5: was 'government', not one of
      // GranteeSummarySchema's real enum values (individual/institution/
      // society/mission) -- responseSchema validation was silently failing
      // and fetchJson's [] default made the whole grantees table always
      // render its EmptyState (no rows, no column headers), masked until
      // now behind this test's own separately-failing heading assertion.
      type: 'institution',
      activeGrants: 1,
      totalGrantsReceived: 50000000,
      ucCompliancePct: 100,
    },
  ],
  '/api/v1/grants/installments': [
    {
      id: 'inst-001',
      grantId: 'grn-001',
      grantNo: 'GRANT-001',
      granteeName: 'Rajasthan State Govt',
      installmentNo: 1,
      amount: 25000000,
      scheduledDate: '2024-01-20',
      releasedDate: '2024-01-20',
      status: 'released',
    },
  ],
  '/api/v1/grants/releases': [],
  '/api/v1/grants/utilization-certs': [],
  '/api/v1/grants/schemes': [],

  '/api/v1/estab/dashboard': { filesActive: 1, filesPending: 1, meetingsToday: 1, vehiclesInUse: 0, complianceItemsDue: 0 },
  '/api/v1/estab/files': [
    {
      id: 'fil-001',
      fileNo: 'FILE-001',
      subject: 'Annual Budget Proposal 2024',
      classification: 'confidential',
      department: 'Finance',
      createdBy: 'Admin User',
      createdDate: '2024-01-10',
      currentHolder: 'Director Finance',
      status: 'active',
    },
  ],
  '/api/v1/estab/meetings': [
    {
      id: 'mtg-001',
      meetingNo: 'MTG-001',
      title: 'Quarterly Review Board Meeting',
      type: 'review',
      scheduledDate: '2024-02-15',
      scheduledTime: '10:00',
      venue: 'Conference Room A',
      chairperson: 'Secretary',
      attendeesCount: 12,
      status: 'scheduled',
    },
  ],
  // REL-023 tranche 5: was [], so VehiclesTable always rendered its
  // EmptyState (no rows, no "Status" column header) -- VehicleSummarySchema-shaped.
  '/api/v1/estab/vehicles': [
    {
      id: 'veh-001', vehicleNo: 'DL-1CA-4521', make: 'Toyota', model: 'Innova', type: 'suv',
      assignedTo: 'Estab Officer Pool', fuelType: 'diesel', status: 'in_use', odometerKm: 42300,
    },
  ],
  '/api/v1/estab/guesthouse-bookings': [],
  '/api/v1/estab/compliance': [],

  '/api/v1/asset/dashboard': { totalAssets: 1, underMaintenance: 0, dueForDisposal: 0, netBlock: 7200000 },
  '/api/v1/asset/assets': [
    {
      id: 'ast-001',
      assetCode: 'AST-001',
      name: 'Dell Laptop XPS 15',
      category: 'IT Equipment',
      type: 'fixed',
      purchaseDate: '2023-01-15',
      purchaseCost: 8500000,
      currentValue: 7200000,
      location: 'HQ Block A',
      department: 'IT',
      status: 'active',
    },
    // REL-023 tranche 3: /assets/infra had no seeded row of its own (the only
    // fixture asset above is type: 'fixed'), so it always rendered the empty
    // state instead of a populated register -- the same missing-fixture
    // pattern REL-010/tranche-1 fixed for HRMS-workforce, just for this one.
    {
      id: 'ast-002',
      assetCode: 'AST-002',
      name: 'Sector 12 Approach Road',
      category: 'Roads',
      type: 'infra',
      purchaseDate: '2022-06-01',
      purchaseCost: 45000000,
      currentValue: 38000000,
      location: 'Sector 12',
      department: 'PWD',
      status: 'active',
    },
  ],
  '/api/v1/asset/maintenance': [
    {
      id: 'mnt-001',
      assetId: 'ast-001',
      assetCode: 'AST-001',
      assetName: 'Dell Laptop XPS 15',
      maintenanceType: 'preventive',
      scheduledDate: '2024-03-01',
      completedDate: null,
      vendor: 'Dell India Services',
      estimatedCost: 500000,
      actualCost: null,
      status: 'scheduled',
    },
  ],

  '/api/v1/stock/dashboard': { totalSKUs: 1, lowStockAlerts: 0, grnsThisMonth: 3, inventoryValue: 3000000 },
  '/api/v1/stock/items': [
    {
      id: 'sku-001',
      itemCode: 'SKU-001',
      name: 'A4 Paper Ream',
      category: 'Stationery',
      unit: 'Ream',
      currentStock: 200,
      minStockLevel: 50,
      unitCost: 15000,
      totalValue: 3000000,
      warehouseLocation: 'Main Store',
      isLowStock: false,
    },
  ],
  '/api/v1/stock/ledger': [
    {
      id: 'led-001',
      itemCode: 'SKU-001',
      itemName: 'A4 Paper Ream',
      type: 'receipt',
      quantity: 200,
      unitCost: 15000,
      totalValue: 3000000,
      warehouse: 'Main Store',
      reference: 'GRN-001',
      date: '2024-01-10',
    },
  ],

  '/api/v1/legal/cases': [
    {
      id: 'leg-001',
      caseNo: 'CASE-001',
      title: 'State v. ABC Construction Ltd',
      court: 'High Court Delhi',
      type: 'civil',
      filedDate: '2023-06-01',
      department: 'Works',
      petitioner: 'State of Delhi',
      respondent: 'ABC Construction Ltd',
      counsel: 'Adv. Rajesh Kumar',
      nextHearingDate: '2024-03-15',
      status: 'pending',
    },
  ],
  // REL-023 tranche 5: was [], so HearingsTable always rendered its
  // EmptyState (no rows, no column headers) -- HearingSummarySchema-shaped.
  '/api/v1/legal/hearings': [
    {
      id: 'hrg-001', caseId: 'leg-001', caseNo: 'CASE-001', caseTitle: 'State v. ABC Construction Ltd',
      court: 'High Court Delhi', date: daysFromToday(14), time: '11:00', purpose: 'Arguments on interim relief',
      status: 'scheduled',
    },
  ],
  '/api/v1/legal/court-orders': [],
  // REL-023 tranche 5: was [], so OpinionsTable always rendered its
  // EmptyState (no rows, no column headers) -- LegalOpinionSummarySchema-shaped.
  '/api/v1/legal/opinions': [
    {
      id: 'op-001', opinionNo: 'OP-2026-001', subject: 'Contract termination clause review',
      requestedBy: 'Works Department', requestDate: '2026-08-20', advisorName: 'Adv. Priya Sharma',
      status: 'pending',
    },
  ],
  '/api/v1/legal/dashboard': { activeCases: 1, hearingsThisWeek: 0, ordersPending: 0, opinionsDue: 0 },

  '/api/v1/knowledge/documents': [
    {
      id: 'doc-001',
      title: 'Procurement Policy 2024',
      category: 'Policy',
      author: 'Admin',
      version: '1.0',
      createdAt: '2024-01-01T00:00:00Z',
      tags: ['procurement', 'policy'],
      accessLevel: 'public',
      status: 'approved',
    },
  ],
  // REL-023 tranche 5: was [], so the records table always rendered its
  // EmptyState (no rows, no column headers) -- KnowledgeRecordSchema-shaped.
  '/api/v1/knowledge/records': [
    {
      id: 'rec-001', recordNo: 'REC-2026-001', title: 'Land Acquisition File 1998-2004',
      type: 'file', department: 'Estab', createdDate: '2026-01-15', retentionPeriod: '25 years',
      status: 'active',
    },
  ],

  // REL-023 tranche 5: mapModuleRows()'s label fallback chain (name/title/
  // subject/label/code/contractNo/fileNo) matched none of this row's fields,
  // so `if (!id || !label) continue;` silently dropped it -- the "table"
  // rendered zero rows (and so no column headers) for every request, not
  // just an empty-fixture case. Added `name` (the chain's first candidate),
  // kept workflowName/instanceNo as-is (real, meaningful domain fields the
  // generic mapper just doesn't know to look for).
  '/api/v1/workflow/instances': [
    { id: 'wf-001', name: 'Leave Approval', workflowName: 'Leave Approval', instanceNo: 'WF-001', status: 'running', startedAt: '2024-01-01T00:00:00Z' },
  ],
  // getAnalyticsDashboards() only maps a `{ data: [...] }` envelope (a bare array is read as
  // empty), and /analytics/dashboards renders name / description / owner / visibility / status /
  // version -- so give it the real shape. (/analytics/list now just redirects there.)
  '/api/v1/analytics/dashboards': {
    data: [
      { id: 'ad-001', name: 'Finance KPI Dashboard', description: 'Monthly finance KPIs', module: 'finance', status: 'active', visibility: 'shared', version: 1, ownerId: null },
    ],
  },
  '/api/v1/inventory/items': [
    { id: 'inv-001', itemCode: 'INV-001', name: 'Office Chair', quantity: 10, status: 'active' },
  ],
  // REL-023 tranche 5: same mapModuleRows() label-fallback miss as workflow
  // instances above -- `caller` isn't in the chain, so this row was silently
  // dropped and the list always rendered empty. Added `name` with the same
  // value the test expects to see (the caller's phone number), kept `caller`
  // as-is.
  '/api/v1/telephony/calls': [
    { id: 'call-001', name: '+91-9876543210', caller: '+91-9876543210', duration: 120, status: 'completed', startedAt: '2024-01-01T10:00:00Z' },
  ],
  '/api/v1/locations': [
    { id: 'loc-001', name: 'HQ Delhi', type: 'office', status: 'active' },
  ],
  '/api/notification/templates': [
    { id: 'tmpl-001', name: 'Bill Approved', channel: 'email', status: 'active' },
  ],
  '/api/notification/preferences': [
    { id: 'pref-001', eventType: 'bill.approved', module: 'finance', label: 'Bill Approved', emailEnabled: true, inAppEnabled: true },
  ],
  '/api/v1/install/stages': [
    { id: 'stage-001', stageNo: 1, title: 'Database Setup', status: 'completed' },
  ],
  '/api/v1/install/steps': [
    { id: 'step-001', stepNo: 1, title: 'Database Setup', description: 'Initialize PostgreSQL schema', isRequired: true, status: 'completed', completedAt: '2024-01-01T10:00:00Z' },
    { id: 'step-002', stepNo: 2, title: 'Seed Master Data', description: 'Load initial lookup tables', isRequired: true, status: 'completed', completedAt: '2024-01-01T10:05:00Z' },
    { id: 'step-003', stepNo: 3, title: 'Configure SMTP', description: 'Email delivery settings', isRequired: false, status: 'pending' },
  ],
  // GET /v1/plugins registry (plugin-service pluginsListSchema = paginatedSchema(pluginViewSchema));
  // /plugins/installed reads this for plugin_admin/super_admin. Name lives in manifestJson.
  '/api/v1/plugins': {
    data: [
      { id: 'b0000000-0000-4000-8000-000000000001', tenantId: '11111111-0000-0000-0000-000000000001', manifestJson: { name: 'PFMS Connector', version: '1.0.0' }, state: 'enabled', installedAt: '2024-01-01T00:00:00Z', enabledAt: '2024-01-02T00:00:00Z', disabledAt: null, config: null, version: 1 },
      { id: 'b0000000-0000-4000-8000-000000000002', tenantId: '11111111-0000-0000-0000-000000000001', manifestJson: { name: 'Aadhaar eSign', version: '1.0.0' }, state: 'disabled', installedAt: '2024-01-01T00:00:00Z', enabledAt: null, disabledAt: '2024-01-03T00:00:00Z', config: null, version: 1 },
    ],
    pagination: PAGINATION,
  },
  '/api/v1/plugins/items': [
    { name: 'PFMS Connector', status: 'enabled' },
    { name: 'Aadhaar eSign', status: 'disabled' },
  ],
  '/api/v1/themes/tokens': [
    { key: '--color-primary', value: '#0052cc' },
    { key: '--color-secondary', value: '#003087' },
    { key: '--font-family', value: 'Inter, sans-serif' },
  ],
  '/api/notification/notifications': [
    { id: 'notif-001', title: 'Bill Approved', message: 'Your bill PAY-001 has been approved.', module: 'finance', eventType: 'bill.approved', recipient: 'admin@example.com', channel: 'email', status: 'sent', createdAt: '2024-01-15T10:00:00Z' },
  ],
  '/api/v1/contract/contracts': [
    // vendorId is the field mapContractsListRows (loaders.ts) actually reads
    // for the "Vendor ID" column -- contract-service has no joined vendor
    // display name yet, so `vendor` (kept for any other/future consumer) is
    // not what renders in ContractsTable.
    { id: 'con-001', contractNo: 'CON/2024/001', title: 'Annual AMC - IT Equipment', vendor: 'Bharat Electronics', vendorId: 'eeeeeeee-0001-0000-0000-000000000001', startDate: '2024-01-01', endDate: '2024-12-31', value: 50000000, status: 'active' },
  ],
  '/api/v1/contract/rate-contracts': [
    { id: 'rc-001', contractNo: 'RC/2024/001', title: 'Stationery Rate Contract', vendor: 'Paper Mart', status: 'active' },
  ],
  '/api/v1/devices/register': { trustToken: 'test-trust-token' },

  '/api/v1/audit/observations': [
    {
      id: 'a0000000-0000-0000-0000-000000000001',
      observationNo: 'OBS-001',
      title: 'Weak access controls identified',
      type: 'internal',
      severity: 'major',
      raisedDate: '2024-01-15',
      dueDate: '2024-03-31',
      status: 'open',
    },
  ],

  '/api/v1/reports/dashboards': { kpis: [{ label: 'Reports Generated', value: '1', note: 'This month' }] },
  '/api/v1/reports/report-jobs': [
    {
      id: 'rpt-001',
      reportName: 'Monthly Finance Summary',
      module: 'finance',
      requestedBy: 'Admin User',
      requestedAt: '2024-01-31T10:00:00Z',
      completedAt: '2024-01-31T10:05:00Z',
      format: 'pdf',
      rowCount: 250,
      status: 'completed',
    },
  ],
  '/api/v1/reports/kpis': [
    {
      id: 'kpi-001',
      kpiName: 'Budget Utilization Rate',
      module: 'finance',
      targetValue: 80,
      currentValue: 75,
      unit: '%',
      achievementPct: 93.75,
      period: 'Q1 FY2024',
      trend: 'up',
      status: 'on_track',
    },
  ],
  '/api/v1/reports/mis': [
    { id: 'mis-001', module: 'finance', metric: 'Budget Utilization', value: 75, period: 'Q1 FY2024' },
  ],

  // ── Detail fixtures for [id] routes ──────────────────────────────────────
  '/api/v1/stock/items/sku-001': {
    id: 'sku-001',
    itemCode: 'SKU-001',
    name: 'A4 Paper Ream',
    category: 'Stationery',
    unit: 'Ream',
    currentStock: 200,
    minStockLevel: 50,
    maxStockLevel: 500,
    unitCost: 15000,
    totalValue: 3000000,
    warehouseLocation: 'Main Store',
    isLowStock: false,
    description: 'Standard A4 paper reams, 500 sheets per ream',
    hsnCode: '4802',
    gstRate: 12,
    // REL-023: shaped like the REAL backend rows mapStockLedgerEntries()
    // parses (qtyIn/qtyOut/voucherType/rateMinor/postingDate/entryId/
    // balanceQty) -- apps/web/src/app/_data/apiMappers.ts's
    // mapStockItemDetail() used to discard this field entirely
    // (hardcoded `stockLedger: []`) regardless of shape; now that it
    // actually calls mapStockLedgerEntries() on it, the shape matters.
    stockLedger: [
      { id: 'led-001', itemId: 'sku-001', itemName: 'A4 Paper Ream', postingDate: '2024-01-10', voucherType: 'receipt', qtyIn: 200, qtyOut: 0, rateMinor: 15000, entryId: 'GRN-001', balanceQty: 200 },
    ],
  },

  '/api/v1/asset/assets/ast-001': {
    id: 'ast-001',
    assetCode: 'AST-001',
    name: 'Dell Laptop XPS 15',
    category: 'IT Equipment',
    type: 'fixed',
    purchaseDate: '2023-01-15',
    purchaseCost: 8500000,
    currentValue: 7200000,
    location: 'HQ Block A',
    department: 'IT',
    status: 'active',
    condition: 'good',
    description: 'High performance laptop for IT team',
    serialNo: 'SN-DELL-XPS15-001',
    warrantyExpiry: '2026-01-15',
    depreciationSchedule: [],
    maintenanceHistory: [],
  },

  '/api/v1/estab/files/fil-001': {
    id: 'fil-001',
    fileNo: 'FILE-001',
    subject: 'Annual Budget Proposal 2024',
    classification: 'confidential',
    department: 'Finance',
    createdBy: 'Admin User',
    createdDate: '2024-01-10',
    currentHolder: 'Director Finance',
    status: 'active',
    noteSheets: [],
    dispatchHistory: [],
    attachments: [],
  },

  '/api/v1/estab/meetings/mtg-001': {
    id: 'mtg-001',
    meetingNo: 'MTG-001',
    title: 'Quarterly Review Board Meeting',
    type: 'review',
    scheduledDate: '2024-02-15',
    scheduledTime: '10:00',
    venue: 'Conference Room A',
    chairperson: 'Secretary',
    attendeesCount: 12,
    agendaItemsCount: 3,
    status: 'scheduled',
  },

  '/api/v1/grants/grants/grn-001': {
    id: 'grn-001',
    grantNo: 'GRANT-001',
    title: 'Rural Water Supply Scheme',
    granteeName: 'Rajasthan State Govt',
    totalAmount: 50000000,
    disbursedAmount: 25000000,
    pendingAmount: 25000000,
    sanctionDate: '2024-01-15',
    status: 'active',
    conditions: 'Funds to be utilised within 2 FYs',
    installments: [
      { id: 'inst-1', installmentNo: 1, amount: 25000000, scheduledDate: '2024-01-20', releasedDate: '2024-01-20', status: 'released' },
    ],
    ucs: [],
  },

  '/api/v1/project/projects/prj-001': {
    id: 'prj-001',
    projectCode: 'PROJ-001',
    name: 'Highway Expansion Phase 1',
    scheme: 'PMGSY',
    department: 'Roads & Transport',
    startDate: '2024-01-01',
    totalBudget: 500000000,
    expenditure: 200000000,
    completionPct: 40,
    status: 'active',
    description: 'Phase 1 of National Highway expansion project',
    milestones: [
      { id: 'ms-1', title: 'Land Acquisition Complete', dueDate: '2024-03-31', completedDate: '2024-03-15', status: 'completed' },
    ],
    fundReleases: [],
  },

  '/api/v1/hrms/employees/EMP-001': {
    id: 'EMP-001',
    employeeId: 'EMP-001',
    name: 'Ravi Kumar',
    email: 'ravi.kumar@example.gov.in',
    phone: '+91-9876543210',
    department: 'IT',
    designation: 'Senior Engineer',
    grade: 'B',
    joiningDate: '2020-03-01',
    status: 'Active',
    reportingTo: 'Director IT',
    postingLocation: 'HQ Delhi',
    // REL-023: EmployeeDetailSchema (packages/schemas/src/web.ts) requires
    // these 3 as present-but-nullable, not optional/omittable. Missing them
    // failed schema validation on every request, so getEmployeeById always
    // returned null -- /hr/employees/EMP-001 silently rendered the page's own
    // "not found" branch instead of the real profile. That branch's title
    // ("Employee Profile", employeeDetail.notFoundTitle) is why
    // hr.spec.ts's "shows Employee Profile heading" test was passing at all:
    // it was asserting on the not-found state, not genuine profile content.
    bankAccountNo: null,
    bankIfsc: null,
    pan: null,
  },

  // hr/onboarding/[id] now resolves the joinee through GET /v1/hrms/employees/:id
  // (getEmployeeById) before it fetches the per-employee tasks/documents below. With no
  // fixture here that call failed, so the page rendered only its "We couldn't load
  // onboarding details" error state for every joinee. reportingTo / postingLocation are
  // deliberately omitted so the header renders its "Not yet assigned" / "Not specified"
  // fallbacks, which the onboarding specs assert.
  '/api/v1/hrms/employees/ob-001': {
    id: 'ob-001',
    employeeId: 'ob-001',
    name: 'Sunita Rao',
    department: 'Finance',
    designation: 'Section Officer',
    joiningDate: '2026-08-11',
    status: 'Active',
    bankAccountNo: null,
    bankIfsc: null,
    pan: null,
  },
  '/api/v1/hrms/employees/ob-002': {
    id: 'ob-002',
    employeeId: 'ob-002',
    name: 'Rajesh Nambiar',
    department: 'IT',
    designation: 'Joint Secretary',
    joiningDate: '2026-08-01',
    status: 'Active',
    bankAccountNo: null,
    bankIfsc: null,
    pan: null,
  },

  '/api/v1/legal/cases/leg-001': {
    id: 'leg-001',
    caseNo: 'CASE-001',
    title: 'State v. ABC Construction Ltd',
    court: 'High Court Delhi',
    type: 'civil',
    filedDate: '2023-06-01',
    department: 'Works',
    petitioner: 'State of Delhi',
    respondent: 'ABC Construction Ltd',
    advocateName: 'Adv. Rajesh Kumar',
    nextHearingDate: '2024-03-15',
    status: 'active',
    hearings: [],
    orders: [],
  },

  '/api/v1/crm/contacts/c0000000-0000-0000-0000-000000000001/detail': {
    id: 'c0000000-0000-0000-0000-000000000001',
    name: 'Anita Desai',
    email: 'anita@example.com',
    phone: '+91-9876543210',
    organization: 'GoI Dept',
    designation: 'Director',
    tags: [],
    deals: [],
    activityTimeline: [],
  },
  '/api/v1/crm/contacts/c0000000-0000-0000-0000-000000000001': {
    id: 'c0000000-0000-0000-0000-000000000001',
    name: 'Anita Desai',
    email: 'anita@example.com',
    phone: '+91-9876543210',
    organization: 'GoI Dept',
    designation: 'Director',
    tags: [],
    deals: [],
    activityTimeline: [],
  },

  '/api/v1/citizen/tickets/t0000000-0000-0000-0000-000000000001': {
    id: 't0000000-0000-0000-0000-000000000001',
    ticketNo: 'TKT-001',
    subject: 'Unable to access portal',
    requesterName: 'Ravi Shankar',
    priority: 'high',
    slaStatus: 'within_sla',
    status: 'open',
    channel: 'web',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    comments: [],
  },

  '/api/v1/procurement/vendors/v0000000-0000-0000-0000-000000000001': {
    id: 'v0000000-0000-0000-0000-000000000001',
    vendorCode: 'VEN-001',
    name: 'Tech Supplies Ltd',
    gstin: '29ABCDE1234F1Z5',
    category: 'IT',
    empanelmentStatus: 'empanelled',
    rating: 4.5,
    contactPerson: 'Rahul Sharma',
    email: 'rahul@techsupplies.com',
    phone: '+91-9988776655',
  },
  '/api/v1/procurement/vendors/eeeeeeee-0001-0000-0000-000000000001': {
    id: 'eeeeeeee-0001-0000-0000-000000000001',
    vendorCode: 'VEN-BEL-001',
    name: 'Bharat Electronics',
    gstin: '27AABCB1234F1Z5',
    category: 'Electronics',
    empanelmentStatus: 'empanelled',
    rating: 4.8,
    contactPerson: 'Suresh Babu',
    email: 'suresh@bharatelectronics.gov.in',
    phone: '+91-11-23456789',
    address: 'New Delhi',
  },

  // REL-010: was registered at the singular `/grn/<id>` -- getProcurementGRNById
  // (apps/web/src/app/_data/loaders.ts) fetches the plural `/grns/<id>`, so this
  // fixture was never actually served; the GRN detail page always fell back to
  // its "GRN not found" empty state, which has no "three-way match" text at
  // all. Also fixed the shape to match what mapProcurementGRNDetail
  // (apiMappers.ts) reads: `status` must be one of GRN_STATUSES or it silently
  // resets to "draft", and `threeWayMatch` must be a boolean or it's discarded
  // (the old object value would have been dropped even if the path had matched).
  '/api/v1/procurement/grns/11111111-0002-0000-0000-000000000005': {
    id: '11111111-0002-0000-0000-000000000005',
    grnNo: 'GRN/2024/0005',
    status: 'accepted',
    poRef: 'PO-2024-001',
    vendor: 'Bharat Electronics',
    receivedDate: '2024-08-05',
    invoiceRef: 'INV-2024-001',
    items: [],
    threeWayMatch: true,
  },


  '/api/identity/users/u0000000-0000-0000-0000-000000000001': {
    id: 'u0000000-0000-0000-0000-000000000001',
    tenantId: 't0000000-0000-0000-0000-000000000001',
    email: 'admin@example.com',
    name: 'Admin User',
    empCode: null,
    status: 'active',
    mfaEnabled: true,
    version: 1,
    roles: ['admin'],
    lastLoginAt: '2024-01-01T00:00:00Z',
    createdAt: '2024-01-01T00:00:00Z',
    sessions: [],
  },

  '/api/policy/roles/r0000000-0000-0000-0000-000000000001': {
    id: 'r0000000-0000-0000-0000-000000000001',
    tenantId: 't0000000-0000-0000-0000-000000000001',
    name: 'admin',
    description: 'System administrator',
    status: 'active',
    version: 1,
    isSystemRole: true,
    userCount: 1,
    createdAt: '2024-01-01T00:00:00Z',
    permissions: [],
    users: [],
  },

  '/api/v1/audit/observations/a0000000-0000-0000-0000-000000000001': {
    id: 'a0000000-0000-0000-0000-000000000001',
    observationNo: 'OBS-001',
    title: 'Weak access controls identified',
    type: 'internal',
    severity: 'major',
    raisedDate: '2024-01-15',
    dueDate: '2024-03-31',
    status: 'open',
    description: 'Access controls need strengthening in finance module',
    recommendations: 'Implement role-based access controls',
    replies: [],
  },
  // ── Contract 10/10 wave: admin / platform-admin / policy / ai / learning / developer-portal ──
  // Every shape below is the one the owning service's route actually sends (the route is named in
  // each comment). Anything per-request (paging, filters, per-viewer scenarios) is in DYNAMIC /
  // SCENARIOS further down, not here.

  // admin-service GET /v1/admin/roles and /permissions: identity-service RBAC rows in { data, meta }.
  '/api/v1/admin/roles': {
    data: [
      { id: '10000000-0000-4000-8000-000000000001', key: 'super_admin', name: 'Super Admin', description: 'Full platform access', isSystem: true },
      { id: '10000000-0000-4000-8000-000000000002', key: 'tenant_admin', name: 'Tenant Admin', description: 'Manages office configuration and users', isSystem: true },
      { id: '10000000-0000-4000-8000-000000000003', key: 'hr_officer', name: 'HR Officer', description: 'Handles leave and service records', isSystem: false },
      { id: '10000000-0000-4000-8000-000000000004', key: 'records_clerk', name: 'Records Clerk', description: null, isSystem: false },
    ],
    meta: { page: 1, pageSize: 200, total: 4 },
  },
  '/api/v1/admin/permissions': {
    data: [
      { id: '20000000-0000-4000-8000-000000000001', key: 'finance.journal.create', name: 'Create journal', description: 'Post a journal voucher' },
      { id: '20000000-0000-4000-8000-000000000002', key: 'finance.bill.approve', name: 'Approve bill', description: 'Approve a vendor bill' },
      { id: '20000000-0000-4000-8000-000000000003', key: 'hrms.leave.approve', name: 'Approve leave', description: 'Approve a leave application' },
      { id: '20000000-0000-4000-8000-000000000004', key: 'hrms.employee.read', name: 'Read employee', description: null },
    ],
    meta: { page: 1, pageSize: 200, total: 4 },
  },

  // tenant-service GET /v1/tenants
  '/api/v1/tenants': {
    data: [
      { id: '30000000-0000-4000-8000-000000000001', tenantId: '30000000-0000-4000-8000-000000000001', name: 'Ministry of Rural Development', domain: 'mord.gov.in', edition: 'enterprise', status: 'active', region: 'ap-south-1', residency: 'IN', isolationTier: 'pool', policyVersion: null, policyReason: null, settings: {}, version: 1 },
      { id: '30000000-0000-4000-8000-000000000002', tenantId: '30000000-0000-4000-8000-000000000002', name: 'District Collectorate Pune', domain: 'pune.nic.in', edition: 'standard', status: 'trial', region: 'ap-south-1', residency: 'IN', isolationTier: 'pool', policyVersion: null, policyReason: null, settings: {}, version: 1 },
      { id: '30000000-0000-4000-8000-000000000003', tenantId: '30000000-0000-4000-8000-000000000003', name: 'State Archives Bhopal', domain: 'archives.mp.gov.in', edition: 'standard', status: 'suspended', region: 'ap-south-1', residency: 'IN', isolationTier: 'pool', policyVersion: null, policyReason: null, settings: {}, version: 2 },
    ],
  },

  // admin-service GET /v1/admin/editions (platform-catalogue: toEditionView + total + generatedAt)
  '/api/v1/admin/editions': {
    data: [
      { code: 'standard', name: 'Standard', subtitle: 'Core office workflows', modulesIncluded: 8, modules: ['hrms', 'finance', 'workflow', 'dms', 'helpdesk', 'notifications', 'reports', 'audit'], pricing: null, tenants: 2, status: 'active' },
      { code: 'enterprise', name: 'Enterprise', subtitle: 'Full suite with analytics', modulesIncluded: 14, modules: ['hrms', 'finance', 'workflow', 'dms', 'helpdesk', 'notifications', 'reports', 'audit', 'analytics', 'ai-agent', 'procurement', 'projects', 'assets', 'legal'], pricing: null, tenants: 1, status: 'active' },
    ],
    total: 2,
    generatedAt: '2026-10-24T05:30:00.000Z',
  },

  // admin-service GET /v1/admin/org-hierarchy-levels and /tenant-config
  '/api/v1/admin/org-hierarchy-levels': {
    data: [
      { id: '40000000-0000-4000-8000-000000000001', order: 1, label: 'Ministry', description: 'Apex policy body', examples: 'Ministry of Finance', color: '#1d4ed8' },
      { id: '40000000-0000-4000-8000-000000000002', order: 2, label: 'Department', description: 'Executes ministry policy', examples: 'Department of Revenue', color: '#0f766e' },
      { id: '40000000-0000-4000-8000-000000000003', order: 3, label: 'Section', description: 'Day-to-day desk work', examples: 'Establishment Section', color: '#b45309' },
    ],
  },
  '/api/v1/admin/tenant-config': {
    data: {
      tenantId: '00000000-0000-0000-0000-000000000001',
      tenantName: 'Directorate of Digital Services',
      domain: 'dds.gov.in',
      edition: 'enterprise',
      status: 'active',
      region: 'ap-south-1',
      residency: 'IN',
      dbSchema: 'tenant_dds',
      keycloakRealm: 'civitasone-dds',
      licenseType: 'Government Enterprise',
      licensedUntil: '2031-03-31',
      licensedSeats: 500,
      activeSeats: 312,
      storageQuotaGb: 2000,
      storageUsedGb: 640,
      features: ['workflow', 'hrms', 'finance'],
    },
  },

  // audit-service GET /v1/audit/events (TenantAuditEventListSchema: a bare array)
  '/api/v1/audit/events': [
    { id: 'a1000000-0000-4000-8000-000000000001', actor: 'asha.verma@example.gov.in', action: 'role.permissions.updated', resource: 'role:hr_officer', outcome: 'success', timestamp: '2026-10-20T09:15:00.000Z', ipAddress: '10.20.30.40' },
    { id: 'a1000000-0000-4000-8000-000000000002', actor: 'rohit.menon@example.gov.in', action: 'user.suspend', resource: 'user:EMP-1042', outcome: 'failure', timestamp: '2026-10-21T11:40:00.000Z', ipAddress: '10.20.30.41' },
    { id: 'a1000000-0000-4000-8000-000000000003', actor: 'system', action: 'tenant.config.read', outcome: 'success', timestamp: '2026-10-22T06:05:00.000Z' },
  ],

  // policy-service: GET /v1/policy/bindings ({ data, limit, offset, count, total }), /abac/rules and /role-features ({ data })
  '/api/v1/policy/bindings': {
    data: [
      { id: 'b1000000-0000-4000-8000-000000000001', tenantId: 't0000000-0000-0000-0000-000000000001', userId: 'u0000000-0000-0000-0000-000000000001', roleId: 'r0000000-0000-0000-0000-000000000001', status: 'active', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', version: 1 },
      { id: 'b1000000-0000-4000-8000-000000000002', tenantId: 't0000000-0000-0000-0000-000000000001', userId: 'f2345678-0000-4000-8000-0000000000aa', roleId: 'e5678901-0000-4000-8000-0000000000bb', status: 'revoked', createdAt: '2026-09-02T00:00:00.000Z', updatedAt: '2026-09-10T00:00:00.000Z', version: 2 },
    ],
    limit: 500,
    offset: 0,
    count: 2,
    total: 2,
  },
  '/api/v1/policy/abac/rules': {
    data: [
      { id: 'c1000000-0000-4000-8000-000000000001', tenantId: 't0000000-0000-0000-0000-000000000001', roleId: 'r0000000-0000-0000-0000-000000000001', expression: { effect: 'deny', action: 'read', resourceType: 'finance.ledger', predicates: [{ op: 'equals', path: 'subject.department', value: 'IT' }] }, enabled: true, version: 1 },
      { id: 'c1000000-0000-4000-8000-000000000002', tenantId: 't0000000-0000-0000-0000-000000000001', roleId: 'r0000000-0000-0000-0000-000000000001', expression: { effect: 'allow', action: 'approve', resourceType: 'hrms.leave', predicates: [] }, enabled: false, version: 1 },
    ],
  },
  '/api/v1/policy/role-features': {
    data: [
      { id: 'd1000000-0000-4000-8000-000000000001', tenantId: 't0000000-0000-0000-0000-000000000001', roleName: 'hr_officer', featureKey: 'hr.payroll.view', granted: true, grantedBy: 'u0000000-0000-0000-0000-000000000001', reason: null, revokedAt: null, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' },
      { id: 'd1000000-0000-4000-8000-000000000002', tenantId: 't0000000-0000-0000-0000-000000000001', roleName: 'records_clerk', featureKey: 'dms.export', granted: false, grantedBy: 'u0000000-0000-0000-0000-000000000001', reason: 'Export not needed', revokedAt: null, createdAt: '2026-09-03T00:00:00.000Z', updatedAt: '2026-09-03T00:00:00.000Z' },
    ],
  },

  // ai-agent-service: agents / guardrails / governance / copilot (chat is DYNAMIC: it filters on ?status=)
  '/api/v1/ai/agents': {
    data: [
      { id: 'e1000000-0000-4000-8000-000000000001', tenantId: 't0000000-0000-0000-0000-000000000001', name: 'Grievance Triage Agent', skills: ['classify', 'route'], tools: ['helpdesk.search'], status: 'active', createdAt: '2026-09-01T08:00:00.000Z', updatedAt: '2026-10-01T08:00:00.000Z', version: 3 },
      { id: 'e1000000-0000-4000-8000-000000000002', tenantId: 't0000000-0000-0000-0000-000000000001', name: 'Leave Policy Assistant', skills: ['answer'], tools: [], status: 'paused', createdAt: '2026-09-05T08:00:00.000Z', updatedAt: '2026-10-05T08:00:00.000Z', version: 2 },
    ],
  },
  '/api/v1/ai/guardrails/rules': {
    data: [
      { id: 'f1000000-0000-4000-8000-000000000001', tenantId: 't0000000-0000-0000-0000-000000000001', name: 'Aadhaar number redaction', ruleType: 'pii', pattern: '\\d{4}\\s?\\d{4}\\s?\\d{4}', config: {}, severity: 'high', status: 'active', createdAt: '2026-09-01T08:00:00.000Z', updatedAt: '2026-09-01T08:00:00.000Z', version: 1 },
      { id: 'f1000000-0000-4000-8000-000000000002', tenantId: 't0000000-0000-0000-0000-000000000001', name: 'Prompt injection block', ruleType: 'prompt_injection', pattern: null, config: {}, severity: 'critical', status: 'active', createdAt: '2026-09-01T08:00:00.000Z', updatedAt: '2026-09-01T08:00:00.000Z', version: 1 },
    ],
  },
  '/api/v1/ai/governance/dashboard': { data: { totalInvocations: 1240, blockedCount: 62, blockRatePct: 5, activeAgents: 1 } },
  '/api/v1/ai/copilot/turns': {
    data: [
      { id: '51000000-0000-4000-8000-000000000001', userId: 'u0000000-0000-0000-0000-000000000001', prompt: 'Summarise the pending leave rules for casual leave', response: 'Casual leave is capped at 8 days a year.', sourceCitations: [{ id: 'cit-1', title: 'Leave Rules 2024', score: 0.91 }], model: 'govllm-1', tokens: 212, latencyMs: 820, createdAt: '2026-10-22T09:00:00.000Z', version: 1 },
      { id: '51000000-0000-4000-8000-000000000002', userId: 'u0000000-0000-0000-0000-000000000001', prompt: 'Draft a note on file movement delays', response: null, sourceCitations: null, model: null, tokens: null, latencyMs: null, createdAt: '2026-10-22T09:05:00.000Z', version: 1 },
    ],
    meta: { page: 1, pageSize: 50, total: 2 },
  },

  // hrms-service learning: me/profile, dashboard, my-learning, training-plans, assessments (courses is DYNAMIC: ?q=)
  '/api/v1/hrms/me/profile': { id: 'e0000000-0000-4000-8000-000000000001', fullName: 'Asha Verma', employeeNo: 'EMP-1042', status: 'active', departmentId: null, designationId: null },
  '/api/v1/hrms/learning/dashboard': { enrolled: 2, in_progress: 1, completed: 1, overdue: 0, total: 4 },
  '/api/v1/hrms/learning/my-learning': [
    { id: '61000000-0000-4000-8000-000000000001', tenantId: 't0000000-0000-0000-0000-000000000001', courseId: '71000000-0000-4000-8000-000000000001', employeeId: 'e0000000-0000-4000-8000-000000000001', status: 'in_progress', progressPct: 40, resumeLessonId: '81000000-0000-4000-8000-000000000002', completedAt: null, updatedAt: daysFromToday(-2) + 'T08:00:00.000Z', courseTitle: 'e-Office Fundamentals', courseCode: 'EOF-101' },
    { id: '61000000-0000-4000-8000-000000000002', tenantId: 't0000000-0000-0000-0000-000000000001', courseId: '71000000-0000-4000-8000-000000000002', employeeId: 'e0000000-0000-4000-8000-000000000001', status: 'completed', progressPct: 100, resumeLessonId: null, completedAt: '2026-09-15T08:00:00.000Z', updatedAt: '2026-09-15T08:00:00.000Z', courseTitle: 'Cyber Hygiene for Officers', courseCode: 'CYB-201' },
  ],
  '/api/v1/hrms/learning/training-plans': {
    data: [
      { id: '91000000-0000-4000-8000-000000000001', tenantId: 't0000000-0000-0000-0000-000000000001', title: 'Annual Training Plan 2026-27', planYear: 2026, departmentId: null, roleCode: null, status: 'approved', createdAt: '2026-04-01T00:00:00.000Z', updatedAt: '2026-04-01T00:00:00.000Z', createdBy: 'u0000000-0000-0000-0000-000000000001' },
      { id: '91000000-0000-4000-8000-000000000002', tenantId: 't0000000-0000-0000-0000-000000000001', title: 'Finance Cadre Upskilling', planYear: 2026, departmentId: null, roleCode: 'finance_officer', status: 'draft', createdAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-01T00:00:00.000Z', createdBy: 'u0000000-0000-0000-0000-000000000001' },
    ],
    total: 2,
  },
  '/api/v1/hrms/assessments': [
    { id: 'a2000000-0000-4000-8000-000000000001', tenantId: 't0000000-0000-0000-0000-000000000001', title: 'GFR Basics Assessment', courseRef: 'FIN-110', bankId: 'a3000000-0000-4000-8000-000000000001', passingScore: '60', durationMins: 45, maxAttempts: 2, validityMonths: 24, status: 'published' },
    { id: 'a2000000-0000-4000-8000-000000000002', tenantId: 't0000000-0000-0000-0000-000000000001', title: 'Data Protection Awareness', courseRef: null, bankId: 'a3000000-0000-4000-8000-000000000002', passingScore: '40', durationMins: 30, maxAttempts: 3, validityMonths: null, status: 'published' },
  ],
};

// The employee detail page fetches by the raw route id, so /hr/employees/emp-001 asks for the
// lower-case path while the fixture above is keyed EMP-001 (the list's own id). Without this alias
// the lookup missed, fell through to `{ data: [] }`, failed EmployeeDetailSchema and rendered the
// "Couldn't load profile" error state. Same record, so both spellings show the same profile.
FIXTURES['/api/v1/hrms/employees/emp-001'] = FIXTURES['/api/v1/hrms/employees/EMP-001'];

// ── Per-request fixtures and per-viewer scenarios (contract 10/10 wave) ───────────────────────────

/** workflow-service GET /v1/workflow/tasks: 17 pending tasks, served 15 at a time (limit/offset). */
const WORKFLOW_TASKS: Array<Record<string, unknown>> = [
  { id: 'b2000000-0000-4000-8000-000000000001', name: 'Leave approval - Ravi Kumar', refType: 'leave_app', refId: 'b3000000-0000-4000-8000-000000000001', dueAt: istNoonFromToday(-2) },
  { id: 'b2000000-0000-4000-8000-000000000002', name: 'Purchase order PO-2026-0042', refType: 'procurement_po', refId: 'b3000000-0000-4000-8000-000000000002', dueAt: istNoonFromToday(3) },
  { id: 'b2000000-0000-4000-8000-000000000003', name: 'Bill approval - Stationery supply', refType: 'finance_bill', refId: 'b3000000-0000-4000-8000-000000000003', dueAt: istNoonFromToday(5) },
  ...Array.from({ length: 14 }, (_, i) => ({
    id: `b2000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
    name: `Estab file movement ${i + 1}`,
    refType: 'estab_file',
    refId: `b3000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
    dueAt: null,
  })),
].map((t, i) => ({
  tenantId: '00000000-0000-0000-0000-000000000001',
  instanceId: `b4000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
  status: 'pending',
  roleRef: 'dept_head',
  nodeKey: 'approve',
  decision: null,
  assigneeId: null,
  createdAt: new Date().toISOString(),
  instanceName: t.name,
  requesterId: null,
  // When the item was raised (the inbox ages rows by this, not by the current step).
  raisedAt: istNoonFromToday(-3),
  version: 1,
  ...t,
}));

/**
 * UX R1: workflow-service GET /v1/workflow/inbox (the "waiting" tab is WORKFLOW_TASKS) and
 * POST /v1/workflow/ref-summaries (business context per ref; the mock answers for every task).
 */
const INBOX_COUNTS = { waiting: WORKFLOW_TASKS.length, overdue: 1, sent: 0, done: 0 };
const INBOX_SUMMARIES: Array<Record<string, unknown>> = WORKFLOW_TASKS.map((t) => ({
  refType: t.refType,
  refId: t.refId,
  instanceId: t.instanceId,
  instanceName: t.name,
  // Only what the real backend returns: procurement and leave have module adapters; the others
  // (finance_bill is not a workflow refType; estab files outside the fixture) are generic.
  kind: t.refType === "procurement_po" || t.refType === "leave_app" ? "business" : "generic",
  reference: t.refType === "procurement_po" ? "PO/2026/0042" : null,
  amountMinor: t.refType === "procurement_po" ? "12345600" : null,
  fields: t.refType === "leave_app" ? [{ key: "leaveType", value: "Earned Leave" }, { key: "days", value: "3" }] : [],
  maker: { name: "Anita Verma", designation: "Section Officer" },
  stage: { level: 2, of: 3, step: "Deputy Secretary Approval" },
  raisedAt: istNoonFromToday(-3),
}));

/** ai-agent-service GET /v1/ai/chat: { data, meta: { total } }, filtered by ?status= and capped by ?limit=. */
const CHAT_CONVERSATIONS: Array<Record<string, unknown>> = [
  { id: 'c5000000-0000-4000-8000-000000000001', channelId: 'portal', profileId: null, status: 'active', language: 'en', startedAt: '2026-10-22T09:00:00.000Z', endedAt: null, handedOffAt: null, handoffReason: null, handoffNote: null, handoffQueue: null, handoffContext: null, version: 1 },
  { id: 'c5000000-0000-4000-8000-000000000002', channelId: 'whatsapp', profileId: null, status: 'handed_off', language: 'hi', startedAt: '2026-10-22T08:00:00.000Z', endedAt: null, handedOffAt: '2026-10-22T08:10:00.000Z', handoffReason: 'requested', handoffNote: null, handoffQueue: 'grievance-desk', handoffContext: null, version: 2 },
  { id: 'c5000000-0000-4000-8000-000000000003', channelId: 'portal', profileId: null, status: 'ended', language: 'en', startedAt: '2026-10-21T10:00:00.000Z', endedAt: '2026-10-21T10:12:00.000Z', handedOffAt: null, handoffReason: null, handoffNote: null, handoffQueue: null, handoffContext: null, version: 3 },
];

/** hrms-service GET /v1/hrms/learning/courses (numeric columns arrive as strings), filtered by ?q=. */
const LEARNING_COURSES: Array<Record<string, unknown>> = [
  { id: '71000000-0000-4000-8000-000000000001', tenantId: 't0000000-0000-0000-0000-000000000001', code: 'EOF-101', title: 'e-Office Fundamentals', description: 'File movement and noting on e-Office', category: 'Digital Skills', creditHours: '6', status: 'published' },
  { id: '71000000-0000-4000-8000-000000000002', tenantId: 't0000000-0000-0000-0000-000000000001', code: 'CYB-201', title: 'Cyber Hygiene for Officers', description: null, category: 'Security', creditHours: '4', status: 'published' },
  { id: '71000000-0000-4000-8000-000000000003', tenantId: 't0000000-0000-0000-0000-000000000001', code: 'FIN-110', title: 'GFR and Procurement Basics', description: null, category: 'Finance', creditHours: '8', status: 'published' },
];

/** admin-service GET /v1/admin/users: identity-service search rows in { data, meta: { total, counts } }. */
const ADMIN_USER_ROWS: Array<Record<string, unknown>> = [
  { id: 'd2000000-0000-4000-8000-000000000001', email: 'asha.verma@example.gov.in', name: 'Asha Verma', empCode: 'EMP-1042', status: 'active', mfaEnabled: true },
  { id: 'd2000000-0000-4000-8000-000000000002', email: 'rohit.menon@example.gov.in', name: 'Rohit Menon', empCode: null, status: 'suspended', mfaEnabled: false },
  { id: 'd2000000-0000-4000-8000-000000000003', email: 'meera.iyer@example.gov.in', name: 'Meera Iyer', empCode: 'EMP-2210', status: 'active', mfaEnabled: true },
];

/** ai-agent-service GET /v1/ai/governance/audit: ?blocked=true narrows to refused actions. */
const AI_AUDIT_ENTRIES: Array<Record<string, unknown>> = [
  { id: 'a4000000-0000-4000-8000-000000000001', tenantId: 't0000000-0000-0000-0000-000000000001', agentId: 'e1000000-0000-4000-8000-000000000001', action: 'answer.generate', input: {}, output: {}, blocked: false, reason: null, createdAt: '2026-10-22T09:00:00.000Z', version: 1 },
  { id: 'a4000000-0000-4000-8000-000000000002', tenantId: 't0000000-0000-0000-0000-000000000001', agentId: 'e1000000-0000-4000-8000-000000000001', action: 'answer.generate', input: {}, output: {}, blocked: true, reason: 'Prompt injection detected', createdAt: '2026-10-22T09:10:00.000Z', version: 1 },
];

const intParam = (url: URL, name: string, fallback: number): number => {
  const n = Number(url.searchParams.get(name));
  return Number.isInteger(n) && n >= 0 && url.searchParams.has(name) ? n : fallback;
};

/** Fixtures that depend on the query string. Keyed by path like FIXTURES; consulted first. */
const DYNAMIC: Record<string, (url: URL) => unknown> = {
  '/api/v1/workflow/inbox': (url) => {
    const tab = url.searchParams.get('tab') ?? 'waiting';
    const limit = intParam(url, 'limit', 50);
    const offset = intParam(url, 'offset', 0);
    const all = tab === 'waiting' ? WORKFLOW_TASKS : [];
    const data = all.slice(offset, offset + limit);
    return { data, pagination: { total: all.length, pageSize: limit, hasMore: offset + data.length < all.length }, counts: INBOX_COUNTS };
  },
  '/api/v1/workflow/inbox/counts': () => ({ data: INBOX_COUNTS }),
  '/api/v1/workflow/ref-summaries': () => ({ data: INBOX_SUMMARIES }),
  '/api/v1/workflow/tasks': (url) => {
    const limit = intParam(url, 'limit', 15);
    const offset = intParam(url, 'offset', 0);
    const data = WORKFLOW_TASKS.slice(offset, offset + limit);
    return { data, pagination: { total: WORKFLOW_TASKS.length, hasMore: offset + data.length < WORKFLOW_TASKS.length } };
  },
  '/api/v1/ai/chat': (url) => {
    const status = url.searchParams.get('status');
    const matching = status ? CHAT_CONVERSATIONS.filter((c) => c.status === status) : CHAT_CONVERSATIONS;
    const limit = intParam(url, 'limit', 100);
    return { data: matching.slice(0, limit), meta: { page: 1, pageSize: limit, total: matching.length } };
  },
  '/api/v1/ai/governance/audit': (url) => {
    const blocked = url.searchParams.get('blocked');
    const data = blocked === null ? AI_AUDIT_ENTRIES : AI_AUDIT_ENTRIES.filter((e) => String(e.blocked) === blocked);
    return { data, meta: { total: data.length } };
  },
  '/api/v1/hrms/learning/courses': (url) => {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    return q ? LEARNING_COURSES.filter((c) => `${c.code} ${c.title} ${c.category}`.toLowerCase().includes(q)) : LEARNING_COURSES;
  },
  '/api/v1/admin/users': (url) => {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const status = url.searchParams.get('status');
    const rows = ADMIN_USER_ROWS.filter((u) =>
      (!q || `${u.name} ${u.email} ${u.empCode ?? ''}`.toLowerCase().includes(q)) && (!status || u.status === status));
    return { data: rows, meta: { page: 1, pageSize: 25, total: rows.length, counts: { active: 2, suspended: 1, locked: 0, deactivated: 0 } } };
  },
  // The admin users screen reads the gateway's /api/v1/admin/users/search, which is identity-service's search:
  // { rows, total, counts, limit, offset, hasMore, nextOffset } (no data/meta envelope).
  '/api/v1/admin/users/search': (url) => {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const status = url.searchParams.get('status');
    const rows = ADMIN_USER_ROWS.filter((u) =>
      (!q || `${u.name} ${u.email} ${u.empCode ?? ''}`.toLowerCase().includes(q)) && (!status || u.status === status));
    return { rows, total: rows.length, counts: { active: 2, suspended: 1, locked: 0, deactivated: 0 }, limit: 25, offset: 0, hasMore: false, nextOffset: null };
  },
};

type Override = { status: number; body?: unknown };

/**
 * Per-viewer scenarios. The server components fetch with the access-token cookie as the Bearer
 * token, so a spec that signs in with `authenticate(page, '<scenario>')` (helpers/auth.ts puts the
 * scenario in the token's `sub`) gets that scenario's answers, while the shared fixtures stay
 * untouched for every other spec. Fetch results are cached per Authorization header, so scenarios
 * cannot leak into each other either.
 *   down  - every upstream answers 500 (except the tenant module list the shell needs)
 *   empty - the list endpoints this wave added answer an empty collection
 *   keys  - admin-service /v1/admin/api-keys holds issued keys
 */
const EMPTY_LIST: Override = { status: 200, body: { data: [] } };
const SCENARIOS: Record<string, Record<string, Override>> = {
  down: { '*': { status: 500, body: { code: 'INTERNAL', message: 'upstream unavailable' } } },
  empty: {
    '/api/v1/workflow/tasks': { status: 200, body: { data: [], pagination: { total: 0, hasMore: false } } },
    '/api/v1/workflow/inbox': { status: 200, body: { data: [], pagination: { total: 0, pageSize: 200, hasMore: false }, counts: { waiting: 0, overdue: 0, sent: 0, done: 0 } } },
    '/api/v1/admin/roles': EMPTY_LIST,
    '/api/v1/admin/permissions': EMPTY_LIST,
    '/api/v1/admin/users': { status: 200, body: { data: [], meta: { page: 1, pageSize: 25, total: 0, counts: { active: 0, suspended: 0, locked: 0, deactivated: 0 } } } },
    '/api/v1/admin/users/search': { status: 200, body: { rows: [], total: 0, counts: { active: 0, suspended: 0, locked: 0, deactivated: 0 }, limit: 25, offset: 0, hasMore: false, nextOffset: null } },
    '/api/v1/tenants': EMPTY_LIST,
    '/api/v1/admin/editions': { status: 200, body: { data: [], total: 0, generatedAt: '2026-10-24T05:30:00.000Z' } },
    '/api/v1/admin/org-hierarchy-levels': EMPTY_LIST,
    '/api/v1/audit/events': { status: 200, body: [] },
    '/api/v1/policy/bindings': { status: 200, body: { data: [], limit: 500, offset: 0, count: 0, total: 0 } },
    '/api/v1/policy/abac/rules': EMPTY_LIST,
    '/api/v1/policy/role-features': EMPTY_LIST,
    '/api/v1/ai/agents': EMPTY_LIST,
    '/api/v1/ai/guardrails/rules': EMPTY_LIST,
    '/api/v1/ai/chat': { status: 200, body: { data: [], meta: { page: 1, pageSize: 100, total: 0 } } },
    '/api/v1/ai/copilot/turns': { status: 200, body: { data: [], meta: { page: 1, pageSize: 50, total: 0 } } },
    '/api/v1/ai/governance/audit': EMPTY_LIST,
    '/api/v1/hrms/learning/courses': { status: 200, body: [] },
    '/api/v1/hrms/learning/my-learning': { status: 200, body: [] },
    '/api/v1/hrms/learning/training-plans': { status: 200, body: { data: [], total: 0 } },
    '/api/v1/hrms/assessments': { status: 200, body: [] },
  },
  // Visual-regression "empty state" specs (hrms-payroll/visual-regression.spec.ts): the three HR
  // pages whose shared fixtures are populated, answered empty for this viewer only. Opt in with
  // `authenticate(page, 'hr-empty')` -- page.route() cannot reach these SSR fetches.
  'hr-empty': {
    '/api/v1/hrms/employees': { status: 200, body: { data: [], pagination: PAGINATION } },
    '/api/v1/hrms/job-openings': { status: 200, body: [] },
    '/api/v1/payroll/structures': { status: 200, body: [] },
    '/api/v1/payroll/runs': { status: 200, body: [] },
    // hr/recruitment/page.tsx reads these six counters; without them the stat cards render undefined.
    '/api/v1/hrms/recruitment/dashboard': { status: 200, body: { totalOpenings: 0, openVacancies: 0, publishedVacancies: 0, internshipsApprenticeships: 0, applicationsInternal: 0, applicationsPublic: 0 } },
  },
  keys: {
    // admin-service APIKeySummaryListSchema: a bare array
    '/api/v1/admin/api-keys': {
      status: 200,
      body: [
        { id: 'k1000000-0000-4000-8000-000000000001', keyName: 'Payroll integration', keyPrefix: 'cvo_live_a1b2', createdBy: 'u0000000-0000-0000-0000-000000000001', createdAt: '2026-09-01T08:00:00.000Z', scopes: ['hrms.read'], status: 'active' },
        { id: 'k1000000-0000-4000-8000-000000000002', keyName: 'Legacy reporting feed', keyPrefix: 'cvo_live_c3d4', createdBy: 'u0000000-0000-0000-0000-000000000001', createdAt: '2026-03-01T08:00:00.000Z', expiresAt: '2026-06-01T08:00:00.000Z', scopes: [], status: 'expired' },
      ],
    },
  },
};
/** Paths a `down` viewer still gets, because the app shell needs them to render at all. */
const DOWN_EXEMPT = new Set(['/api/v1/admin/tenant/modules']);

function scenarioOf(authorization: string | undefined): string | null {
  const payload = authorization?.slice('Bearer '.length).split('.')[1];
  if (!payload) return null;
  try {
    const sub = (JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: unknown }).sub;
    return typeof sub === 'string' && sub.startsWith(SCENARIO_SUB_PREFIX) ? sub.slice(SCENARIO_SUB_PREFIX.length) : null;
  } catch {
    return null;
  }
}

const NOT_FOUND_PATHS = new Set(['/api/v1/hrms/employees/nonexistent']);
// Paths that must answer 500, to exercise the SSR error + retry states.
const SERVER_ERROR_PATHS = new Set(['/api/v1/hrms/employees/error-500']);

function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const path = (req.url ?? '/').split('?')[0];

  // Enforce auth: all non-identity routes require a Bearer token.
  const isPublic = path.startsWith('/api/identity') || path.startsWith('/api/v1/install');
  if (!isPublic) {
    const auth = req.headers['authorization'];
    if (!auth?.startsWith('Bearer ')) {
      res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(JSON.stringify({ code: 'UNAUTHENTICATED', message: 'Bearer token required' }));
      return;
    }
  }

  // Paths that must answer 404 (SSR pages cannot have their data stubbed with page.route()).
  if (NOT_FOUND_PATHS.has(path)) {
    res.writeHead(404, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ code: 'NOT_FOUND', message: 'not found' }));
    return;
  }

  if (SERVER_ERROR_PATHS.has(path)) {
    res.writeHead(500, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ code: 'INTERNAL', message: 'boom' }));
    return;
  }

  // Per-viewer scenario (see SCENARIOS): answers before any shared fixture does.
  const overrides = SCENARIOS[scenarioOf(req.headers['authorization']) ?? ''];
  const override = overrides?.[path] ?? (DOWN_EXEMPT.has(path) ? undefined : overrides?.['*']);
  if (override) {
    res.writeHead(override.status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify(override.body ?? {}));
    return;
  }

  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  let body: unknown = path in DYNAMIC ? DYNAMIC[path]!(url) : path in FIXTURES ? FIXTURES[path] : { data: [] };
  // GAP-HR-LEAVE-03: the real GET /v1/hrms/leave-requests answers the opt-in
  // ?withMeta=1 with a { data, meta } envelope (LeaveRequestPageSchema, built by
  // services/hrms-service/src/modules/leave/routes.ts); only the bare-array
  // form is returned without it. /hr/leave asks for the envelope, so serve it
  // in the real shape or the page falls into its "couldn't load" error state.
  if (path === '/api/v1/hrms/leave-requests' && Array.isArray(body) && /[?&]withMeta=1\b/.test(req.url ?? '')) {
    const rows = body as Array<{ status: string }>;
    const statusCounts: Record<string, number> = {};
    for (const r of rows) statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1;
    body = {
      data: rows,
      meta: { page: 1, pageSize: 100, offset: 0, total: rows.length, hasMore: false, statusCounts },
    };
  }
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(body));
}

export default async function globalSetup(_config: FullConfig): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  // Expose server to globalTeardown via shared global
  (global as Record<string, unknown>).__e2eMockServer = server;
  console.log(`[e2e] Mock gateway listening on http://127.0.0.1:${PORT}`);

  // Also serve on 8080 so Next.js SSR (CIVITASONE_API_BASE_URL=http://localhost:8080) gets fixture data
  const server8080 = http.createServer(handler);
  let port8080Started = false;
  await new Promise<void>((resolve, reject) => {
    server8080.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        console.log('[e2e] port 8080 is already in use — SSR mock will NOT start');
        resolve();
      } else { reject(err); }
    });
    server8080.listen(8080, '127.0.0.1', () => {
      port8080Started = true;
      console.log('[e2e] SSR mock gateway listening on http://127.0.0.1:8080');
      resolve();
    });
  });
  if (port8080Started) {
    (global as Record<string, unknown>).__e2eMockServer8080 = server8080;
  }
}
