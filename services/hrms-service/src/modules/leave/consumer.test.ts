/**
 * TASK 2 — Leave approval flow unit tests
 *
 * Tests the leave consumer logic in isolation using vi.mock().
 * All DB, outbox, cache, and attendance side-effects are mocked.
 *
 * Covers:
 *  - leaveApply    → inserts leave_app, publishes leaveApplied + workflow.instance.create
 *  - leaveApprove  → status "approved", debit balance, leaveApproved + notification
 *  - leaveReject   → status "rejected", notification
 *  - Balance check → FAILED audit + applicant notice for INSUFFICIENT_LEAVE_BALANCE (no silent throw)
 *  - Status guard  → DomainError "INVALID_STATUS_TRANSITION" (approve already-approved)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { MemoryQueue } from "@civitasone/queue";
import { DomainError } from "./domain.js";

// ---------------------------------------------------------------------------
// Module mocks — must be declared before importing the consumer.
// ---------------------------------------------------------------------------

// Use vi.hoisted() so these variables are available inside vi.mock factories
// (which Vitest hoists to top-of-file).
const {
  mockTx,
  dbTransactionFn,
  enqueuedMessages,
  mockAlloc,
  findAllocByIdMock,
  findLeaveAppByIdMock,
  insertLeaveAppMock,
  updateLeaveAppMock,
  approveLeaveAppMock,
  debitLeaveBalanceMock,
  insertLeaveAllocMock,
  findAccumulationCapInputsTxMock,
} = vi.hoisted(() => {
  const _mockTx = {
    insert: vi.fn().mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) }),
    update: vi.fn().mockReturnValue({ set: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }) }),
    select: vi.fn().mockReturnValue({ from: vi.fn().mockReturnValue({ where: vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue([]) }) }) }),
  };
  const _dbTransactionFn = vi.fn(async (cb: (tx: unknown) => Promise<void>) => {
    await cb(_mockTx);
  });
  const _enqueuedMessages: Array<{ topic: string; payload: unknown }> = [];
  const _mockAlloc = {
    id: "alloc-1",
    tenantId: "tenant-1",
    employeeId: "emp-1",
    leaveTypeId: "lt-1",
    fy: "2025-26",
    totalDays: 20,
    balanceDays: 15,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: "actor-1",
    updatedBy: "actor-1",
    version: 1,
  };
  const _findAllocByIdMock = vi.fn(async () => _mockAlloc);
  const _findLeaveAppByIdMock = vi.fn(async () => null as any);
  const _insertLeaveAppMock = vi.fn(async () => undefined as any);
  const _updateLeaveAppMock = vi.fn(async () => undefined as any);
  // approveLeaveApp is the race-safe approve path (repo.ts) — distinct from
  // updateLeaveApp, which is still used for reject. It returns rowsAffected;
  // default to 1 (success) so the "already processed" guard doesn't trip.
  const _approveLeaveAppMock = vi.fn(async () => 1 as any);
  const _debitLeaveBalanceMock = vi.fn(async () => undefined as any);
  const _insertLeaveAllocMock = vi.fn(async () => undefined as any);
  // DOM-009: default — no tenant policy configured, leave code "EL" (matches
  // the default catalog's carryForward:true / maxAccumulation:300), so tests
  // that don't care about the cap get the pre-fix-equivalent "no lapse"
  // behavior unless they override it.
  const _findAccumulationCapInputsTxMock = vi.fn(async () => ({
    policyRow: null as any, leaveCode: "EL", employeeType: "permanent",
  }));
  return {
    mockTx: _mockTx,
    dbTransactionFn: _dbTransactionFn as any,
    enqueuedMessages: _enqueuedMessages,
    mockAlloc: _mockAlloc,
    findAllocByIdMock: _findAllocByIdMock as any,
    findLeaveAppByIdMock: _findLeaveAppByIdMock as any,
    insertLeaveAppMock: _insertLeaveAppMock as any,
    updateLeaveAppMock: _updateLeaveAppMock as any,
    approveLeaveAppMock: _approveLeaveAppMock as any,
    debitLeaveBalanceMock: _debitLeaveBalanceMock as any,
    insertLeaveAllocMock: _insertLeaveAllocMock as any,
    findAccumulationCapInputsTxMock: _findAccumulationCapInputsTxMock as any,
  };
});

// 1. Shared DB — intercept transactions.
vi.mock("../../shared/db.js", () => ({
  scopedRead: dbTransactionFn,
  db: { transaction: dbTransactionFn },
}));

// 2. Outbox — track published events.
vi.mock("../../shared/outbox.js", () => ({
  enqueue: vi.fn(async (_tx: unknown, msg: { topic: string; payload: unknown }) => {
    enqueuedMessages.push({ topic: msg.topic, payload: msg.payload });
  }),
  markProcessed: vi.fn(async () => true),
}));

// 3. Leave repo — controlled responses.
vi.mock("./repo.js", () => ({
  findTenantLeavePolicy: vi.fn(async () => null),
  findAllocById:    (...args: any[]) => findAllocByIdMock(...args),
  findLeaveAppById: (...args: any[]) => findLeaveAppByIdMock(...args),
  // Tx-scoped variants (fix/hrms-batch2-nested-tx-deadlock): the consumer now
  // reads through its own already-open transaction instead of the
  // scopedRead-based functions above, to avoid a nested-transaction
  // connection-pool deadlock under load. Forwarded to the SAME mocks.
  findAllocByIdTx:    (...args: any[]) => findAllocByIdMock(...args),
  findLeaveAppByIdTx: (...args: any[]) => findLeaveAppByIdMock(...args),
  insertLeaveApp:   (...args: any[]) => insertLeaveAppMock(...args),
  updateLeaveApp:   (...args: any[]) => updateLeaveAppMock(...args),
  approveLeaveApp:  (...args: any[]) => approveLeaveAppMock(...args),
  debitLeaveBalance: (...args: any[]) => debitLeaveBalanceMock(...args),
  insertLeaveAlloc: (...args: any[]) => insertLeaveAllocMock(...args),
  // DOM-009: tx-scoped lookup the leaveAllocate consumer uses to resolve the
  // tenant's admin-configured (or default) accumulation cap.
  findAccumulationCapInputsTx: (...args: any[]) => findAccumulationCapInputsTxMock(...args),
  // GAP-HR-LEAVE-APPLY-05: the apply consumer serialises per employee and
  // re-checks overlap in-transaction; no clash in these mock-only tests.
  lockEmployeeLeave: vi.fn(async () => undefined),
  findOverlappingLeaveAppsTx: vi.fn(async () => []),
  // stubs for type-checker
  insertLeaveType:  vi.fn(async () => undefined),
}));

// 4. Cache — no-op.
vi.mock("../../shared/infra.js", () => ({
  cache: {
    invalidate: vi.fn(async () => undefined),
    // GAP-HR-LEAVE-HISTORY-01: added so getLeaveApplicationsByEmp's cache
    // entries (one per employeeId+limit+offset, via listOrLoad) can all be
    // cleared together -- see queries.ts's own doc comment. Every handler
    // that used to call `cache.invalidate(cache.makeKey(tenantId,
    // "leave_apps_emp", employeeId))` now calls this instead; without this
    // mock entry those handlers throw (cache.invalidateResource is not a
    // function), which the queue's retry-on-error path then redelivers --
    // masquerading as "insertLeaveAppMock/updateLeaveAppMock called 3 times"
    // in totally unrelated tests rather than a clear "not a function" error.
    invalidateResource: vi.fn(async () => undefined),
    makeKey: vi.fn((...parts: string[]) => parts.join(":")),
  },
}));

// 5. Attendance leave-sync — no-op.
vi.mock("../attendance/leave-sync.js", () => ({
  markLeaveDaysOnAttendance: vi.fn(async () => undefined),
}));

// ---------------------------------------------------------------------------
// Now import the consumer AFTER mocks are declared.
// ---------------------------------------------------------------------------
import { registerLeaveConsumers } from "./consumer.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { markProcessed } from "../../shared/outbox.js";
import { cache } from "../../shared/infra.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const TENANT   = "10000000-aaaa-4000-8000-000000000001";
const ACTOR    = "20000000-bbbb-4000-8000-000000000001";
const EMP      = "30000000-cccc-4000-8000-000000000001";
const ALLOC_ID = "alloc-1";
const LT_ID    = "40000000-dddd-4000-8000-000000000001";

function makeMsg(type: string, payload: Record<string, unknown>) {
  return {
    messageId: randomUUID(),
    type,
    tenantId: TENANT,
    actorId: ACTOR,
    correlationId: `corr-${randomUUID()}`,
    schemaVersion: "1.0",
    payload,
  };
}

async function buildQueue(): Promise<MemoryQueue> {
  const q = new MemoryQueue();
  registerLeaveConsumers(q);
  await q.start();
  return q;
}

/** Wait for all in-flight async handlers to drain. */
const settle = () => new Promise<void>((r) => setTimeout(r, 100));

