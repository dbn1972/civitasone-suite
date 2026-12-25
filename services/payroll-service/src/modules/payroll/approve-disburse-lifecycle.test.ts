import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { MemoryQueue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import type { RequestContext } from "@civitasone/types";
import { db, sqlClient } from "../../shared/db.js";
import { queue } from "../../shared/infra.js";
import * as repo from "./repo.js";
import { registerPayrollConsumers } from "./consumer.js";
import { approveRun, disburseRun } from "./commands.js";

// Beneficiary master (HRMS payroll-input) is external; drive it per test.
const masterRows = vi.hoisted(() => ({ current: new Map<string, { fullName: string; bankAccountNo: string | null; bankIfsc: string | null }>() }));
vi.mock("../bank-transfer/beneficiaries.js", async (orig) => ({
  ...(await orig<typeof import("../bank-transfer/beneficiaries.js")>()),
  loadBeneficiaryMaster: async () => masterRows.current,
}));

// commands.ts's approveRun/disburseRun publish through the shared `queue`
// singleton exported by shared/infra.js (created once via createQueue()).
// registerPayrollConsumers MUST subscribe on that SAME instance - a separate
// `new MemoryQueue()` here would never see those publishes.
const memQueue = queue as unknown as MemoryQueue;

/**
 * REGRESSION (payroll-approve-disburse-noop campaign): PATCH .../approve and
 * .../disburse returned 202 with a real command id, but payroll_runs.status /
 * approved_at / disbursed_at never actually changed in the database — a
 * super_admin attempt against a run in a valid pre-approval state still saw
 * no-op. No existing test exercised registerPayrollConsumers' runApprove /
 * runDisburse handlers at all (consumer.ts is excluded from this service's
 * coverage thresholds), so this bug shipped with zero regression coverage.
 *
 * This test runs the REAL consumer (registerPayrollConsumers) against a REAL
 * Postgres (RLS-enforced), driven through a REAL MemoryQueue — i.e. it
 * exercises the actual async CQRS path end to end, not a mocked repo.
 */
describe("payroll run approve/disburse lifecycle (REGRESSION: silent no-op)", () => {
  const tenantId = randomUUID();
  const creatorId = randomUUID();
  const approverId = randomUUID(); // distinct from creator - avoids SELF_APPROVAL_FORBIDDEN
  // GAP-PAYROLL-DETAIL-02: the person who approved a run may not also disburse it
  // (MAKER_CHECKER_VIOLATION), so disbursement is done by a third user here.
  const disburserId = randomUUID();
  const runId = randomUUID();
  const structureId = randomUUID();
  const employeeId = randomUUID();
  // Non-zero, realistic slip amounts - exercises the totalGross > 0n GL-accrual
  // enqueue branch in runApprove (skipped entirely by an all-zero run) and a
  // genuine (non-trivial) reconciliation in runDisburse, not just the 0n === 0n
  // case a zero-slip run would trivially satisfy.
  const grossMinor = 5_000_000n; // Rs 50,000.00
  const netPayMinor = 4_200_000n; // Rs 42,000.00

  beforeAll(async () => {
    registerPayrollConsumers(queue);
    await queue.start();

    // Seed a run directly in "computed" - the valid pre-approval state per
    // domain.ts's assertRunStatusTransition state machine
    // (draft -> processing -> computed -> approved -> disbursed; UAT L2-N3) - bypassing
    // full HRMS-dependent employee processing, which is irrelevant to this
    // bug (createRun/processPayrollRun are not in question here). A real
    // slip is seeded alongside it so approve/disburse exercise their
    // non-zero-amount branches, not just the degenerate all-zero case.
    await runWithTenant(tenantId, () =>
      db.transaction(async (tx) => {
        await repo.insertRun(tx, {
          id: runId,
          tenantId,
          runNo: "TEST-APPROVE-DISBURSE-1",
          month: "2026-09",
          departmentId: null,
          structureId,
          runType: "regular",
          ddoCode: null,
          totalGrossMinor: 0n,
          totalNetMinor: 0n,
          currency: "INR",
          status: "computed",
          createdBy: creatorId,
          updatedBy: creatorId,
        });
        await repo.insertSlip(tx, {
          id: randomUUID(),
          tenantId,
          runId,
          employeeId,
          employeeNo: "EMP-TEST-1",
          basicMinor: 3_000_000n,
          grossMinor,
          totalDeductionsMinor: grossMinor - netPayMinor,
          netPayMinor,
          currency: "INR",
          components: [{ code: "BASIC", name: "Basic", type: "earning", amountMinor: 3000000 }],
          status: "computed",
          createdBy: creatorId,
          updatedBy: creatorId,
        });
      }),
    );
  });

  afterAll(async () => {
    await queue.stop();
    await sqlClient.end();
  });

  // HTTP layer runs commands inside the tenant context (scopedRead needs it); mirror that.
  const inTenant = async <T,>(fn: () => Promise<T>): Promise<T> => runWithTenant(tenantId, fn);

  async function drain(): Promise<void> {
    await memQueue.drain();
  }

  function superAdminCtx(actorId: string = approverId): RequestContext {
    return {
      tenantId,
      actorId,
      actorType: "user",
      roles: ["super_admin"],
      correlationId: randomUUID(),
    };
  }

  it("approve genuinely updates status to 'approved' and sets approved_at in the database", async () => {
    await approveRun(superAdminCtx(), runId);
    await drain();

    const row = await runWithTenant(tenantId, () => db.transaction((tx) => repo.findRunByIdTx(tx, runId)));
    expect(row).not.toBeNull();
    expect(row?.status).toBe("approved");
    expect(row?.approvedAt).not.toBeNull();
    expect(row?.approvedBy).toBe(approverId);
    expect(row?.totalGrossMinor).toBe(grossMinor);
    expect(row?.totalNetMinor).toBe(netPayMinor);
  });

  it("disburse is REJECTED (422 BANK_DETAILS_MISSING) and the run stays approved when a slip has no usable bank details", async () => {
    for (const bad of [
      { fullName: "A", bankAccountNo: null, bankIfsc: "HDFC0001234" },
      { fullName: "A", bankAccountNo: "123456789012", bankIfsc: "BAD" },
      { fullName: "A", bankAccountNo: "123456789012", bankIfsc: null },
    ]) {
      masterRows.current = new Map([[employeeId, bad]]);
      await expect(inTenant(() => disburseRun(superAdminCtx(disburserId), runId))).rejects.toMatchObject({ status: 422, code: "BANK_DETAILS_MISSING" });
    }
    masterRows.current = new Map(); // employee absent from the master
    await expect(inTenant(() => disburseRun(superAdminCtx(disburserId), runId))).rejects.toMatchObject({ status: 422 });
    await drain();
    const row = await runWithTenant(tenantId, () => db.transaction((tx) => repo.findRunByIdTx(tx, runId)));
    expect(row?.status).toBe("approved");
    expect(row?.disbursedAt).toBeNull();
  });

  it("disburse genuinely updates status to 'disbursed' and sets disbursed_at in the database", async () => {
    masterRows.current = new Map([[employeeId, { fullName: "Emp One", bankAccountNo: "123456789012", bankIfsc: "hdfc0001234" }]]);
    // UAT: a run with payable slips and no bank file / transfer cannot be disbursed (no payment artifact would exist) ...
    await expect(inTenant(() => disburseRun(superAdminCtx(disburserId), runId))).rejects.toMatchObject({ status: 409, code: "NO_BANK_FILE_ISSUED" });
    // ... unless the salary is stated to be paid outside the system, with a reason.
    await expect(inTenant(() => disburseRun(superAdminCtx(disburserId), runId, undefined, true))).rejects.toMatchObject({ status: 422, code: "REASON_REQUIRED" });
    await inTenant(() => disburseRun(superAdminCtx(disburserId), runId, "Paid by treasury cheque batch TC-2026-114 on 29 Jan", true));
    await drain();

    const row = await runWithTenant(tenantId, () => db.transaction((tx) => repo.findRunByIdTx(tx, runId)));
    expect(row).not.toBeNull();
    expect(row?.status).toBe("disbursed");
    expect(row?.disbursedAt).not.toBeNull();
  });
});
