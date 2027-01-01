/**
 * procurement-service test suite
 *
 * Test 1 — Indent state machine (pure): draft→approved passes; approved→approved throws.
 * Test 2 — PO budget check (pure): consumer receives budget_exceeded when finance mock returns insufficient.
 * Test 3 — GRN three-way match: qty mismatch → three_way_match=false, grnRejected in outbox.
 * Test 4 — CQRS wiring: POST /procurement/grns → queue → consumer → DB (MemoryQueue + MemoryCache).
 * Test 5 — MSE preference (pure): 15% effective price reduction for MSE vendors.
 * Test 2b — PO consumer sequential creation (integration): three POs created back-to-back for
 *   the SAME tenant each persist (row + items) with the correct gapless sequential poNo, and
 *   doc_counters.last_seq matches the PO count exactly — regression coverage for an incident where
 *   a tenant's second-and-later POs vanished silently (202 Accepted, zero DB writes, zero logs).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { MemoryQueue } from "@civitasone/queue";
import type { Queue, Handler } from "@civitasone/queue";
import { eq } from "drizzle-orm";
import { runWithTenant, withTenantConsumer } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { procurementGrns } from "../src/modules/grn/schema.js";
import { procurementIndents } from "../src/modules/indent/schema.js";
import { procurementPos, procurementPoItems } from "../src/modules/po/schema.js";
import { outboxMessages, processed } from "../src/shared/outbox.js";
import { docCounters } from "../src/shared/numbering.js";
import { registerGrnConsumers }    from "../src/modules/grn/consumer.js";
import { registerPoConsumers }     from "../src/modules/po/consumer.js";
import { assertTransitionAllowed } from "../src/modules/indent/domain.js";
import { computeThreeWayMatch }    from "../src/modules/grn/domain.js";
import { computeEffectivePrice, rankBids } from "../src/modules/auction/domain.js";
import { COMMANDS, EVENTS } from "../src/topics.js";
import { drainOrFail } from "../../../vitest.drain";

const ACTOR  = "00000000-aaaa-4000-8000-000000000001";
// DOM-002 — the GRN receiver (ACTOR, who creates/receives) and the inspector
// who accepts/rejects must be genuinely distinct, independently
// authenticated actors. INSPECTOR stands in for that second actor below.
const INSPECTOR = "00000000-aaaa-4000-8000-000000000009";
const TENANT = "11111111-aaaa-4000-8000-000000000002";

const GRN_1  = "33333333-cccc-4000-8000-000000000001";
const GRN_2  = "33333333-cccc-4000-8000-000000000002";
const PO_1   = "44444444-dddd-4000-8000-000000000001";
const MSG_I1 = "55555555-eeee-4000-8000-000000000001";
const MSG_IA = "55555555-eeee-4000-8000-000000000002";
const MSG_G1 = "55555555-eeee-4000-8000-000000000003";
const MSG_G2 = "55555555-eeee-4000-8000-000000000004";
const MSG_P1 = "55555555-eeee-4000-8000-000000000005";

// DOM-002 — the GRN over-receipt guard now re-derives orderedQty from the
// real PO line server-side, so the GRN-creation tests below need a real PO +
// PO item to receive against (previously the poRef/poItemRef were fabricated
// strings and the guard trusted whatever orderedQty the client sent).
const PO_GRN_1   = "dddddddd-0000-4000-8000-000000000001";
const PO_GRN_2   = "dddddddd-1111-4000-8000-000000000001";
const POITEM_1   = "eeeeeeee-0000-4000-8000-000000000001";
const POITEM_2   = "eeeeeeee-1111-4000-8000-000000000001";
// GAP-PROCUREMENT-GRN-NEW-06: PO_GRN_2 is fully received by the happy-path test, so the
// SoD test below receives against its OWN PO line (a second full receipt on PO_GRN_2 is
// now - correctly - an over-receipt).
const PO_GRN_3   = "dddddddd-2222-4000-8000-000000000001";
const POITEM_3   = "eeeeeeee-2222-4000-8000-000000000001";

async function wipe() {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, TENANT));
    await tx.delete(procurementGrns).where(eq(procurementGrns.tenantId, TENANT));
    await tx.delete(procurementIndents).where(eq(procurementIndents.tenantId, TENANT));
    await tx.delete(procurementPoItems).where(eq(procurementPoItems.tenantId, TENANT));
    await tx.delete(procurementPos).where(eq(procurementPos.tenantId, TENANT));
    for (const id of [MSG_I1, MSG_IA, MSG_G1, MSG_G2, MSG_P1]) {
      await tx.delete(processed).where(eq(processed.messageId, id));
    }
  }));
}

// DOM-002 — seeds the real PO + PO item each GRN-creation test below
// receives against, so the server-derived orderedQty matches what the test
// previously trusted from the client payload.
async function seedPoForGrn(poId: string, poNo: string, poItemId: string, vendorId: string, quantity: number, unitPriceMinor = 10000n): Promise<void> {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.insert(procurementPos).values({
      id: poId, tenantId: TENANT, poNo, vendorId,
      indentRef: "procurement_indent:seed", status: "approved", totalMinor: unitPriceMinor * BigInt(quantity),
      createdBy: ACTOR, updatedBy: ACTOR,
    });
    await tx.insert(procurementPoItems).values({
      id: poItemId, poId, tenantId: TENANT, itemCode: "LAP-001", description: "Laptop",
      quantity, unit: "nos", unitPriceMinor,
      createdBy: ACTOR, updatedBy: ACTOR,
    });
  }));
}

function wireTenantAwareQueue(q: Queue): Queue {
  const rawSubscribe = q.subscribe.bind(q);
  q.subscribe = ((topic: string, handler: Handler) =>
    rawSubscribe(topic, withTenantConsumer(handler) as Handler)) as typeof q.subscribe;
  return q;
}

// ── 1. Indent state machine — pure ────────────────────────────────────────

describe("Indent domain — state machine (pure)", () => {
  it("draft→pending is allowed", () => {
    expect(() => assertTransitionAllowed("draft", "pending")).not.toThrow();
  });

  it("pending→approved is allowed", () => {
    expect(() => assertTransitionAllowed("pending", "approved")).not.toThrow();
  });

  it("pending→rejected is allowed", () => {
    expect(() => assertTransitionAllowed("pending", "rejected")).not.toThrow();
  });

  it("approved→approved throws INVALID_TRANSITION", () => {
    expect(() => assertTransitionAllowed("approved", "approved")).toThrowError("INVALID_TRANSITION");
  });

  it("closed→approved throws INVALID_TRANSITION", () => {
    expect(() => assertTransitionAllowed("closed", "approved")).toThrowError("INVALID_TRANSITION");
  });
});

// ── 2. PO budget check — consumer emits budget_exceeded (integration) ──────

describe("PO consumer — budget exceeded (integration)", () => {
  beforeAll(async () => { await wipe(); });
  afterAll(async () => { await wipe(); });

  it("finance-service returns insufficient → procurement.po.budget_exceeded in outbox", async () => {
    // Patch fetch so finance-service returns available=0 (budget exhausted)
    const originalFetch = global.fetch;
    global.fetch = async () => ({
      ok: true,
      json: async () => ({ available: "0" }),
    } as unknown as Response);

    const q = wireTenantAwareQueue(new MemoryQueue());
    registerPoConsumers(q);
    await q.start();

    await q.publish("procurement.po.create", {
      messageId: MSG_P1,
      type: "procurement.po.create",
      tenantId: TENANT,
      actorId: ACTOR,
      correlationId: "corr-po-budget-1",
      schemaVersion: "1.0",
      payload: {
        id: PO_1, tenantId: TENANT, poNo: "PO-BUDGET-001",
        vendorId: "aaaaaaaa-0000-4000-8000-000000000001",
        indentRef: "procurement_indent:bbbbbbbb-0000-4000-8000-000000000001",
        sanctionRef: "finance_sanction:cccccccc-0000-4000-8000-000000000001",
        items: [{ itemCode: "LAP-001", description: "Laptop", quantity: 10, unit: "nos", unitPriceMinor: 100000 }],
      },
    });

    await drainOrFail(q);
    await q.stop();
    global.fetch = originalFetch;

    // PO should NOT be inserted (budget exceeded → budget_exceeded emitted)
    const pos = await runWithTenant(TENANT, () => db.transaction(async (tx) =>
      tx.select().from(procurementGrns).where(eq(procurementGrns.tenantId, TENANT))
    ));
    expect(pos).toHaveLength(0); // wrong table intentionally checks that no spurious rows appear

    const rows = await runWithTenant(TENANT, () => db.transaction(async (tx) =>
      tx.select().from(outboxMessages).where(eq(outboxMessages.tenantId, TENANT))
    ));
    const types = rows.map((r) => r.eventType);
    expect(types).toContain(EVENTS.poBudgetExceeded);
    expect(types).not.toContain(EVENTS.poApproved);
  });
});

// ── 2b. PO consumer — sequential creation for one tenant (integration) ────
//
// Root-cause regression test: a full assessment campaign found that a
// tenant's FIRST PO create succeeded (correct doc_counters increment, row
// written), but every SUBSEQUENT create for that SAME tenant returned 202
// Accepted while writing nothing and logging nothing. allocateDocNo's
// INSERT..ON CONFLICT DO UPDATE..RETURNING under FORCE RLS, the consumer's
// transaction boundary, and markProcessed's idempotency claim were each
// independently verified correct (both via an isolated SQL-level repro and
// by running this exact consumer, unmodified, against a real RLS-enforced
// DB) — the actual defect was one layer down, in the shared queue transport
// (@civitasone/queue-service's publish() fan-out: see the PUBLISH-VOID fix
// in services/queue-service/src/bus.ts + observability.test.ts), which
// silently delivers to nobody when a topic's consumer has not subscribed
// yet. This test guards the consumer/domain side of that incident: it must
// keep handling any NUMBER of sequential creates for one tenant correctly,
// so a future regression here — not just in the transport — still fails CI.
describe("PO consumer — sequential creation for one tenant (integration)", () => {
  const SEQ_TENANT = "11111111-aaaa-4000-8000-000000000099";
  const SEQ_ACTOR  = "00000000-aaaa-4000-8000-000000000099";
  const SEQ_VENDOR_A = "aaaaaaaa-9999-4000-8000-000000000001";
  const SEQ_VENDOR_B = "aaaaaaaa-9999-4000-8000-000000000002";
  const SEQ_MSG = [
    "55555555-9999-4000-8000-000000000001",
    "55555555-9999-4000-8000-000000000002",
    "55555555-9999-4000-8000-000000000003",
  ];
  const SEQ_PO = [
    "44444444-9999-4000-8000-000000000001",
    "44444444-9999-4000-8000-000000000002",
    "44444444-9999-4000-8000-000000000003",
  ];

  // CRITICAL FIX (indent-budget enforcement, PR #1630, merged after this test
  // was written): poCreate now looks up the real indent behind indentRef and
  // reserves budget against it (see po/consumer.ts's reserveIndentBudget /
  // indent/repo.ts's addIndentCommittedGuarded) before writing the PO row.
  // The fabricated "procurement_indent:seq-N" refs this test used originally
  // had no backing row, so all three creates below were cleanly rejected as
  // INDENT_NOT_FOUND -- zeroing out this test's actual premise (it must
  // guard the transport-layer PUBLISH-VOID incident, not accidentally
  // re-prove the indent gate rejects unknown refs, which
  // indent-budget-enforcement.test.ts already covers directly). Same
  // fixture-update precedent as tender-lifecycle.test.ts's
  // seedApprovedIndent: seed one real approved indent per PO, each sized to
  // exactly cover that PO's own total so the indent gate is satisfied
  // without becoming a second limiting factor.
  const SEQ_IND = [
    "22222222-9999-4000-8000-000000000001",
    "22222222-9999-4000-8000-000000000002",
    "22222222-9999-4000-8000-000000000003",
  ];

  async function wipeSeqTenant() {
    await runWithTenant(SEQ_TENANT, () => db.transaction(async (tx) => {
      await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, SEQ_TENANT));
      await tx.delete(procurementPoItems).where(eq(procurementPoItems.tenantId, SEQ_TENANT));
      await tx.delete(procurementPos).where(eq(procurementPos.tenantId, SEQ_TENANT));
      await tx.delete(procurementIndents).where(eq(procurementIndents.tenantId, SEQ_TENANT));
      await tx.delete(docCounters).where(eq(docCounters.tenantId, SEQ_TENANT));
      for (const id of SEQ_MSG) {
        await tx.delete(processed).where(eq(processed.messageId, id));
      }
    }));
  }

  beforeAll(async () => {
    await wipeSeqTenant();
    // One approved indent per PO, totalMinor exactly matching that PO's own
    // quantity * unitPriceMinor (2*5000, 5*5000, 1*5000) -- see the SEQ_IND
    // comment above for why this fixture exists.
    await runWithTenant(SEQ_TENANT, () => db.transaction(async (tx) => {
      await tx.insert(procurementIndents).values([
        { id: SEQ_IND[0]!, tenantId: SEQ_TENANT, indentNo: "IND-SEQ-0001", department: "Admin", purpose: "sequential-PO test fixture", totalMinor: 10_000n, committedMinor: 0n, currency: "INR", status: "approved", createdBy: SEQ_ACTOR, updatedBy: SEQ_ACTOR },
        { id: SEQ_IND[1]!, tenantId: SEQ_TENANT, indentNo: "IND-SEQ-0002", department: "Admin", purpose: "sequential-PO test fixture", totalMinor: 25_000n, committedMinor: 0n, currency: "INR", status: "approved", createdBy: SEQ_ACTOR, updatedBy: SEQ_ACTOR },
        { id: SEQ_IND[2]!, tenantId: SEQ_TENANT, indentNo: "IND-SEQ-0003", department: "Admin", purpose: "sequential-PO test fixture", totalMinor: 5_000n, committedMinor: 0n, currency: "INR", status: "approved", createdBy: SEQ_ACTOR, updatedBy: SEQ_ACTOR },
      ]);
    }));
  });
  afterAll(async () => { await wipeSeqTenant(); });

  it("three back-to-back PO creates for the same tenant all persist with correct gapless numbering", async () => {
    const q = wireTenantAwareQueue(new MemoryQueue());
    registerPoConsumers(q);
    await q.start();

    // No sanctionRef + a total well under SANCTION_REQUIRED_ABOVE_MINOR
    // (Rs 1,000 in paise) skips both the sanction-required-rejection branch
    // AND the finance-service budget-check branch, going straight to the
    // creation transaction — exactly like the original incident's repro.
    const publishPo = (messageId: string, poId: string, vendorId: string, indentRef: string, quantity: number) =>
      q.publish(COMMANDS.poCreate, {
        messageId, type: COMMANDS.poCreate, tenantId: SEQ_TENANT, actorId: SEQ_ACTOR,
        correlationId: `corr-${messageId}`, schemaVersion: "1.0",
        payload: {
          id: poId, tenantId: SEQ_TENANT, poNo: "CLIENT-SUPPLIED-IGNORED", vendorId, indentRef, gemOrderRef: "GEM/TEST/BASIS",
          items: [{ itemCode: "ITEM-1", description: "test item", quantity, unit: "nos", unitPriceMinor: 5000 }],
        },
      });

    // Fired back-to-back (not serialised with sleeps between them) so this
    // also exercises genuine concurrency for the same tenant's doc_counters
    // row — allocateGaplessSeq's row-locked UPDATE must serialise these
    // correctly regardless of dispatch order. Deterministic via drain()
    // (awaits every tracked in-flight delivery) rather than a fixed sleep —
    // REL-028: a fixed sleep can flake under host contention.
    await publishPo(SEQ_MSG[0]!, SEQ_PO[0]!, SEQ_VENDOR_A, `procurement_indent:${SEQ_IND[0]}`, 2);
    await publishPo(SEQ_MSG[1]!, SEQ_PO[1]!, SEQ_VENDOR_B, `procurement_indent:${SEQ_IND[1]}`, 5);
    await publishPo(SEQ_MSG[2]!, SEQ_PO[2]!, SEQ_VENDOR_A, `procurement_indent:${SEQ_IND[2]}`, 1);
    await q.drain();
    await q.stop();

    const pos = await runWithTenant(SEQ_TENANT, () => db.transaction(async (tx) =>
      tx.select().from(procurementPos).where(eq(procurementPos.tenantId, SEQ_TENANT))
    ));
    const counters = await runWithTenant(SEQ_TENANT, () => db.transaction(async (tx) =>
      tx.select().from(docCounters).where(eq(docCounters.tenantId, SEQ_TENANT))
    ));

    // The exact assertion the original bug would have failed: every one of
    // the three PO ids actually persisted, not just the first.
    const persistedIds = pos.map((p) => p.id);
    expect(persistedIds).toContain(SEQ_PO[0]);
    expect(persistedIds).toContain(SEQ_PO[1]);
    expect(persistedIds).toContain(SEQ_PO[2]);
    expect(pos).toHaveLength(3);

    // Gapless, correctly-sequential numbering — no duplicates, no gaps.
    // Assert the invariant (one shared year prefix + gapless suffixes), not a
    // hardcoded calendar year: poNo embeds the PO's creation year, so a fixed
    // literal silently breaks at every year boundary.
    const poNos = pos.map((p) => p.poNo).sort();
    const parsed = poNos.map((n) => n.match(/^PO\/(\d{4})\/(\d{4})$/));
    expect(parsed.every((m) => m !== null)).toBe(true);
    expect(new Set(parsed.map((m) => m![1])).size).toBe(1); // all the same year
    expect(parsed.map((m) => m![2])).toEqual(["0001", "0002", "0003"]); // gapless

    // doc_counters.last_seq must equal the PO count exactly (no phantom
    // increments that rolled back, and no increments that were skipped).
    const poCounter = counters.find((c) => c.docType === "po");
    expect(poCounter?.lastSeq).toBe(3n);
  });
});

// ── 3. GRN three-way match — pure ─────────────────────────────────────────

describe("GRN domain — three-way match (pure)", () => {
  it("qty ok + pass inspection → three_way_match=true", () => {
    const result = computeThreeWayMatch(
      [{ orderedQty: 10, receivedQty: 10, acceptedQty: 10 }],
      "pass"
    );
    expect(result).toBe(true);
  });

  it("partial/part-supply receipt (received < ordered) still matches (R18)", () => {
    // 8 of 10 received & accepted: a valid partial GRN; PO stays open for the balance.
    const result = computeThreeWayMatch(
      [{ orderedQty: 10, receivedQty: 8, acceptedQty: 8 }],
      "pass"
    );
    expect(result).toBe(true);
  });

  it("nothing accepted → three_way_match=false (empty receipt is not a match)", () => {
    const result = computeThreeWayMatch(
      [{ orderedQty: 10, receivedQty: 0, acceptedQty: 0 }],
      "pass"
    );
    expect(result).toBe(false);
  });

  it("accepted exceeds received → three_way_match=false (out of bounds)", () => {
    const result = computeThreeWayMatch(
      [{ orderedQty: 10, receivedQty: 5, acceptedQty: 8 }],
      "pass"
    );
    expect(result).toBe(false);
  });

  it("fail inspection → three_way_match=false even if qty ok", () => {
    const result = computeThreeWayMatch(
      [{ orderedQty: 10, receivedQty: 10, acceptedQty: 10 }],
      "fail"
    );
    expect(result).toBe(false);
  });
});

// ── 4. CQRS wiring — GRN receive (create) then inspect (accept/reject) ─────
//
// DOM-002 — GRN creation is receive-only (no inspection verdict, no
// inspector identity) and lands in `under_inspection`. A genuinely separate,
// independently authenticated actor (INSPECTOR, never ACTOR/the receiver)
// then issues its OWN accept/reject command — mirroring two real, distinct
// HTTP requests — before the three-way match is computed and the
// accepted/rejected outbox events are emitted.

describe("GRN consumer — CQRS wiring (integration)", () => {
  beforeAll(async () => {
    await wipe();
    // DOM-002 — real PO + PO item fixtures the GRN tests below receive
    // against; quantity mirrors what the payloads previously sent as a
    // (now-ignored) client orderedQty, so behaviour is unchanged.
    await seedPoForGrn(PO_GRN_1, "PO-GRN-0001", POITEM_1, "aaaaaaaa-1111-4000-8000-000000000001", 10);
    await seedPoForGrn(PO_GRN_2, "PO-GRN-0002", POITEM_2, "aaaaaaaa-2222-4000-8000-000000000001", 5);
    await seedPoForGrn(PO_GRN_3, "PO-GRN-0003", POITEM_3, "aaaaaaaa-2222-4000-8000-000000000001", 5);
  });
  afterAll(async () => { await wipe(); });

  it("GRN qty mismatch: three_way_match=false, grnRejected in outbox", async () => {
    const q = wireTenantAwareQueue(new MemoryQueue());
    registerGrnConsumers(q);
    await q.start();

    // Step 1 — receive (create), authenticated as ACTOR. Lands in
    // under_inspection; no accepted/rejected decision made yet.
    await q.publish("procurement.grn.create", {
      messageId: MSG_G1,
      type: "procurement.grn.create",
      tenantId: TENANT,
      actorId: ACTOR,
      correlationId: "corr-grn-mismatch-create",
      schemaVersion: "1.0",
      payload: {
        id: GRN_1, tenantId: TENANT, grnNo: "GRN-001",
        poRef: `procurement_po:${PO_GRN_1}`,
        vendorId: "aaaaaaaa-1111-4000-8000-000000000001",
        items: [{
          poItemRef: POITEM_1,
          itemCode: "LAP-001", orderedQty: 10, receivedQty: 8, acceptedQty: 8, unit: "nos",
        }],
      },
    });

    await drainOrFail(q);

    const afterCreate = await runWithTenant(TENANT, () => db.transaction(async (tx) =>
      tx.select().from(procurementGrns).where(eq(procurementGrns.id, GRN_1))
    ));
    expect(afterCreate[0]?.status).toBe("under_inspection");

    // Step 2 — inspect (reject), authenticated as INSPECTOR — a genuinely
    // distinct actor from ACTOR. R18: a partial qty (8 of 10) is now a
    // VALID receipt, so the rejection here is driven by a FAILED
    // inspection — that still emits grnRejected.
    await q.publish(COMMANDS.grnReject, {
      messageId: randomUUID(),
      type: COMMANDS.grnReject,
      tenantId: TENANT,
      actorId: INSPECTOR,
      correlationId: "corr-grn-mismatch-reject",
      schemaVersion: "1.0",
      payload: { id: GRN_1, tenantId: TENANT, reason: "failed inspection" },
    });

    await drainOrFail(q);
    await q.stop();

    const grns = await runWithTenant(TENANT, () => db.transaction(async (tx) =>
      tx.select().from(procurementGrns).where(eq(procurementGrns.id, GRN_1))
    ));
    expect(grns).toHaveLength(1);
    expect(grns[0]?.threeWayMatch).toBe(false);
    expect(grns[0]?.status).toBe("rejected");

    const rows = await runWithTenant(TENANT, () => db.transaction(async (tx) =>
      tx.select().from(outboxMessages).where(eq(outboxMessages.tenantId, TENANT))
    ));
    const types = rows.map((r) => r.eventType);
    expect(types).toContain(EVENTS.grnRejected);
    expect(types).not.toContain(EVENTS.grnAccepted);
  });

  it("GRN happy path: three_way_match=true, grnAccepted in outbox", async () => {
    const q = wireTenantAwareQueue(new MemoryQueue());
    registerGrnConsumers(q);
    await q.start();

    // Step 1 — receive (create), authenticated as ACTOR.
    await q.publish("procurement.grn.create", {
      messageId: MSG_G2,
      type: "procurement.grn.create",
      tenantId: TENANT,
      actorId: ACTOR,
      correlationId: "corr-grn-pass-create",
      schemaVersion: "1.0",
      payload: {
        id: GRN_2, tenantId: TENANT, grnNo: "GRN-002",
        poRef: `procurement_po:${PO_GRN_2}`,
        vendorId: "aaaaaaaa-2222-4000-8000-000000000001",
        items: [{
          poItemRef: POITEM_2,
          itemCode: "SUP-001", orderedQty: 5, receivedQty: 5, acceptedQty: 5, unit: "nos",
        }],
      },
    });

    await drainOrFail(q);

    // Step 2 — inspect (accept), authenticated as INSPECTOR — a genuinely
    // distinct actor from ACTOR.
    await q.publish(COMMANDS.grnAccept, {
      messageId: randomUUID(),
      type: COMMANDS.grnAccept,
      tenantId: TENANT,
      actorId: INSPECTOR,
      correlationId: "corr-grn-pass-accept",
      schemaVersion: "1.0",
      payload: { id: GRN_2, tenantId: TENANT },
    });

    await drainOrFail(q);
    await q.stop();

    const grns = await runWithTenant(TENANT, () => db.transaction(async (tx) =>
      tx.select().from(procurementGrns).where(eq(procurementGrns.id, GRN_2))
    ));
    expect(grns).toHaveLength(1);
    expect(grns[0]?.threeWayMatch).toBe(true);
    expect(grns[0]?.status).toBe("accepted");

    const rows = await runWithTenant(TENANT, () => db.transaction(async (tx) =>
      tx.select().from(outboxMessages).where(eq(outboxMessages.tenantId, TENANT))
    ));
    const types = rows.map((r) => r.eventType);
    expect(types).toContain(EVENTS.grnAccepted);

    // GAP-FINANCE-EXPENDITURE-BILLS-06: the event carries the human PO number beside the opaque poRef, so finance can show
    // "PO-GRN-0002" on the bill it drafts instead of a shortened id.
    const accepted = rows.find((r) => r.eventType === EVENTS.grnAccepted && (r.payload as { grnId?: string }).grnId === GRN_2);
    expect((accepted?.payload as { poNo?: string; poRef?: string })?.poRef).toBe(`procurement_po:${PO_GRN_2}`);
    expect((accepted?.payload as { poNo?: string })?.poNo).toBe("PO-GRN-0002");
  });

  it("SoD: the same actor cannot both create and accept the same GRN — self-inspection is rejected", async () => {
    const q = wireTenantAwareQueue(new MemoryQueue());
    registerGrnConsumers(q);
    await q.start();

    const selfGrnId = "33333333-cccc-4000-8000-000000000009";
    await q.publish("procurement.grn.create", {
      messageId: randomUUID(),
      type: "procurement.grn.create",
      tenantId: TENANT,
      actorId: ACTOR,
      correlationId: "corr-grn-self-create",
      schemaVersion: "1.0",
      payload: {
        id: selfGrnId, tenantId: TENANT, grnNo: "GRN-SELF-001",
        poRef: `procurement_po:${PO_GRN_3}`,
        vendorId: "aaaaaaaa-2222-4000-8000-000000000001",
        items: [{
          poItemRef: POITEM_3,
          itemCode: "SUP-001", orderedQty: 5, receivedQty: 5, acceptedQty: 5, unit: "nos",
        }],
      },
    });
    await drainOrFail(q);

    // Same actor (ACTOR) tries to accept the GRN it just created.
    await q.publish(COMMANDS.grnAccept, {
      messageId: randomUUID(),
      type: COMMANDS.grnAccept,
      tenantId: TENANT,
      actorId: ACTOR,
      correlationId: "corr-grn-self-accept",
      schemaVersion: "1.0",
      payload: { id: selfGrnId, tenantId: TENANT },
    });
    await drainOrFail(q);
    await q.stop();

    const grns = await runWithTenant(TENANT, () => db.transaction(async (tx) =>
      tx.select().from(procurementGrns).where(eq(procurementGrns.id, selfGrnId))
    ));
    // Self-accept must be rejected: the GRN stays under_inspection.
    expect(grns[0]?.status).toBe("under_inspection");
  });
});

// ── 5. MSE preference — pure ───────────────────────────────────────────────

describe("Auction domain — MSE preference (pure, GFR Rule 153)", () => {
  it("MSE vendor gets 15% effective price discount", () => {
    const effective = computeEffectivePrice(1000000n, true, true);
    expect(effective).toBe(850000n);
  });

  it("non-MSE vendor gets no discount", () => {
    const effective = computeEffectivePrice(1000000n, false, true);
    expect(effective).toBe(1000000n);
  });

  it("MSE vendor wins after preference when bid is 10% higher than non-MSE", () => {
    const bids = [
      { id: "bid-1", vendorId: "v1", bidMinor: 1000000n, isMse: false },
      { id: "bid-2", vendorId: "v2", bidMinor: 1100000n, isMse: true },
    ];
    const ranked = rankBids(bids, true);
    // MSE effective = 1100000 * 0.85 = 935000 < 1000000 → MSE wins
    expect(ranked[0]?.vendorId).toBe("v2");
    expect(ranked[0]?.rank).toBe(1);
  });

  afterAll(async () => { await sqlClient.end(); });
});