// ---------------------------------------------------------------------------
beforeEach(() => {
  vi.clearAllMocks();
  enqueuedMessages.length = 0;

  // Restore default alloc with sufficient balance.
  findAllocByIdMock.mockResolvedValue({ ...mockAlloc });

  // Default: leave app not found (overridden per test).
  findLeaveAppByIdMock.mockResolvedValue(null);

  // DOM-009: default — no tenant policy row, default EL catalog entry
  // (carryForward:true, maxAccumulation:300) — overridden per test.
  findAccumulationCapInputsTxMock.mockResolvedValue({ policyRow: null, leaveCode: "EL", employeeType: "permanent" });

  // db.transaction re-set to fire the callback by default.
  dbTransactionFn.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
    await cb(mockTx);
  });
});

// ---------------------------------------------------------------------------
describe("leaveApply command", () => {
  it("inserts leave_app with status 'pending'", async () => {
    const q = await buildQueue();
    const appId = randomUUID();
    await q.publish(
      COMMANDS.leaveApply,
      makeMsg(COMMANDS.leaveApply, {
        id: appId, tenantId: TENANT, employeeId: EMP,
        leaveTypeId: LT_ID, allocId: ALLOC_ID,
        fromDate: "2025-06-01", toDate: "2025-06-03", daysApplied: 3,
      }),
    );
    await settle();
    expect(insertLeaveAppMock).toHaveBeenCalledOnce();
    const insertedRow = insertLeaveAppMock.mock.calls[0]![1] as Record<string, unknown>;
    expect(insertedRow.id).toBe(appId);
    expect(insertedRow.status).toBe("pending");
    await q.stop();
  });

  it("publishes leaveApplied event", async () => {
    const q = await buildQueue();
    const appId = randomUUID();
    await q.publish(
      COMMANDS.leaveApply,
      makeMsg(COMMANDS.leaveApply, {
        id: appId, tenantId: TENANT, employeeId: EMP,
        leaveTypeId: LT_ID, allocId: ALLOC_ID,
        fromDate: "2025-06-01", toDate: "2025-06-03", daysApplied: 3,
      }),
    );
    await settle();
    const leaveApplied = enqueuedMessages.find((m) => m.topic === EVENTS.leaveApplied);
    expect(leaveApplied).toBeDefined();
    expect((leaveApplied!.payload as Record<string, unknown>).leaveAppId).toBe(appId);
    await q.stop();
  });

  it("publishes workflow.instance.create event", async () => {
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveApply,
      makeMsg(COMMANDS.leaveApply, {
        id: randomUUID(), tenantId: TENANT, employeeId: EMP,
        leaveTypeId: LT_ID, allocId: ALLOC_ID,
        fromDate: "2025-06-01", toDate: "2025-06-05", daysApplied: 5,
      }),
    );
    await settle();
    const wfCreate = enqueuedMessages.find((m) => m.topic === "workflow.instance.create");
    expect(wfCreate).toBeDefined();
    const wfPayload = wfCreate!.payload as Record<string, unknown>;
    expect(wfPayload.definitionCode).toBe("leave_approval");
    expect(wfPayload.refType).toBe("leave_app");
    await q.stop();
  });

  // GAP-HR-LEAVE-APPLY-04: this used to assert the consumer THREW a DomainError
  // inside the transaction -- a silent async failure (the applicant had already
  // been told "202 accepted"; the message just retried/dead-lettered). The
  // contract is now: nothing is inserted, no workflow is started, and the
  // failure is recorded as a FAILED audit event AND notified to the applicant.
  it("an INSUFFICIENT_LEAVE_BALANCE at consume time is observable (FAILED audit + applicant notice), inserts nothing, and no longer throws", async () => {
    // Balance is 15, requesting 20.
    findAllocByIdMock.mockResolvedValue({ ...mockAlloc, balanceDays: 15 });
    const q = await buildQueue();

    let caught: Error | null = null;
    dbTransactionFn.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
      try {
        await cb(mockTx);
      } catch (e) {
        caught = e as Error;
        throw e;
      }
    });

    const appId = randomUUID();
    await q.publish(
      COMMANDS.leaveApply,
      makeMsg(COMMANDS.leaveApply, {
        id: appId, tenantId: TENANT, employeeId: EMP,
        leaveTypeId: LT_ID, allocId: ALLOC_ID,
        fromDate: "2025-06-01", toDate: "2025-06-22", daysApplied: 20, // > balance of 15
      }),
    );
    await settle();

    expect(caught).toBeNull();
    expect(insertLeaveAppMock).not.toHaveBeenCalled();
    expect(enqueuedMessages.find((m) => m.topic === EVENTS.leaveApplied)).toBeUndefined();
    expect(enqueuedMessages.find((m) => m.topic === "workflow.instance.create")).toBeUndefined();
    const audit = enqueuedMessages.find((m) => m.topic === "audit.event.record");
    expect(audit?.payload).toMatchObject({
      resourceType: "leave_app", resourceId: appId, outcome: "failure",
      metadata: { reason: "INSUFFICIENT_LEAVE_BALANCE", requestedDays: 20, balanceDays: 15 },
    });
    const notice = enqueuedMessages.find((m) => m.topic === "notification.send");
    expect(notice?.payload).toMatchObject({ eventType: "hrms.leave.apply_failed", recipientId: EMP });
    await q.stop();
  });

  it("only the balance shortfall is handled that way - any other consumer error (e.g. a missing allocation) still throws", async () => {
    findAllocByIdMock.mockResolvedValue(null as never);
    const q = await buildQueue();

    let caught: Error | null = null;
    dbTransactionFn.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
      try {
        await cb(mockTx);
      } catch (e) {
        caught = e as Error;
        throw e;
      }
    });

    await q.publish(
      COMMANDS.leaveApply,
      makeMsg(COMMANDS.leaveApply, {
        id: randomUUID(), tenantId: TENANT, employeeId: EMP,
        leaveTypeId: LT_ID, allocId: ALLOC_ID,
        fromDate: "2025-06-01", toDate: "2025-06-03", daysApplied: 3,
      }),
    );
    await settle();
    expect(caught).not.toBeNull();
    expect((caught as unknown as Error).message).toMatch(/not found/);
    expect(enqueuedMessages.find((m) => m.topic === "audit.event.record")).toBeUndefined();
    await q.stop();
  });
});

