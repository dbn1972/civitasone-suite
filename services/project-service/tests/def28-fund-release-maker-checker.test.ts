/**
 * DEF-28: project fund release maker-checker.
 *  - creation inserts PENDING and emits NO approved event (no downstream effect)
 *  - requester cannot approve/return own release (command 403 + consumer defence)
 *  - distinct approver approves -> approved + fundReleaseApproved emitted
 *  - distinct approver returns -> returned + reservation released + returned event
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { MemoryQueue } from "@civitasone/queue";
import { drainAllQueues } from "../../../vitest.drain";

const { mockTx, dbTransactionFn, enqueuedMessages, markProcessedMock, publish, repoMock } = vi.hoisted(() => {
  const _mockTx = {};
  return {
    mockTx: _mockTx,
    dbTransactionFn: vi.fn(async (cb: (tx: unknown) => Promise<void>) => { await cb(_mockTx); }) as any,
    enqueuedMessages: [] as Array<{ topic: string; payload: any }>,
    markProcessedMock: vi.fn(async () => true),
    publish: vi.fn(async () => undefined),
    repoMock: {
      findFundReleaseById: vi.fn(),
      findFundReleaseByIdTx: vi.fn(),
      lockComponentByIdTx: vi.fn(),
      insertFundRelease: vi.fn(async () => undefined),
      updateFundReleaseTx: vi.fn(async () => undefined),
      decidePendingFundReleaseTx: vi.fn(async () => true),
      incrementComponentReleasedTx: vi.fn(async () => undefined),
      incrementSchemeReleasedTx: vi.fn(async () => undefined),
    },
  };
});

vi.mock("../src/shared/db.js", () => ({ db: { transaction: dbTransactionFn } }));
vi.mock("@civitasone/db", () => ({
  runWithTenant: async (_t: string, fn: () => Promise<unknown>) => fn(),
  withTenantConsumer: (handler: (msg: unknown) => Promise<void>) => handler,
}));
vi.mock("../src/shared/outbox.js", () => ({
  enqueue: vi.fn(async (_tx: unknown, msg: { topic: string; payload: unknown }) => { enqueuedMessages.push({ topic: msg.topic, payload: msg.payload }); }),
  markProcessed: (...a: any[]) => (markProcessedMock as any)(...a),
}));
vi.mock("../src/shared/infra.js", () => ({
  queue: { publish: (...a: unknown[]) => (publish as any)(...a) },
  cache: { invalidate: vi.fn(async () => undefined), makeKey: (...p: string[]) => p.join(":") },
}));
vi.mock("../src/modules/scheme/repo.js", () => repoMock);

import { approveFundRelease, returnFundRelease } from "../src/modules/scheme/commands.js";
import { registerSchemeConsumers } from "../src/modules/scheme/consumer.js";
import { COMMANDS, EVENTS } from "../src/topics.js";

const TENANT = "10000000-aaaa-4000-8000-000000000001";
const MAKER = "20000000-bbbb-4000-8000-00000000000a";
const CHECKER = "20000000-bbbb-4000-8000-00000000000b";
const settle = () => drainAllQueues();
const ctxOf = (actorId: string) => ({ tenantId: TENANT, actorId, correlationId: "c", roles: [] }) as never;
const topics = () => enqueuedMessages.map((m) => m.topic);

beforeEach(() => {
  vi.clearAllMocks();
  enqueuedMessages.length = 0;
  markProcessedMock.mockResolvedValue(true);
  repoMock.decidePendingFundReleaseTx.mockResolvedValue(true);
  dbTransactionFn.mockImplementation(async (cb: (tx: unknown) => Promise<void>) => { await cb(mockTx); });
});

describe("DEF-28 create -> pending", () => {
  it("inserts PENDING, emits no approved event / no disbursement", async () => {
    const q = new MemoryQueue();
    registerSchemeConsumers(q as never); await q.start();
    repoMock.lockComponentByIdTx.mockResolvedValue({ allocationMinor: 1000n, releasedMinor: 0n });
    const id = randomUUID();
    await q.publish(COMMANDS.fundReleaseCreate, {
      messageId: id, type: COMMANDS.fundReleaseCreate, tenantId: TENANT, actorId: MAKER, correlationId: "c", schemaVersion: "1.0",
      payload: { id, tenantId: TENANT, schemeId: randomUUID(), componentId: randomUUID(), releaseNo: "R-1", amountMinor: 500 },
    } as never);
    await settle();
    await q.stop();
    expect(repoMock.insertFundRelease).toHaveBeenCalledWith(mockTx, expect.objectContaining({ status: "pending", createdBy: MAKER }));
    expect(topics()).not.toContain(EVENTS.fundReleaseApproved);
    expect(topics()).not.toContain(EVENTS.fundReleaseDisbursed);
    expect(repoMock.incrementSchemeReleasedTx).not.toHaveBeenCalled();
  });
});

describe("DEF-28 approve / return maker-checker", () => {
  const rId = randomUUID(); const schemeId = randomUUID();
  const pending = { id: rId, schemeId, componentId: randomUUID(), createdBy: MAKER, status: "pending", amountMinor: 500n, toEntity: "agency", version: 1 };

  it("command: requester approving own release -> 403 SOD_VIOLATION, nothing published", async () => {
    repoMock.findFundReleaseById.mockResolvedValue(pending);
    await expect(approveFundRelease(ctxOf(MAKER), schemeId, rId, {})).rejects.toMatchObject({ status: 403, code: "SOD_VIOLATION" });
    await expect(returnFundRelease(ctxOf(MAKER), schemeId, rId, { reason: "x" })).rejects.toMatchObject({ status: 403, code: "SOD_VIOLATION" });
    expect(publish).not.toHaveBeenCalled();
  });

  it("command: non-pending release -> 409", async () => {
    repoMock.findFundReleaseById.mockResolvedValue({ ...pending, status: "approved" });
    await expect(approveFundRelease(ctxOf(CHECKER), schemeId, rId, {})).rejects.toMatchObject({ status: 409, code: "FUND_RELEASE_NOT_PENDING" });
    expect(publish).not.toHaveBeenCalled();
  });

  it("command: distinct approver publishes the approve command", async () => {
    repoMock.findFundReleaseById.mockResolvedValue(pending);
    await approveFundRelease(ctxOf(CHECKER), schemeId, rId, {});
    expect(publish).toHaveBeenCalledWith(COMMANDS.fundReleaseApprove, expect.objectContaining({ actorId: CHECKER }));
  });

  it("consumer: forged self-approval does not flip status, emits sod_violation", async () => {
    const q = new MemoryQueue();
    registerSchemeConsumers(q as never); await q.start();
    repoMock.findFundReleaseByIdTx.mockResolvedValue(pending);
    await q.publish(COMMANDS.fundReleaseApprove, {
      messageId: randomUUID(), type: COMMANDS.fundReleaseApprove, tenantId: TENANT, actorId: MAKER, correlationId: "c", schemaVersion: "1.0",
      payload: { rId, tenantId: TENANT, schemeId },
    } as never);
    await settle();
    await q.stop();
    expect(repoMock.decidePendingFundReleaseTx).not.toHaveBeenCalled();
    expect(topics()).toContain(EVENTS.fundReleaseSodViolation);
    expect(topics()).not.toContain(EVENTS.fundReleaseApproved);
  });

  it("consumer: distinct approver -> approved + approved event", async () => {
    const q = new MemoryQueue();
    registerSchemeConsumers(q as never); await q.start();
    repoMock.findFundReleaseByIdTx.mockResolvedValue(pending);
    await q.publish(COMMANDS.fundReleaseApprove, {
      messageId: randomUUID(), type: COMMANDS.fundReleaseApprove, tenantId: TENANT, actorId: CHECKER, correlationId: "c", schemaVersion: "1.0",
      payload: { rId, tenantId: TENANT, schemeId },
    } as never);
    await settle();
    await q.stop();
    expect(repoMock.decidePendingFundReleaseTx).toHaveBeenCalledWith(mockTx, rId, TENANT, expect.objectContaining({ status: "approved", sanctionedBy: CHECKER }));
    expect(topics()).toContain(EVENTS.fundReleaseApproved);
  });

  it("consumer: lost the conditional update (already decided) -> no-op: no event, no allocation change", async () => {
    const q = new MemoryQueue();
    registerSchemeConsumers(q as never); await q.start();
    repoMock.findFundReleaseByIdTx.mockResolvedValue(pending);
    repoMock.decidePendingFundReleaseTx.mockResolvedValue(false);
    for (const [type, extra] of [[COMMANDS.fundReleaseApprove, {}], [COMMANDS.fundReleaseReturn, { reason: "r" }]] as const) {
      await q.publish(type, {
        messageId: randomUUID(), type, tenantId: TENANT, actorId: CHECKER, correlationId: "c", schemaVersion: "1.0",
        payload: { rId, tenantId: TENANT, schemeId, ...extra },
      } as never);
    }
    await settle();
    await q.stop();
    expect(repoMock.incrementComponentReleasedTx).not.toHaveBeenCalled();
    expect(topics()).not.toContain(EVENTS.fundReleaseApproved);
    expect(topics()).not.toContain(EVENTS.fundReleaseReturned);
  });

  it("consumer: distinct checker returns -> returned, reservation released, returned event", async () => {
    const q = new MemoryQueue();
    registerSchemeConsumers(q as never); await q.start();
    repoMock.findFundReleaseByIdTx.mockResolvedValue(pending);
    await q.publish(COMMANDS.fundReleaseReturn, {
      messageId: randomUUID(), type: COMMANDS.fundReleaseReturn, tenantId: TENANT, actorId: CHECKER, correlationId: "c", schemaVersion: "1.0",
      payload: { rId, tenantId: TENANT, schemeId, reason: "wrong component" },
    } as never);
    await settle();
    await q.stop();
    expect(repoMock.decidePendingFundReleaseTx).toHaveBeenCalledWith(mockTx, rId, TENANT, expect.objectContaining({ status: "returned" }));
    expect(repoMock.incrementComponentReleasedTx).toHaveBeenCalledWith(mockTx, pending.componentId, -500n);
    expect(topics()).toContain(EVENTS.fundReleaseReturned);
    expect(topics()).not.toContain(EVENTS.fundReleaseApproved);
  });
});
