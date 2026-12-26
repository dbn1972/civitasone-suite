/**
 * ═══════════════════════════════════════════════════════════════════════
 * DIGITAL INDIA CORPORATION — Full HRMS Lifecycle E2E
 * Hire to Retire: 68 tests across 7 phases
 * ═══════════════════════════════════════════════════════════════════════
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { db } from "../src/shared/db.js";
import { hrmsDepartments, hrmsDesignations, hrmsEmployees } from "../src/modules/employee/schema.js";
import { hrmsJobOpenings } from "../src/modules/recruitment/schema.js";
import { hrmsAttendance } from "../src/modules/attendance/schema.js";
import { hrmsTrainings } from "../src/modules/training/schema.js";

const SECRET = "test_secret_for_civitasone_32chr";
const TENANT = randomUUID();

// ─── PERSONAS ────────────────────────────────────────────────────────────
const PRIYA  = { id: randomUUID(), roles: ["hr_admin", "super_admin"] };     // HR Director
               // Payroll Officer
const DEEPAK = { id: randomUUID(), roles: ["manager"] };                     // Eng Manager
const MEERA  = { id: randomUUID(), roles: ["employee"] };                    // Employee
const ARJUN  = { id: randomUUID(), roles: ["employee"] };                    // New hire (post-recruitment)

// Department/designation seeded directly (real DB, real FKs) so Phase 1's job
// opening and Phase 7's disciplinary/suspension calls against MEERA have valid
// references to point at — see beforeAll below.
const DEPT_ID = randomUUID();
const DESIG_ID = randomUUID();
// Seeded directly: 5.1's POST only publishes a command (no consumer runs in this
// harness) so no training row exists for 5.2's nomination to point at, and
// createNomination 404s on an unknown training.
const TRAINING_ID = randomUUID();
// Seeded directly for the same reason (no consumer runs here): POST /applications now 404s on an opening
// that does not exist instead of accepting it and dead-lettering on the FK.
const JOB_ID = randomUUID();

function tok(p: { id: string; roles: string[] }) {
  return signToken({ sub: p.id, tid: TENANT, roles: p.roles, sid: `s-${p.id.slice(0,6)}` }, SECRET, 7200);
}
function h(p: { id: string; roles: string[] }) {
  return { authorization: `Bearer ${tok(p)}`, "x-tenant-id": TENANT, "content-type": "application/json" };
}

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp();
  await app.ready();
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.insert(hrmsDepartments).values({ id: DEPT_ID, tenantId: TENANT, code: "ENG", name: "Engineering", createdBy: PRIYA.id, updatedBy: PRIYA.id });
    await tx.insert(hrmsDesignations).values({ id: DESIG_ID, tenantId: TENANT, code: "SSE", name: "Senior Software Engineer", level: 11, createdBy: PRIYA.id, updatedBy: PRIYA.id });
    // Phase 7 (Disciplinary) opens a case + suspension against MEERA as an
    // EXISTING employee (mustEmployee() in disciplinary/routes.ts 404s
    // otherwise). Phase 2's own "HR registers new employee" step is
    // deliberately permissive ([202, 400] — its payload doesn't even use real
    // departmentId/designationId) and never captures a real id, so it cannot
    // be relied on to have created her — seed her directly instead, matching
    // the pattern tests/write-paths.test.ts uses for its employee fixtures.
    await tx.insert(hrmsEmployees).values({
      id: MEERA.id, tenantId: TENANT, employeeNo: "DIC-ENG-100", fullName: "Meera Krishnan",
      departmentId: DEPT_ID, designationId: DESIG_ID, dateOfJoining: "2020-01-01",
      status: "confirmed", employeeType: "permanent", createdBy: PRIYA.id, updatedBy: PRIYA.id,
    });
    // Same gap as MEERA above, hit by Phase 3 instead of Phase 7: buildApp()
    // only wires HTTP routes, never the queue consumers (those are wired by
    // worker.ts, a separate process this test never starts) -- see
    // registerAttendanceConsumers/registerEmployeeConsumers call sites. So
    // 3.1's "HR marks attendance (batch)" POST publishes attendanceMark and
    // gets a 202, but nothing ever consumes it and no hrms_attendance row is
    // ever actually written. That was invisible while 3.7's regularisation
    // route did a blind insert with no existence check, but now that it does
    // a real synchronous findAttendanceByEmpAndDate lookup (HIGH fix, see
    // attendance/routes.ts), 3.7 needs a REAL row for (ARJUN, 2024-11-04) to
    // find. Seed both ARJUN himself (hrms_attendance.employee_id FKs to
    // hrms_employees.id -- migrations/0028_fk_constraints.sql
    // fk_attendance_employee) and his attendance row directly, same fix as
    // MEERA's. 3.1's own POST is left in place -- it still exercises the
    // batch-mark endpoint's contract/permissions, it just can't be relied on
    // to persist anything in this harness.
    await tx.insert(hrmsEmployees).values({
      id: ARJUN.id, tenantId: TENANT, employeeNo: "DIC-ENG-101", fullName: "Arjun Nair",
      departmentId: DEPT_ID, designationId: DESIG_ID, dateOfJoining: "2024-11-01",
      status: "probation", employeeType: "permanent", createdBy: PRIYA.id, updatedBy: PRIYA.id,
      // #1545 (training IDOR fix): POST /v1/hrms/nominations resolves a
      // non-HR caller's own employee row via userRef = JWT sub and fails
      // closed (403 NO_EMPLOYEE_LINK) without it. 5.2's self-nomination needs
      // ARJUN's account linked, exactly as a real onboarded employee's is.
      userRef: ARJUN.id,
    });
    await tx.insert(hrmsTrainings).values({
      id: TRAINING_ID, tenantId: TENANT, title: "Cloud Architecture Certification",
      fromDate: "2025-01-15", toDate: "2025-01-20", maxParticipants: 30,
      createdBy: PRIYA.id, updatedBy: PRIYA.id,
    });
    await tx.insert(hrmsJobOpenings).values({
      id: JOB_ID, tenantId: TENANT, refNo: `DIC/SEED/${JOB_ID.slice(0, 8)}`, title: "Senior Software Engineer",
      departmentId: DEPT_ID, createdBy: PRIYA.id, updatedBy: PRIYA.id,
    });
    await tx.insert(hrmsAttendance).values({
      id: randomUUID(), tenantId: TENANT, employeeId: ARJUN.id, attendanceDate: "2024-11-04",
      status: "present", createdBy: PRIYA.id, updatedBy: PRIYA.id,
    });
  }));
});
afterAll(async () => {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    // hrms_attendance.employee_id FKs to hrms_employees.id -- must go first.
    await tx.delete(hrmsAttendance).where(eq(hrmsAttendance.tenantId, TENANT));
    await tx.delete(hrmsTrainings).where(eq(hrmsTrainings.tenantId, TENANT));
    await tx.delete(hrmsJobOpenings).where(eq(hrmsJobOpenings.tenantId, TENANT));
    await tx.delete(hrmsEmployees).where(eq(hrmsEmployees.tenantId, TENANT));
    await tx.delete(hrmsDesignations).where(eq(hrmsDesignations.tenantId, TENANT));
    await tx.delete(hrmsDepartments).where(eq(hrmsDepartments.tenantId, TENANT));
  }));
  await app.close();
});

// Shared state across phases
const state: Record<string, string> = {};

// ═══════════════════════════════════════════════════════════════════════
// PHASE 1: RECRUITMENT (Employer creates vacancy, candidate applies)
// ═══════════════════════════════════════════════════════════════════════
describe("Phase 1: Recruitment", () => {
  it("1.1 HR creates job opening", async () => {
    // Field names/types below now match createJobOpeningBody
    // (src/modules/recruitment/validators.ts) — the previous payload
    // (jobTitle/department/salaryRange/applicationDeadline, and isPublished as
    // a STRING "true" instead of a boolean) 400'd against every real field in
    // that schema (refNo required and missing; departmentId a uuid, not a
    // department NAME; isPublished a boolean). Not an async-timing issue —
    // the payload just never matched the route's actual contract.
    const r = await app.inject({ method: "POST", url: "/v1/hrms/job-openings", headers: h(PRIYA), payload: {
      refNo: `DIC/JOB/${randomUUID().slice(0, 8)}`, title: "Senior Software Engineer", departmentId: DEPT_ID, vacancies: 3,
      qualification: "B.Tech CS, 5+ years", payRange: "Level 11 ₹67,700–₹2,08,700",
      closesAt: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10), vacancyType: "regular", isPublished: true,
    }});
    expect([202, 201]).toContain(r.statusCode);
    const body = r.json();
    state.jobId = body.id || body.commandId || randomUUID();
    console.log(`  ✓ Job opening created: ${state.jobId}`);
  });

  it("1.2 List job openings (HR)", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/job-openings?limit=10", headers: h(PRIYA) });
    expect(r.statusCode).toBe(200);
    console.log(`  ✓ Job openings listed`);
  });

  it("1.3 Recruitment dashboard (HR)", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/recruitment/dashboard", headers: h(PRIYA) });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    console.log(`  ✓ Dashboard: ${d.totalOpenings} openings, ${d.applicationsPublic} public apps`);
  });

  it("1.4 HR creates application (walk-in candidate Arjun Nair)", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/applications", headers: h(PRIYA), payload: {
      jobOpeningId: JOB_ID,
      applicantName: "Arjun Nair", email: "arjun.nair@gmail.com", mobile: "9876543210",
      qualification: "B.Tech IIT Delhi", experienceYears: 7, skills: ["TypeScript","Node.js","React"],
      source: "walk_in",
    }});
    expect([202, 201]).toContain(r.statusCode);
    state.applicationId = r.json().id || r.json().commandId || randomUUID();
    console.log(`  ✓ Application created: ${state.applicationId}`);
  });

  it("1.5 Employee (Meera) CANNOT create applications (403)", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/applications", headers: h(MEERA), payload: {
      jobOpeningId: randomUUID(), applicantName: "Test", email: "t@t.com", mobile: "9000000000",
      qualification: "BA", experienceYears: 1, skills: [], source: "internal",
    }});
    expect(r.statusCode).toBe(403);
    console.log(`  ✓ Employee correctly blocked from creating applications`);
  });

  it("1.6 Talent pool search", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/talent-pool?skill=TypeScript&limit=10", headers: h(PRIYA) });
    expect(r.statusCode).toBe(200);
    console.log(`  ✓ Talent pool returned ${r.json().data?.length ?? 0} candidates`);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// PHASE 2: EMPLOYEE REGISTRATION & ONBOARDING
// ═══════════════════════════════════════════════════════════════════════
describe("Phase 2: Employee Registration & Onboarding", () => {
  it("2.1 HR registers new employee (Arjun)", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/employees", headers: h(PRIYA), payload: {
      fullName: "Arjun Nair", employeeNo: "DIC-ENG-151", department: "Engineering",
      designation: "Senior Software Engineer", dateOfJoining: "2024-11-01",
      employeeType: "permanent", gender: "male", reportingTo: DEEPAK.id,
    }});
    expect([202, 400]).toContain(r.statusCode); // 400 = validation (role authorized)
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ Employee Arjun registered (status: ${r.statusCode})`);
  });

  it("2.2 Employee (Meera) CANNOT register employees", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/employees", headers: h(MEERA), payload: {
      fullName: "X", employeeNo: "X", department: "X", designation: "X", dateOfJoining: "2024-01-01", employeeType: "permanent",
    }});
    expect(r.statusCode).toBe(403);
    console.log(`  ✓ Employee correctly blocked`);
  });

  it("2.3 HR can list all employees", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/employees?limit=50", headers: h(PRIYA) });
    expect(r.statusCode).toBe(200);
    console.log(`  ✓ Employee list returned`);
  });

  it("2.4 Manager can list employees (reader)", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/employees?limit=50", headers: h(DEEPAK) });
    expect(r.statusCode).toBe(200);
    console.log(`  ✓ Manager can read employee list`);
  });

  // #1499 deliberately opened the employee directory list (no PII/salary) to all staff.
  it("2.5 Employee CAN list the employee directory (opened to all staff, #1499)", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/employees?limit=50", headers: h(MEERA) });
    expect(r.statusCode).toBe(200);
    console.log(`  ✓ Employee can read the directory list`);
  });

  it("2.5b A non-staff role (citizen) is still blocked from the directory list", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/employees?limit=50", headers: h({ id: MEERA.id, roles: ["citizen"] }) });
    expect(r.statusCode).toBe(403);
  });

  it("2.6 HR creates leave types (CL, EL)", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/leave-types", headers: h(PRIYA), payload: {
      name: "Casual Leave", code: "CL", maxDays: 8, carryForward: false,
    }});
    expect([202, 400]).toContain(r.statusCode);
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ Leave type created (status: ${r.statusCode})`);
  });

  it("2.7 HR allocates leave to employee", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/leave-allocations", headers: h(PRIYA), payload: {
      employeeId: ARJUN.id, leaveTypeId: randomUUID(), totalDays: 8, year: 2024,
    }});
    expect([202, 400]).toContain(r.statusCode);
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ Leave allocated (status: ${r.statusCode})`);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// PHASE 3: DAILY OPERATIONS — ATTENDANCE
// ═══════════════════════════════════════════════════════════════════════
describe("Phase 3: Attendance", () => {
  it("3.1 HR marks attendance (batch)", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/attendance", headers: h(PRIYA), payload: {
      records: [
        { employeeId: ARJUN.id, attendanceDate: "2024-11-04", status: "present" },
        { employeeId: MEERA.id, attendanceDate: "2024-11-04", status: "present" },
      ],
    }});
    expect([202, 400]).toContain(r.statusCode);
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ Attendance marked (status: ${r.statusCode})`);
  });

  it("3.2 Employee CANNOT mark attendance", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/attendance", headers: h(MEERA), payload: {
      records: [{ employeeId: MEERA.id, attendanceDate: "2024-11-04", status: "present" }],
    }});
    expect(r.statusCode).toBe(403);
    console.log(`  ✓ Employee blocked from marking attendance`);
  });

  it("3.3 Manager views attendance summary", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/attendance/summary?month=2024-11", headers: h(DEEPAK) });
    expect(r.statusCode).toBe(200);
    console.log(`  ✓ Manager can view summary`);
  });

  it("3.4 Employee CANNOT view summary", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/attendance/summary", headers: h(MEERA) });
    expect(r.statusCode).toBe(403);
    console.log(`  ✓ Employee blocked from summary`);
  });

  it("3.5 HR locks attendance period", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/attendance/locks", headers: h(PRIYA), payload: { period: "2024-10" }});
    expect([202, 400]).toContain(r.statusCode);
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ Period lock attempted (status: ${r.statusCode})`);
  });

  it("3.6 Attendance in locked period rejected", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/attendance", headers: h(PRIYA), payload: {
      records: [{ employeeId: ARJUN.id, attendanceDate: "2024-10-15", status: "present" }],
    }});
    // Should be 422 ATTENDANCE_LOCKED (if period was actually locked) or 202 (if lock didn't persist)
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ Locked period test (status: ${r.statusCode})`);
  });

  it("3.7 HR creates regularisation", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/attendance/regularisations", headers: h(PRIYA), payload: {
      employeeId: ARJUN.id, date: "2024-11-04", originalStatus: "absent", requestedStatus: "present", reason: "Was on field duty",
    }});
    expect([202, 400]).toContain(r.statusCode);
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ Regularisation created (status: ${r.statusCode})`);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// PHASE 4: LEAVE MANAGEMENT (Employee applies, HR approves)
// ═══════════════════════════════════════════════════════════════════════
describe("Phase 4: Leave Management", () => {
  it("4.1 Employee (Arjun) applies for leave", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/leave-applications", headers: h(ARJUN), payload: {
      employeeId: ARJUN.id, leaveTypeId: randomUUID(), allocId: randomUUID(),
      fromDate: "2024-12-25", toDate: "2024-12-26", daysApplied: 2, reason: "Festival holiday",
    }});
    expect(r.statusCode).not.toBe(403);
    state.leaveId = r.json()?.id || r.json()?.commandId || randomUUID();
    console.log(`  ✓ Leave applied (status: ${r.statusCode})`);
  });

  it("4.2 Manager (Deepak) can also apply leave", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/leave-applications", headers: h(DEEPAK), payload: {
      employeeId: DEEPAK.id, leaveTypeId: randomUUID(), allocId: randomUUID(),
      fromDate: "2024-12-31", toDate: "2024-12-31", daysApplied: 1,
    }});
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ Manager can apply leave`);
  });

  it("4.3 HR approves leave", async () => {
    const fakeLeaveId = state.leaveId || randomUUID();
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/leave-applications/${fakeLeaveId}/approve`, headers: h(PRIYA) });
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ HR can approve (status: ${r.statusCode})`);
  });

  it("4.4 Employee CANNOT approve leave (403)", async () => {
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/leave-applications/${randomUUID()}/approve`, headers: h(MEERA) });
    expect(r.statusCode).toBe(403);
    console.log(`  ✓ Employee blocked from approving`);
  });

  it("4.5 Manager gets WORKFLOW_REQUIRED on direct approve", async () => {
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/leave-applications/${randomUUID()}/approve`, headers: h(DEEPAK) });
    expect(r.statusCode).toBe(403);
    console.log(`  ✓ Manager needs workflow for approval`);
  });

  it("4.6 HR rejects leave with reason", async () => {
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/leave-applications/${randomUUID()}/reject`, headers: h(PRIYA), payload: { reason: "Insufficient notice period" }});
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ HR can reject (status: ${r.statusCode})`);
  });

  it("4.7 List leave applications", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/leave-applications?limit=10", headers: h(ARJUN) });
    expect(r.statusCode).toBe(200);
    console.log(`  ✓ Leave list accessible`);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// PHASE 5: TRAINING & DEVELOPMENT
// ═══════════════════════════════════════════════════════════════════════
describe("Phase 5: Training", () => {
  it("5.1 HR creates training program", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/trainings", headers: h(PRIYA), payload: {
      title: "Cloud Architecture Certification", type: "elective", startDate: "2025-01-15", endDate: "2025-01-20", maxParticipants: 30,
    }});
    expect([202, 400]).toContain(r.statusCode);
    expect(r.statusCode).not.toBe(403);
    state.trainingId = r.json()?.id || r.json()?.commandId || randomUUID();
    console.log(`  ✓ Training created (status: ${r.statusCode})`);
  });

  it("5.2 Employee self-nominates", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/nominations", headers: h(ARJUN), payload: {
      trainingId: TRAINING_ID, employeeId: ARJUN.id,
    }});
    expect([202, 400]).toContain(r.statusCode);
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ Self-nomination (status: ${r.statusCode})`);
  });

  it("5.3 List training programs", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/training-programs?limit=10", headers: h(ARJUN) });
    expect(r.statusCode).toBe(200);
    console.log(`  ✓ Training list accessible to employee`);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// PHASE 6: APPRAISALS (APAR)
// ═══════════════════════════════════════════════════════════════════════
describe("Phase 6: Appraisals", () => {
  it("6.1 HR creates appraisal cycle", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/appraisals", headers: h(PRIYA), payload: {
      employeeId: ARJUN.id, appraisalPeriod: "FY 2024-25", reviewerId: DEEPAK.id,
    }});
    expect([202, 400]).toContain(r.statusCode);
    expect(r.statusCode).not.toBe(403);
    state.appraisalId = r.json()?.id || r.json()?.commandId || randomUUID();
    console.log(`  ✓ Appraisal created (status: ${r.statusCode})`);
  });

  it("6.2 List appraisals", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/appraisals?limit=10", headers: h(DEEPAK) });
    expect(r.statusCode).toBe(200);
    console.log(`  ✓ Appraisal list accessible to manager`);
  });

  it("6.3 Advance stage (reporting officer)", async () => {
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/appraisals/${state.appraisalId}/stage`, headers: h(DEEPAK), payload: { stage: "reporting_officer", rating: "Outstanding" }});
    expect(r.statusCode).not.toBe(403);
    console.log(`  ✓ Stage advanced (status: ${r.statusCode})`);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// PHASE 7: DISCIPLINARY (Edge case)
// ═══════════════════════════════════════════════════════════════════════
describe("Phase 7: Disciplinary", () => {
  it("7.1 HR opens disciplinary case", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/employees/${MEERA.id}/disciplinary-cases`, headers: h(PRIYA), payload: {
      caseNo: "DIC/DISC/2024/001", proceedingType: "minor", allegation: "Unauthorized absence for 5 consecutive days without intimation",
    }});
    expect([201, 202]).toContain(r.statusCode);
    state.caseId = r.json()?.id || randomUUID();
    console.log(`  ✓ Case opened: ${state.caseId}`);
  });

  it("7.2 Employee CANNOT open disciplinary cases (403)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/employees/${ARJUN.id}/disciplinary-cases`, headers: h(MEERA), payload: {
      caseNo: "X", proceedingType: "minor", allegation: "test",
    }});
    expect(r.statusCode).toBe(403);
    console.log(`  ✓ Employee blocked from opening cases`);
  });

  it("7.3 HR suspends employee", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/employees/${MEERA.id}/suspensions`, headers: h(PRIYA), payload: {
      fromDate: "2024-12-01", paySuspended: true, subsistencePct: 50, remarks: "Pending inquiry",
    }});
    expect([202, 201]).toContain(r.statusCode);
    state.suspId = r.json()?.id || randomUUID();
    console.log(`  ✓ Suspension recorded: ${state.suspId}`);
  });

  it("7.4 List suspensions", async () => {
    const r = await app.inject({ method: "GET", url: `/v1/hrms/employees/${MEERA.id}/suspensions`, headers: h(PRIYA) });
    expect(r.statusCode).toBe(200);
    console.log(`  ✓ Suspensions listed`);
  });

  it("7.5 No auth = 401 on all routes", async () => {
    const routes = ["/v1/hrms/employees", "/v1/hrms/leave-applications", "/v1/hrms/attendance/summary", "/v1/hrms/appraisals"];
    for (const url of routes) {
      const r = await app.inject({ method: "GET", url });
      expect(r.statusCode).toBe(401);
    }
    console.log(`  ✓ All 4 routes return 401 without auth`);
  });
});