// ---------------------------------------------------------------------------
describe("leaveApprove command", () => {
  const PENDING_APP = {
    id: "app-1",
    tenantId: TENANT,
    employeeId: EMP,
    leaveTypeId: LT_ID,
    allocId: ALLOC_ID,
    fromDate: "2025-06-01",
    toDate: "2025-06-03",
    daysApplied: 3,
    reason: null,
    approvedBy: null,
    status: "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: ACTOR,
    updatedBy: ACTOR,
    version: 1,
  };

  beforeEach(() => {
    findLeaveAppByIdMock.mockResolvedValue({ ...PENDING_APP });
  });

  it("updates leave app status to 'approved'", async () => {
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveApprove,
      makeMsg(COMMANDS.leaveApprove, { id: "app-1", tenantId: TENANT, approvedBy: ACTOR }),
    );
    await settle();
    expect(approveLeaveAppMock).toHaveBeenCalledOnce();
    const patch = approveLeaveAppMock.mock.calls[0]![2] as Record<string, unknown>;
    expect(patch.status).toBe("approved");
    await q.stop();
  });

  it("debits leave balance after approval", async () => {
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveApprove,
      makeMsg(COMMANDS.leaveApprove, { id: "app-1", tenantId: TENANT, approvedBy: ACTOR }),
    );
    await settle();
    expect(debitLeaveBalanceMock).toHaveBeenCalledOnce();
    const [, allocId, days] = debitLeaveBalanceMock.mock.calls[0]! as [unknown, string, number];
    expect(allocId).toBe(ALLOC_ID);
    expect(days).toBe(3);
    await q.stop();
  });

  it("publishes leaveApproved event", async () => {
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveApprove,
      makeMsg(COMMANDS.leaveApprove, { id: "app-1", tenantId: TENANT, approvedBy: ACTOR }),
    );
    await settle();
    const approved = enqueuedMessages.find((m) => m.topic === EVENTS.leaveApproved);
    expect(approved).toBeDefined();
    expect((approved!.payload as Record<string, unknown>).leaveAppId).toBe("app-1");
    await q.stop();
  });

  it("publishes notification on approval", async () => {
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveApprove,
      makeMsg(COMMANDS.leaveApprove, { id: "app-1", tenantId: TENANT, approvedBy: ACTOR }),
    );
    await settle();
    const notif = enqueuedMessages.find((m) => m.topic === "notification.send");
    expect(notif).toBeDefined();
    await q.stop();
  });

  it("over-balance approval is NOT left pending: settles as rejected, notifies, closes the task, no debit", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...PENDING_APP, daysApplied: 4 });
    findAllocByIdMock.mockResolvedValueOnce({ ...mockAlloc, balanceDays: 1 });
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveApprove,
      makeMsg(COMMANDS.leaveApprove, { id: "app-1", tenantId: TENANT, approvedBy: ACTOR }),
    );
    await settle();
    expect(debitLeaveBalanceMock).not.toHaveBeenCalled();
    expect(approveLeaveAppMock).not.toHaveBeenCalled();
    const patch = updateLeaveAppMock.mock.calls.at(-1)![2] as Record<string, unknown>;
    expect(patch.status).toBe("rejected");
    expect(String(patch.rejectionReason)).toContain("INSUFFICIENT_LEAVE_BALANCE");
    expect(enqueuedMessages.some((m) => m.topic === EVENTS.leaveApproved)).toBe(false);
    expect(enqueuedMessages.some((m) => m.topic === "notification.send")).toBe(true);
    await q.stop();
  });

  it("throws DomainError INVALID_STATUS_TRANSITION when approving an already-approved leave", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...PENDING_APP, status: "approved" });
    const q = await buildQueue();

    let caught: Error | null = null;
    dbTransactionFn.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => {
      try {
        await cb(mockTx);
      } catch (e) {
        caught = e as Error;
        throw e;
      }
    });

    await q.publish(
      COMMANDS.leaveApprove,
      makeMsg(COMMANDS.leaveApprove, { id: "app-1", tenantId: TENANT, approvedBy: ACTOR }),
    );
    await settle();
    expect(caught).not.toBeNull();
    expect(caught).toBeInstanceOf(DomainError);
    expect((caught as unknown as DomainError).code).toBe("INVALID_STATUS_TRANSITION");
    await q.stop();
  });
});

// ---------------------------------------------------------------------------
describe("leaveReject command", () => {
  const PENDING_APP = {
    id: "app-2",
    tenantId: TENANT,
    employeeId: EMP,
    leaveTypeId: LT_ID,
    allocId: ALLOC_ID,
    fromDate: "2025-07-01",
    toDate: "2025-07-02",
    daysApplied: 2,
    reason: null,
    approvedBy: null,
    status: "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: ACTOR,
    updatedBy: ACTOR,
    version: 1,
  };

  beforeEach(() => {
    findLeaveAppByIdMock.mockResolvedValue({ ...PENDING_APP });
  });

  it("updates leave app status to 'rejected'", async () => {
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveReject,
      makeMsg(COMMANDS.leaveReject, {
        id: "app-2", tenantId: TENANT, rejectedBy: ACTOR, reason: "Not approved",
      }),
    );
    await settle();
    expect(updateLeaveAppMock).toHaveBeenCalled();
    const rejectCall = updateLeaveAppMock.mock.calls.find(
      (c: any[]) => (c[2] as Record<string, unknown>)?.status === "rejected",
    );
    expect(rejectCall).toBeDefined();
    expect((rejectCall![2] as Record<string, unknown>).status).toBe("rejected");
    await q.stop();
  });

  it("W8: stores the approver's reason on the application row", async () => {
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveReject,
      makeMsg(COMMANDS.leaveReject, {
        id: "app-2", tenantId: TENANT, rejectedBy: ACTOR, reason: "  Audit closing week, reapply after 5 October ",
      }),
    );
    await settle();
    const rejectCall = updateLeaveAppMock.mock.calls.find(
      (c: any[]) => (c[2] as Record<string, unknown>)?.status === "rejected",
    );
    expect((rejectCall![2] as Record<string, unknown>).rejectionReason).toBe("Audit closing week, reapply after 5 October");
    await q.stop();
  });

  it("publishes notification on rejection", async () => {
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveReject,
      makeMsg(COMMANDS.leaveReject, {
        id: "app-2", tenantId: TENANT, rejectedBy: ACTOR, reason: "Policy violation",
      }),
    );
    await settle();
    const notif = enqueuedMessages.find((m) => m.topic === "notification.send");
    expect(notif).toBeDefined();
    await q.stop();
  });

  it("does NOT publish leaveApproved event on rejection", async () => {
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveReject,
      makeMsg(COMMANDS.leaveReject, {
        id: "app-2", tenantId: TENANT, rejectedBy: ACTOR, reason: "No reason",
      }),
    );
    await settle();
    const approved = enqueuedMessages.find((m) => m.topic === EVENTS.leaveApproved);
    expect(approved).toBeUndefined();
    await q.stop();
  });

  it("does NOT debit leave balance on rejection", async () => {
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveReject,
      makeMsg(COMMANDS.leaveReject, {
        id: "app-2", tenantId: TENANT, rejectedBy: ACTOR, reason: "No reason",
      }),
    );
    await settle();
    expect(debitLeaveBalanceMock).not.toHaveBeenCalled();
    await q.stop();
  });

  // HR direct reject, then the workflow reject dispatch for the same leave:
  // the second must be an idempotent no-op, not a throw into the DLQ.
  it("a second reject (workflow after HR direct) on an already-rejected leave is a silent no-op", async () => {
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveReject, makeMsg(COMMANDS.leaveReject, { id: "app-2", tenantId: TENANT, rejectedBy: ACTOR, reason: "HR direct" }));
    await settle();
    expect(updateLeaveAppMock).toHaveBeenCalledTimes(1);
    expect(enqueuedMessages.filter((m) => m.topic === "notification.send")).toHaveLength(1);

    // the row is now rejected; the workflow dispatch (different messageId) arrives
    findLeaveAppByIdMock.mockResolvedValue({ ...PENDING_APP, status: "rejected" });
    const processed = vi.mocked(markProcessed);
    const callsBefore = processed.mock.calls.length;
    await q.publish(COMMANDS.leaveReject, makeMsg(COMMANDS.leaveReject, { id: "app-2", tenantId: TENANT, rejectedBy: ACTOR, reason: "workflow" }));
    await settle();
    expect(processed.mock.calls.length).toBe(callsBefore + 1); // handled once, not retried/redelivered
    expect(updateLeaveAppMock).toHaveBeenCalledTimes(1);      // no second write
    expect(enqueuedMessages.filter((m) => m.topic === "notification.send")).toHaveLength(1); // no second notification
    expect(enqueuedMessages.filter((m) => m.topic === "audit.event.record")).toHaveLength(1);
    await q.stop();
  });

  it.each(["approved", "cancelled"])("a reject for a leave already '%s' is a logged no-op (no write, no notification, no throw)", async (status) => {
    findLeaveAppByIdMock.mockResolvedValue({ ...PENDING_APP, status });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveReject, makeMsg(COMMANDS.leaveReject, { id: "app-2", tenantId: TENANT, rejectedBy: ACTOR, reason: "late" }));
    await settle();
    expect(updateLeaveAppMock).not.toHaveBeenCalled();
    expect(enqueuedMessages).toHaveLength(0);
    await q.stop();
  });

  it("replaying the SAME messageId does not reject or notify twice", async () => {
    const processedIds = new Set<string>();
    vi.mocked(markProcessed).mockImplementation(async (_tx: unknown, id: string) => {
      if (processedIds.has(id)) return false;
      processedIds.add(id);
      return true;
    });
    const q = await buildQueue();
    const msg = makeMsg(COMMANDS.leaveReject, { id: "app-2", tenantId: TENANT, rejectedBy: ACTOR, reason: "once" });
    await q.publish(COMMANDS.leaveReject, msg);
    await q.publish(COMMANDS.leaveReject, msg);
    await settle();
    expect(updateLeaveAppMock).toHaveBeenCalledTimes(1);
    expect(enqueuedMessages.filter((m) => m.topic === "notification.send")).toHaveLength(1);
    vi.mocked(markProcessed).mockImplementation(async () => true);
    await q.stop();
  });
});

// ---------------------------------------------------------------------------
// DOM-009 — leaveAllocate: EL (and any carry-forward-eligible) accumulation
// cap must actually be enforced (capped + lapsed) when a balance is
// credited, not merely warned about at apply-time.
// ---------------------------------------------------------------------------
describe("leaveAllocate command", () => {
  it("inserts the allocation unchanged when within the cap (no lapse)", async () => {
    findAccumulationCapInputsTxMock.mockResolvedValue({
      policyRow: null, leaveCode: "EL", employeeType: "permanent",
    });
    const q = await buildQueue();
    const allocId = "alloc-within-cap";
    await q.publish(
      COMMANDS.leaveAllocate,
      makeMsg(COMMANDS.leaveAllocate, {
        id: allocId, tenantId: TENANT, employeeId: EMP, leaveTypeId: LT_ID,
        fy: "2025-26", totalDays: 200, balanceDays: 200,
      }),
    );
    await settle();
    expect(insertLeaveAllocMock).toHaveBeenCalledOnce();
    const inserted = insertLeaveAllocMock.mock.calls[0]![1] as Record<string, unknown>;
    expect(inserted.totalDays).toBe(200);
    expect(inserted.balanceDays).toBe(200);
    const lapse = enqueuedMessages.find((m) => (m.payload as any)?.action === "lapse");
    expect(lapse).toBeUndefined();
    await q.stop();
  });

  it("enforces an admin-edited cap: caps the balance and records a lapse (DoD)", async () => {
    // HR admin edited this tenant's EL policy down to a 250-day cap via
    // policy-admin-routes.ts (persisted to hrms_leave_policy_rules). An
    // allocation crediting the employee to 260 days must be capped to 250,
    // not silently accepted as it was before this fix.
    findAccumulationCapInputsTxMock.mockResolvedValue({
      policyRow: { carryForward: true, maxAccumulation: 250 } as any,
      leaveCode: "EL",
      employeeType: "permanent",
    });
    const q = await buildQueue();
    const allocId = "alloc-admin-cap";
    await q.publish(
      COMMANDS.leaveAllocate,
      makeMsg(COMMANDS.leaveAllocate, {
        id: allocId, tenantId: TENANT, employeeId: EMP, leaveTypeId: LT_ID,
        fy: "2025-26", totalDays: 260, balanceDays: 260,
      }),
    );
    await settle();

    expect(insertLeaveAllocMock).toHaveBeenCalledOnce();
    const inserted = insertLeaveAllocMock.mock.calls[0]![1] as Record<string, unknown>;
    // The actual mutation: capped, not just a warning.
    expect(inserted.totalDays).toBe(250);
    expect(inserted.balanceDays).toBe(250);

    // Audit trail for the lapse, matching this file's existing
    // action/resourceType/resourceId/outcome/metadata audit-event shape.
    const lapse = enqueuedMessages.find((m) => (m.payload as any)?.action === "lapse");
    expect(lapse).toBeDefined();
    const payload = lapse!.payload as Record<string, unknown>;
    expect(payload.service).toBe("hrms");
    expect(payload.resourceType).toBe("leave_alloc");
    expect(payload.resourceId).toBe(allocId);
    expect(payload.outcome).toBe("success");
    expect((payload.metadata as Record<string, unknown>).lapsedDays).toBe(10);
    expect((payload.metadata as Record<string, unknown>).maxAccumulation).toBe(250);
    await q.stop();
  });

  it("falls back to the default 300-day EL cap when no tenant policy is configured (parity)", async () => {
    findAccumulationCapInputsTxMock.mockResolvedValue({
      policyRow: null, leaveCode: "EL", employeeType: "permanent",
    });
    const q = await buildQueue();
    const allocId = "alloc-default-cap";
    await q.publish(
      COMMANDS.leaveAllocate,
      makeMsg(COMMANDS.leaveAllocate, {
        id: allocId, tenantId: TENANT, employeeId: EMP, leaveTypeId: LT_ID,
        fy: "2025-26", totalDays: 310, balanceDays: 310,
      }),
    );
    await settle();
    const inserted = insertLeaveAllocMock.mock.calls[0]![1] as Record<string, unknown>;
    expect(inserted.totalDays).toBe(300);
    expect(inserted.balanceDays).toBe(300);
    const lapse = enqueuedMessages.find((m) => (m.payload as any)?.action === "lapse");
    expect((lapse!.payload as any).metadata.lapsedDays).toBe(10);
    await q.stop();
  });

  it("does not cap a leave type whose effective policy has carryForward:false", async () => {
    // CL (Casual Leave) never carries forward — even a totalDays value above
    // its small default maxAccumulation (8) must not be treated as a lapse;
    // that cap concept only applies to carry-forward-eligible leave types.
    findAccumulationCapInputsTxMock.mockResolvedValue({
      policyRow: null, leaveCode: "CL", employeeType: "permanent",
    });
    const q = await buildQueue();
    await q.publish(
      COMMANDS.leaveAllocate,
      makeMsg(COMMANDS.leaveAllocate, {
        id: "alloc-cl", tenantId: TENANT, employeeId: EMP, leaveTypeId: LT_ID,
        fy: "2025-26", totalDays: 8, balanceDays: 8,
      }),
    );
    await settle();
    const inserted = insertLeaveAllocMock.mock.calls[0]![1] as Record<string, unknown>;
    expect(inserted.totalDays).toBe(8);
    const lapse = enqueuedMessages.find((m) => (m.payload as any)?.action === "lapse");
    expect(lapse).toBeUndefined();
    await q.stop();
  });
});

// ---------------------------------------------------------------------------
// Live-audit bug: a leave application whose workflow.instance.create request
// came back rejected (e.g. the tenant has no active "leave_approval"
// workflow.definitions row) used to sit on status "pending" forever — no
// workflow.tasks row was ever created for it, and nothing told either the
// applicant or HR. These tests cover the fix: hrms-service now subscribes to
// workflow-service's "workflow.instance.rejected" event and reacts.
describe("WORKFLOW_INSTANCE_REJECTED subscriber (routing-failure visibility)", () => {
  const PENDING_APP = {
    id: "app-rf-1",
    tenantId: TENANT,
    employeeId: EMP,
    leaveTypeId: LT_ID,
    allocId: ALLOC_ID,
    fromDate: "2025-06-01",
    toDate: "2025-06-03",
    daysApplied: 3,
    reason: null,
    approvedBy: null,
    status: "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: ACTOR,
    updatedBy: ACTOR,
    version: 1,
  };

  const WORKFLOW_INSTANCE_REJECTED = "workflow.instance.rejected";

  it("moves a still-pending leave application to routing_failed", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...PENDING_APP });
    const q = await buildQueue();
    await q.publish(
      WORKFLOW_INSTANCE_REJECTED,
      makeMsg(WORKFLOW_INSTANCE_REJECTED, {
        instanceId: "wf-1", reason: "unknown_definition", definitionCode: "leave_approval",
        refType: "leave_app", refId: PENDING_APP.id,
      }),
    );
    await settle();
    expect(updateLeaveAppMock).toHaveBeenCalledOnce();
    const [, updatedId, patch] = updateLeaveAppMock.mock.calls[0]!;
    expect(updatedId).toBe(PENDING_APP.id);
    expect((patch as Record<string, unknown>).status).toBe("routing_failed");
    await q.stop();
  });

  it("enqueues an audit record and a notification to the applicant", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...PENDING_APP });
    const q = await buildQueue();
    await q.publish(
      WORKFLOW_INSTANCE_REJECTED,
      makeMsg(WORKFLOW_INSTANCE_REJECTED, {
        instanceId: "wf-1", reason: "unknown_definition", definitionCode: "leave_approval",
        refType: "leave_app", refId: PENDING_APP.id,
      }),
    );
    await settle();
    const audit = enqueuedMessages.find((m) => m.topic === "audit.event.record" && (m.payload as any)?.action === "routing_failed");
    expect(audit).toBeDefined();
    expect((audit!.payload as any).resourceId).toBe(PENDING_APP.id);
    const notification = enqueuedMessages.find((m) => m.topic === "notification.send");
    expect(notification).toBeDefined();
    expect((notification!.payload as any).recipientId ?? (notification!.payload as any).recipient).toBe(PENDING_APP.employeeId);
    await q.stop();
  });

  it("ignores the event for a different refType (e.g. another domain's workflow instance)", async () => {
    const q = await buildQueue();
    await q.publish(
      WORKFLOW_INSTANCE_REJECTED,
      makeMsg(WORKFLOW_INSTANCE_REJECTED, {
        instanceId: "wf-2", reason: "unknown_definition", definitionCode: "finance_approval",
        refType: "finance_bill", refId: "bill-1",
      }),
    );
    await settle();
    expect(updateLeaveAppMock).not.toHaveBeenCalled();
    await q.stop();
  });

  it("does not clobber a leave application that was already actioned through another path", async () => {
    // e.g. HR approved it directly before this (stale/replayed) rejection
    // event arrived — the real decision must win, not a late system signal.
    findLeaveAppByIdMock.mockResolvedValue({ ...PENDING_APP, status: "approved" });
    const q = await buildQueue();
    await q.publish(
      WORKFLOW_INSTANCE_REJECTED,
      makeMsg(WORKFLOW_INSTANCE_REJECTED, {
        instanceId: "wf-3", reason: "unknown_definition", definitionCode: "leave_approval",
        refType: "leave_app", refId: PENDING_APP.id,
      }),
    );
    await settle();
    expect(updateLeaveAppMock).not.toHaveBeenCalled();
    await q.stop();
  });

  it("no-ops when the referenced leave application cannot be found", async () => {
    findLeaveAppByIdMock.mockResolvedValue(null);
    const q = await buildQueue();
    await q.publish(
      WORKFLOW_INSTANCE_REJECTED,
      makeMsg(WORKFLOW_INSTANCE_REJECTED, {
        instanceId: "wf-4", reason: "unknown_definition", definitionCode: "leave_approval",
        refType: "leave_app", refId: "does-not-exist",
      }),
    );
    await settle();
    expect(updateLeaveAppMock).not.toHaveBeenCalled();
    await q.stop();
  });
});

// ---------------------------------------------------------------------------
// CLOS3-S5-18: every status-changing handler must clear the cached leave-requests
// page/list (resource "leave_request_detail", read by listLeaveRequestDetails and
// getLeaveRequestPage incl. the status-count tiles), not just the per-employee keys.
describe("leave_request_detail cache invalidation", () => {
  const APP = {
    id: "app-inv-1", tenantId: TENANT, employeeId: EMP, leaveTypeId: LT_ID, allocId: ALLOC_ID,
    fromDate: "2025-06-01", toDate: "2025-06-03", daysApplied: 3, reason: null, approvedBy: null,
    status: "pending", createdAt: new Date(), updatedAt: new Date(), createdBy: ACTOR, updatedBy: ACTOR, version: 1,
  };
  const invalidatedResources = () =>
    (cache.invalidateResource as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => [c[0], c[1]]);

  it("leaveApply invalidates leave_request_detail", async () => {
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveApply, makeMsg(COMMANDS.leaveApply, {
      id: randomUUID(), tenantId: TENANT, employeeId: EMP, leaveTypeId: LT_ID, allocId: ALLOC_ID,
      fromDate: "2025-06-01", toDate: "2025-06-03", daysApplied: 3,
    }));
    await settle();
    expect(invalidatedResources()).toContainEqual([TENANT, "leave_request_detail"]);
    await q.stop();
  });

  it("workflow-rejected (routing_failed) invalidates leave_request_detail", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...APP });
    const q = await buildQueue();
    await q.publish("workflow.instance.rejected", makeMsg("workflow.instance.rejected", {
      instanceId: "wf-1", reason: "unknown_definition", definitionCode: "leave_approval",
      refType: "leave_app", refId: APP.id,
    }));
    await settle();
    expect(invalidatedResources()).toContainEqual([TENANT, "leave_request_detail"]);
    await q.stop();
  });

  it("leaveApprove invalidates leave_request_detail", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...APP });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveApprove, makeMsg(COMMANDS.leaveApprove, { id: APP.id, tenantId: TENANT, approvedBy: ACTOR }));
    await settle();
    expect(invalidatedResources()).toContainEqual([TENANT, "leave_request_detail"]);
    // D1: whole-resource sweep so cached list pages (keyed by limit/offset) are not stale.
    expect(invalidatedResources()).toContainEqual([TENANT, "leave_apps_emp"]);
    await q.stop();
  });

  it("leaveReject invalidates leave_request_detail", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...APP });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveReject, makeMsg(COMMANDS.leaveReject, { id: APP.id, tenantId: TENANT, rejectedBy: ACTOR, reason: "no" }));
    await settle();
    expect(invalidatedResources()).toContainEqual([TENANT, "leave_request_detail"]);
    // D1: whole-resource sweep so cached list pages (keyed by limit/offset) are not stale.
    expect(invalidatedResources()).toContainEqual([TENANT, "leave_apps_emp"]);
    await q.stop();
  });

  it("leaveCancel invalidates leave_request_detail", async () => {
    mockTx.select.mockReturnValueOnce({
      from: () => ({ where: () => ({ limit: async () => [{ ...APP }] }) }),
    });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveCancel, makeMsg(COMMANDS.leaveCancel, { id: APP.id, tenantId: TENANT }));
    await settle();
    expect(invalidatedResources()).toContainEqual([TENANT, "leave_request_detail"]);
    await q.stop();
  });

  it("an already-cancelled leave (no-op) does not invalidate", async () => {
    mockTx.select.mockReturnValueOnce({
      from: () => ({ where: () => ({ limit: async () => [{ ...APP, status: "cancelled" }] }) }),
    });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveCancel, makeMsg(COMMANDS.leaveCancel, { id: APP.id, tenantId: TENANT }));
    await settle();
    expect(invalidatedResources()).not.toContainEqual([TENANT, "leave_request_detail"]);
    await q.stop();
  });
});

// ---------------------------------------------------------------------------
// F125 (UAT T4): a direct manager / HR decision used to leave the leave_app's
// leave_approval instance active with a pending "Reporting Officer Approval"
// task in the approvals inbox. The decision now enqueues
// workflow.instance.close_by_ref in its own transaction; no-op paths do not.
// ---------------------------------------------------------------------------
describe("F125 — a direct leave decision closes its workflow approval (close_by_ref)", () => {
  const CLOSE = "workflow.instance.close_by_ref";
  const APP = {
    id: "app-f125", tenantId: TENANT, employeeId: EMP, leaveTypeId: LT_ID, allocId: ALLOC_ID,
    fromDate: "2025-08-01", toDate: "2025-08-02", daysApplied: 2, reason: null, approvedBy: null,
    status: "pending", createdAt: new Date(), updatedAt: new Date(), createdBy: ACTOR, updatedBy: ACTOR, version: 1,
  };
  const closes = () => enqueuedMessages.filter((m) => m.topic === CLOSE).map((m) => m.payload);
  const cancelReads = (row: Record<string, unknown>) => mockTx.select.mockReturnValueOnce({
    from: () => ({ where: () => ({ limit: async () => [row] }) }),
  });

  it("approve enqueues close_by_ref { leave_app, id, approve }", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...APP });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveApprove, makeMsg(COMMANDS.leaveApprove, { id: APP.id, tenantId: TENANT, approvedBy: ACTOR }));
    await settle();
    expect(closes()).toEqual([{ tenantId: TENANT, refType: "leave_app", refId: APP.id, decision: "approve" }]);
    await q.stop();
  });

  it("reject enqueues close_by_ref { leave_app, id, reject, reason }", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...APP });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveReject, makeMsg(COMMANDS.leaveReject, { id: APP.id, tenantId: TENANT, rejectedBy: ACTOR, reason: "project deadline" }));
    await settle();
    expect(closes()).toEqual([{ tenantId: TENANT, refType: "leave_app", refId: APP.id, decision: "reject", reason: "project deadline" }]);
    await q.stop();
  });

  it("a concurrent duplicate approve (LEAVE_ALREADY_PROCESSED) closes nothing", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...APP });
    approveLeaveAppMock.mockResolvedValueOnce(0);
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveApprove, makeMsg(COMMANDS.leaveApprove, { id: APP.id, tenantId: TENANT, approvedBy: ACTOR }));
    await settle();
    // the mocked enqueue records even inside a tx that later rolls back, so
    // this proves the close is never even attempted on the losing worker
    expect(closes()).toEqual([]);
    await q.stop();
  });

  it("an approve refused by the status guard (already approved) closes nothing", async () => {
    findLeaveAppByIdMock.mockResolvedValue({ ...APP, status: "approved" });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveApprove, makeMsg(COMMANDS.leaveApprove, { id: APP.id, tenantId: TENANT, approvedBy: ACTOR }));
    await settle();
    expect(closes()).toEqual([]);
    await q.stop();
  });

  it.each(["rejected", "approved", "cancelled"])("a reject for a leave already '%s' (no-op) closes nothing", async (status) => {
    findLeaveAppByIdMock.mockResolvedValue({ ...APP, status });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveReject, makeMsg(COMMANDS.leaveReject, { id: APP.id, tenantId: TENANT, rejectedBy: ACTOR, reason: "late" }));
    await settle();
    expect(closes()).toEqual([]);
    await q.stop();
  });

  it("a replayed reject (same messageId) closes once", async () => {
    const seen = new Set<string>();
    vi.mocked(markProcessed).mockImplementation(async (_tx: unknown, id: string) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    findLeaveAppByIdMock.mockResolvedValue({ ...APP });
    const q = await buildQueue();
    const msg = makeMsg(COMMANDS.leaveReject, { id: APP.id, tenantId: TENANT, rejectedBy: ACTOR, reason: "once" });
    await q.publish(COMMANDS.leaveReject, msg);
    await q.publish(COMMANDS.leaveReject, msg);
    await settle();
    expect(closes()).toHaveLength(1);
    vi.mocked(markProcessed).mockImplementation(async () => true);
    await q.stop();
  });

  it("cancelling a still-pending leave closes its approval as reject with the cancel reason", async () => {
    cancelReads({ ...APP });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveCancel, makeMsg(COMMANDS.leaveCancel, { id: APP.id, tenantId: TENANT, reason: "plans changed" }));
    await settle();
    expect(closes()).toEqual([{ tenantId: TENANT, refType: "leave_app", refId: APP.id, decision: "reject", reason: "cancelled: plans changed" }]);
    await q.stop();
  });

  it("a body-less cancel of a pending leave still closes, with a default reason", async () => {
    cancelReads({ ...APP });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveCancel, makeMsg(COMMANDS.leaveCancel, { id: APP.id, tenantId: TENANT }));
    await settle();
    expect(closes()).toEqual([{ tenantId: TENANT, refType: "leave_app", refId: APP.id, decision: "reject", reason: "leave application cancelled" }]);
    await q.stop();
  });

  it.each(["approved", "draft", "cancelled"])("cancelling a '%s' leave sends no close_by_ref", async (status) => {
    cancelReads({ ...APP, status, daysApplied: 0 });
    const q = await buildQueue();
    await q.publish(COMMANDS.leaveCancel, makeMsg(COMMANDS.leaveCancel, { id: APP.id, tenantId: TENANT, reason: "x" }));
    await settle();
    expect(closes()).toEqual([]);
    await q.stop();
  });
});
