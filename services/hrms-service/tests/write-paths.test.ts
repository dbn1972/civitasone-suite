/**
 * hrms-service core write-path tests.
 *
 * Exercises the lifecycle/command write-paths named in the 10/10 rubric against
 * the real Fastify app + Postgres, with state-transition and immutability/
 * concurrency assertions:
 *   - promotion (master mutation + service-book event)
 *   - transfer-order lifecycle: requested -> ordered -> relieved -> joined
 *   - service-book attestation immutability (edit-after-attest blocked)
 *   - CCS leave apply (CQRS 202) + approve authz
 *   - 7th CPC annual increment (idempotent per effectiveDate) + pay-matrix lookup
 *   - pension / DCRG computation (GPF defined benefit)
 *   - RTI lifecycle: filed -> assigned -> responded -> appealed -> closed
 *   - LMS nomination completion (nominated -> completed, immutable replay)
 *
 * Each run uses an isolated random tenant so it is robust to shared-DB state.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID, createHmac } from "node:crypto";
import { eq, and } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { runWithTenant, withTenantConsumer } from "@civitasone/db";
import type { Queue, Handler } from "@civitasone/queue";
import { queue } from "../src/shared/infra.js";
import { COMMANDS } from "../src/topics.js";
import { registerLifecycleMutationConsumers } from "../src/modules/lifecycle/consumer.js";
import { registerF3_service_book_Consumers } from "../src/modules/service-book/f3-consumer.js";
import { registerF3_rti_Consumers } from "../src/modules/rti/f3-consumer.js";
import { registerF3_pay_matrix_Consumers } from "../src/modules/pay-matrix/f3-consumer.js";
import { registerTrainingConsumers } from "../src/modules/training/consumer.js";
import { hrmsEmployees, hrmsDepartments, hrmsDesignations } from "../src/modules/employee/schema.js";
import { hrmsServiceBookEntries } from "../src/modules/service-book/schema.js";
import { hrmsTransfers, hrmsPromotions } from "../src/modules/lifecycle/schema.js";
import { hrmsLeaveTypes, hrmsLeaveAllocs, hrmsLeaveApps } from "../src/modules/leave/schema.js";
import { hrmsRtiRequests } from "../src/modules/rti/schema.js";
import { hrmsTrainings, hrmsNominations } from "../src/modules/training/schema.js";

// GAP-HR-PAY-MATRIX-01: POST /pay-matrix/annual-increment now refuses a
// live (non-dry-run) run with 409 PAY_MATRIX_NOT_OFFICIAL unless
// PAY_MATRIX_OFFICIAL=true, since the pay matrix in this codebase is a
// computed approximation, not the notified 7th CPC table. The annual
// increment tests below (idempotency, optimistic-concurrency, the double-
// submit race) verify a genuinely separate concern -- the write-path
// mechanics and hrms_employees.basicMinor concurrency guard -- not the pay
// data's provenance, so this test process opts back into the live path.
// Read fresh per-request (see isPayMatrixOfficial() in pay-matrix/routes.ts),
// so setting it here, before any test body runs, is sufficient regardless
// of module import order.
process.env.PAY_MATRIX_OFFICIAL = "true";

// These routes now write via publishF3Write/queue.publish + an async F3
// consumer (CQRS) instead of mutating synchronously — see individual `it`s
// below. Only worker.ts wires consumers + the tenant-aware subscribe wrapper
// in production, so tests must do both themselves. Mirrors the established
// pattern in tests/agent1-gap-routes.test.ts and tests/disciplinary-rule14.test.ts.
//
// This file needs TWO different op-dispatch consumers on the same generic
// "hrms.f3.route_write" topic at once (service-book's and rti's — both
// publish via publishF3Write onto that one topic and self-filter by
// payload.op). That combination surfaced a real bug in
// MemoryQueue.deliver() (services/queue-service/src/bus.ts): its per-message
// dedup key is topic+messageId with NO subscriber identity, and it is marked
// seen synchronously before the first handler's await. When two real
// queue.subscribe() calls target the same topic, the first handler's
// deliver() always wins that race and the second handler's deliver() finds
// the key already seen and returns without ever invoking its handler — so
// only the FIRST-registered consumer on a shared topic ever runs, for every
// message regardless of op. No existing test in this repo registers two
// op-dispatch consumers on the same shared topic together, so this had never
// been hit before (confirmed empirically: with only rti's consumer
// registered, drain-then-read-back works; adding service-book's consumer
// ahead of it silently drops every rti write). This looks like a gap between
// the production driver (SqsQueue, which gives each subscribing service its
// own queue per topic) and this in-memory test double, not something to
// patch in the shared queue-service package from here — so instead make
// same-topic subscriptions fan out correctly ourselves: issue only ONE real
// queue.subscribe() per topic (so MemoryQueue's dedup never sees a second
// competing handler), and dispatch to every logically-registered handler for
// that topic directly.
function wireTenantAwareQueue(q: Queue): Queue {
  const rawSubscribe = q.subscribe.bind(q);
  const fanout = new Map<string, Handler[]>();
  q.subscribe = ((topic: string, handler: Handler) => {
    const wrapped = withTenantConsumer(handler) as Handler;
    const existing = fanout.get(topic);
    if (existing) {
      existing.push(wrapped);
      return;
    }
    fanout.set(topic, [wrapped]);
    rawSubscribe(topic, async (msg) => {
      await Promise.all((fanout.get(topic) ?? []).map((h) => h(msg)));
    });
  }) as typeof q.subscribe;
  return q;
}
wireTenantAwareQueue(queue);
registerLifecycleMutationConsumers(queue);
registerF3_service_book_Consumers(queue);
registerF3_rti_Consumers(queue);
registerF3_pay_matrix_Consumers(queue);
registerTrainingConsumers(queue);

/** Await the async F3 write(s) published by the route(s) just injected. */
async function drainF3(): Promise<void> {
  await (queue as unknown as import("@civitasone/queue").MemoryQueue).drain();
}

const TENANT = randomUUID();
const ACTOR = randomUUID();

function mint(roles: string[], tid = TENANT): string {
  const S = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
  const n = Math.floor(Date.now() / 1000);
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const h = b({ alg: "HS256", typ: "JWT" });
  const p = b({ sub: ACTOR, iss: "civitasone-dev", tid, tenantId: tid, sid: "t", email: "t@t.dev", name: "Test", roles, iat: n, exp: n + 3600 });
  const s = createHmac("sha256", S).update(`${h}.${p}`).digest("base64url");
  return `${h}.${p}.${s}`;
}
const HR = { authorization: `Bearer ${mint(["hr_admin", "super_admin"])}` };
const CITIZEN = { authorization: `Bearer ${mint(["citizen"])}` };
const CT = { "content-type": "application/json" };

let app: FastifyInstance;
const deptId = randomUUID();
const desigFrom = randomUUID();
const desigTo = randomUUID();
const deptTo = randomUUID();

// employee fixture ids
const empPromo = randomUUID();
const empTransfer = randomUUID();
const empLeave = randomUUID();
const empPension = randomUUID();
const empIncrement = randomUUID();

async function seedEmployee(id: string, over: Partial<typeof hrmsEmployees.$inferInsert> = {}): Promise<void> {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.insert(hrmsEmployees).values({
      id, tenantId: TENANT, employeeNo: `E-${id.slice(0, 8)}`, fullName: "Test Emp",
      departmentId: deptId, designationId: desigFrom, dateOfJoining: "2005-06-01",
      status: "confirmed", basicMinor: 5610000n, employeeType: "permanent",
      createdBy: ACTOR, updatedBy: ACTOR, ...over,
    });
  }));
}

beforeAll(async () => {
  app = await buildApp();
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.insert(hrmsDepartments).values([
      { id: deptId, tenantId: TENANT, code: "D1", name: "Dept 1", createdBy: ACTOR, updatedBy: ACTOR },
      { id: deptTo, tenantId: TENANT, code: "D2", name: "Dept 2", createdBy: ACTOR, updatedBy: ACTOR },
    ]);
    await tx.insert(hrmsDesignations).values([
      { id: desigFrom, tenantId: TENANT, code: "JR", name: "Junior", level: 10, createdBy: ACTOR, updatedBy: ACTOR },
      { id: desigTo, tenantId: TENANT, code: "SR", name: "Senior", level: 11, createdBy: ACTOR, updatedBy: ACTOR },
    ]);
  }));
  await seedEmployee(empPromo);
  await seedEmployee(empTransfer);
  await seedEmployee(empLeave);
  await seedEmployee(empPension, { pensionScheme: "GPF", dateOfBirth: "1962-07-01", basicMinor: 8000000n });
  await seedEmployee(empIncrement, { basicMinor: 5610000n }); // level 10 entry
});

afterAll(async () => {
  // Clean all test data for this isolated tenant.
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.delete(hrmsNominations).where(eq(hrmsNominations.tenantId, TENANT));
    await tx.delete(hrmsTrainings).where(eq(hrmsTrainings.tenantId, TENANT));
    await tx.delete(hrmsRtiRequests).where(eq(hrmsRtiRequests.tenantId, TENANT));
    await tx.delete(hrmsLeaveApps).where(eq(hrmsLeaveApps.tenantId, TENANT));
    await tx.delete(hrmsLeaveAllocs).where(eq(hrmsLeaveAllocs.tenantId, TENANT));
    await tx.delete(hrmsLeaveTypes).where(eq(hrmsLeaveTypes.tenantId, TENANT));
    await tx.delete(hrmsServiceBookEntries).where(eq(hrmsServiceBookEntries.tenantId, TENANT));
    await tx.delete(hrmsTransfers).where(eq(hrmsTransfers.tenantId, TENANT));
    await tx.delete(hrmsPromotions).where(eq(hrmsPromotions.tenantId, TENANT));
    await tx.delete(hrmsEmployees).where(eq(hrmsEmployees.tenantId, TENANT));
    await tx.delete(hrmsDesignations).where(eq(hrmsDesignations.tenantId, TENANT));
    await tx.delete(hrmsDepartments).where(eq(hrmsDepartments.tenantId, TENANT));
  }));
  await app.close();
  await sqlClient.end();
});

// ── 1. Promotion ─────────────────────────────────────────────────────
describe("Promotion write-path", () => {
  it("rejects unauthorized role (citizen -> 403)", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/lifecycle/promotions", headers: { ...CITIZEN, ...CT },
      payload: { employeeId: empPromo, fromDesigId: desigFrom, toDesigId: desigTo, effectiveDate: "2024-01-01" } });
    expect(r.statusCode).toBe(403);
  });

  it("rejects invalid body (Zod 400)", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/lifecycle/promotions", headers: { ...HR, ...CT },
      payload: { employeeId: "not-a-uuid", toDesigId: desigTo } });
    expect(r.statusCode).toBe(400);
  });

  it("promotes: mutates master designation+pay and writes service-book entry", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/lifecycle/promotions", headers: { ...HR, ...CT },
      payload: { employeeId: empPromo, fromDesigId: desigFrom, toDesigId: desigTo, effectiveDate: "2024-04-01", newBasicMinor: 6770000, orderRef: "PROMO/1" } });
    expect(r.statusCode).toBe(202);
    await drainF3();
    const [emp] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsEmployees).where(eq(hrmsEmployees.id, empPromo))));
    expect(emp.designationId).toBe(desigTo);
    expect(emp.basicMinor).toBe(6770000n);
    const sb = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsServiceBookEntries).where(eq(hrmsServiceBookEntries.employeeId, empPromo))));
    expect(sb.some((e) => e.entryType === "promotion")).toBe(true);
  });
});

// ── 2. Transfer-order lifecycle ──────────────────────────────────────
describe("Transfer-order lifecycle: requested -> ordered -> relieved -> joined", () => {
  let transferId = "";
  it("creates a transfer REQUEST (no master mutation yet)", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/lifecycle/transfers", headers: { ...HR, ...CT },
      payload: { employeeId: empTransfer, fromDeptId: deptId, toDeptId: deptTo, effectiveDate: "2024-05-01", toStation: "Pune" } });
    expect(r.statusCode).toBe(202);
    transferId = r.json().id;
    expect(r.json().status).toBe("accepted");
    await drainF3();
    const [row] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsTransfers).where(eq(hrmsTransfers.id, transferId))));
    expect(row.status).toBe("requested");
    const [emp] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsEmployees).where(eq(hrmsEmployees.id, empTransfer))));
    expect(emp.departmentId).toBe(deptId); // unchanged at request time
  });

  // FIXED: lifecycle/routes.ts's relieve handler now does a synchronous
  // pre-check (read the transfer, verify status === "ordered") BEFORE
  // publishing, mirroring rti/routes.ts and lifecycle/hold-routes.ts. It used
  // to publish unconditionally and rely solely on the async consumer's
  // repo.transitionTransfer guard, which silently no-ops (0 rows matched
  // `from`) instead of surfacing an error — a fake-success gap of the same
  // shape already fixed for hold reject/release in #883/#884, now applied
  // here too.
  it("cannot relieve before order is issued (409 INVALID_STATE)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/lifecycle/transfers/${transferId}/relieve`, headers: { ...HR, ...CT },
      payload: { relievedDate: "2024-05-10" } });
    expect(r.statusCode).toBe(409);
  });

  it("issues order (requested -> ordered)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/lifecycle/transfers/${transferId}/issue-order`, headers: { ...HR, ...CT },
      payload: { orderNo: "TO/2024/1", orderDate: "2024-05-02" } });
    expect(r.statusCode).toBe(202);
    await drainF3();
    const [row] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsTransfers).where(eq(hrmsTransfers.id, transferId))));
    expect(row.status).toBe("ordered");
  });

  it("relieves (ordered -> relieved)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/lifecycle/transfers/${transferId}/relieve`, headers: { ...HR, ...CT },
      payload: { relievedDate: "2024-05-10" } });
    expect(r.statusCode).toBe(202);
    await drainF3();
    const [row] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsTransfers).where(eq(hrmsTransfers.id, transferId))));
    expect(row.status).toBe("relieved");
  });

  it("joins (relieved -> joined): mutates master dept/station + writes service-book", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/lifecycle/transfers/${transferId}/join`, headers: { ...HR, ...CT },
      payload: { joinedDate: "2024-05-12" } });
    expect(r.statusCode).toBe(202);
    await drainF3();
    const [row] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsTransfers).where(eq(hrmsTransfers.id, transferId))));
    expect(row.status).toBe("joined");
    const [emp] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsEmployees).where(eq(hrmsEmployees.id, empTransfer))));
    expect(emp.departmentId).toBe(deptTo);
    expect(emp.station).toBe("Pune");
    const sb = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsServiceBookEntries).where(eq(hrmsServiceBookEntries.employeeId, empTransfer))));
    expect(sb.some((e) => e.entryType === "transfer")).toBe(true);
  });

  // FIXED — same synchronous pre-check added to the join handler, guarding
  // status === "relieved" before publish. See "cannot relieve before order
  // is issued" above for the full explanation.
  it("cannot double-join (joined -> joined blocked, 409)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/lifecycle/transfers/${transferId}/join`, headers: { ...HR, ...CT },
      payload: { joinedDate: "2024-05-12" } });
    expect(r.statusCode).toBe(409);
  });
});

// ── 3. Service-book attestation immutability ─────────────────────────
describe("Service-book attestation immutability", () => {
  let entryId = "";
  it("creates an entry", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/employees/${empPromo}/service-book`, headers: { ...HR, ...CT },
      // GAP-HR-SERVICE-BOOK-03 (#1700): entryType is now a closed enum
      // (SERVICE_BOOK_EVENT_TYPES) that no longer includes the free-form
      // "award"; a commendation is recorded under "other".
      payload: { entryType: "other", effectiveDate: "2024-06-01", description: "Commendation" } });
    expect(r.statusCode).toBe(202);
    entryId = r.json().id;
    await drainF3();
  });
  it("can edit before attestation", async () => {
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/service-book/entries/${entryId}`, headers: { ...HR, ...CT },
      payload: { description: "Commendation (revised)" } });
    expect(r.statusCode).toBe(202);
    await drainF3();
  });
  it("attests (competent authority sign-off)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/service-book/entries/${entryId}/attest`, headers: { ...HR, ...CT },
      payload: { remarks: "verified" } });
    expect(r.statusCode).toBe(202);
    expect(r.json().attested).toBe(true);
    await drainF3();
  });
  it("edit-after-attest is blocked (409 ATTESTED_IMMUTABLE)", async () => {
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/service-book/entries/${entryId}`, headers: { ...HR, ...CT },
      payload: { description: "tampered" } });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("ATTESTED_IMMUTABLE");
  });
  it("re-attest is blocked (409 ALREADY_ATTESTED)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/service-book/entries/${entryId}/attest`, headers: { ...HR, ...CT }, payload: {} });
    expect(r.statusCode).toBe(409);
  });
});

// ── 4. CCS leave apply + approve authz ───────────────────────────────
describe("CCS leave apply (CQRS) + approve authz", () => {
  const ltId = randomUUID();
  const allocId = randomUUID();
  beforeAll(async () => {
    await runWithTenant(TENANT, () => db.transaction(async (tx) => {
      await tx.insert(hrmsLeaveTypes).values({ id: ltId, tenantId: TENANT, code: "CL", name: "Casual Leave", maxDays: 8, createdBy: ACTOR, updatedBy: ACTOR });
      await tx.insert(hrmsLeaveAllocs).values({ id: allocId, tenantId: TENANT, employeeId: empLeave, leaveTypeId: ltId, fy: "2026-27", totalDays: 8, balanceDays: 8, createdBy: ACTOR, updatedBy: ACTOR });
    }));
  });
  // UAT T-EDGE b21: leave dates must be within a year back / two years ahead and inside the
  // allocation leave year, so a Mon-Tue in FY 2026-27 on a 2026-27 allocation.
  it("apply returns 202 (CQRS accepted)", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/leave-applications", headers: { ...HR, ...CT },
      payload: { employeeId: empLeave, leaveTypeId: ltId, allocId, fromDate: "2027-01-04", toDate: "2027-01-05", daysApplied: 2, reason: "Personal work at the home town" } });
    expect(r.statusCode).toBe(202);
    expect(r.json().status).toBe("accepted");
  });
  it("approve via this endpoint requires super_admin (manager -> 403 WORKFLOW_REQUIRED)", async () => {
    const mgr = { authorization: `Bearer ${mint(["manager"])}` };
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/leave-applications/${randomUUID()}/approve`, headers: mgr });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe("WORKFLOW_REQUIRED");
  });
});

// ── 5. 7th CPC annual increment + pay-matrix lookup ──────────────────
// Annual increment is F3-converted (fix/hrms-paymatrix-async-conversion):
// routes.ts only reads + decides + publishes an exact per-employee plan;
// pay-matrix/f3-consumer.ts applies it. 202 + drainF3() replaces the old
// synchronous 200 assertions below. See routes.ts's and f3-consumer.ts's
// comments for the two double-application failure modes this design closes:
// (1) the consumer independently re-deriving the pay level/cell instead of
// being told the exact decision, and (2) two genuinely concurrent requests
// for the same effectiveDate both deciding to advance the same employee
// before either has durably written. (1) is closed by forwarding an exact
// plan; (2) is closed by a partial unique index — see migrations/
// 0132b_pay_matrix_increment_idempotency.sql — the "simulated concurrent
// double-submit" test below proves it directly against real Postgres.
describe("7th CPC pay matrix + annual increment (idempotent, async F3)", () => {
  it("pay-matrix lookup returns a cell value", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/hrms/pay-matrix/lookup?level=10&cell=1", headers: HR });
    expect(r.statusCode).toBe(200);
    expect(r.json().basicMinor).toBe("5610000");
  });

  it("annual increment advances the isolated employee one cell + writes service-book", async () => {
    const before = (await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsEmployees).where(eq(hrmsEmployees.id, empIncrement)))))[0].basicMinor;
    const r = await app.inject({ method: "POST", url: "/v1/hrms/pay-matrix/annual-increment", headers: { ...HR, ...CT },
      payload: { effectiveDate: "2024-07-01" } });
    expect(r.statusCode).toBe(202);
    expect(r.json().status).toBe("accepted");
    const planned = r.json().results.find((x: { employeeId: string }) => x.employeeId === empIncrement);
    expect(planned.incremented).toBe(true);

    await drainF3();

    const [emp] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsEmployees).where(eq(hrmsEmployees.id, empIncrement))));
    expect(emp.basicMinor).toBeGreaterThan(before);
    // The route's synchronously-computed toMinor and what the consumer
    // actually persisted are byte-identical — proves the consumer applied
    // the plan verbatim rather than recomputing it.
    expect(emp.basicMinor.toString()).toBe(planned.toMinor);
    const sb = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsServiceBookEntries)
      .where(and(eq(hrmsServiceBookEntries.employeeId, empIncrement), eq(hrmsServiceBookEntries.effectiveDate, "2024-07-01")))));
    expect(sb.filter((e) => e.entryType === "increment")).toHaveLength(1);
  });

  it("re-running for the SAME effectiveDate (sequential) does not re-advance — the synchronous pre-check short-circuits it", async () => {
    const before = (await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsEmployees).where(eq(hrmsEmployees.id, empIncrement)))))[0].basicMinor;
    const r = await app.inject({ method: "POST", url: "/v1/hrms/pay-matrix/annual-increment", headers: { ...HR, ...CT },
      payload: { effectiveDate: "2024-07-01" } });
    expect(r.statusCode).toBe(202);

    await drainF3();

    const [emp] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsEmployees).where(eq(hrmsEmployees.id, empIncrement))));
    expect(emp.basicMinor).toBe(before); // unchanged — guarded
    const body = r.json();
    expect(body.skippedAlreadyIncremented).toBeGreaterThan(0);
    const sb = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsServiceBookEntries)
      .where(and(eq(hrmsServiceBookEntries.employeeId, empIncrement), eq(hrmsServiceBookEntries.effectiveDate, "2024-07-01")))));
    expect(sb.filter((e) => e.entryType === "increment")).toHaveLength(1); // still exactly one, not two
  });

  it("simulated queue redelivery: the SAME message processed twice does not double-apply (markProcessed)", async () => {
    // Independent employee + effectiveDate so this test cannot interact with
    // the two above.
    const empRedelivery = randomUUID();
    await seedEmployee(empRedelivery, { basicMinor: 5610000n });

    const dry = await app.inject({ method: "POST", url: "/v1/hrms/pay-matrix/annual-increment", headers: { ...HR, ...CT },
      payload: { effectiveDate: "2025-07-01", dryRun: true } });
    const planned = dry.json().results.find((x: { employeeId: string }) => x.employeeId === empRedelivery);
    expect(planned.incremented).toBe(true);

    // Publish the SAME messageId twice directly — this is what a queue
    // redelivery after a transient consumer failure looks like on the wire
    // (publishF3Write itself mints a fresh messageId per HTTP call, so this
    // scenario can only be simulated by publishing directly).
    const messageId = randomUUID();
    const publishOnce = () => queue.publish(COMMANDS.f3RouteWrite, {
      messageId,
      type: COMMANDS.f3RouteWrite,
      tenantId: TENANT,
      actorId: ACTOR,
      correlationId: randomUUID(),
      schemaVersion: "1.0",
      payload: {
        op: "pay_matrix_routes__0",
        id: randomUUID(),
        tenantId: TENANT,
        effectiveDate: "2025-07-01",
        plan: [{
          employeeId: empRedelivery, level: planned.level,
          fromCell: planned.fromCell, toCell: planned.toCell,
          fromMinor: planned.fromMinor, toMinor: planned.toMinor,
          description: "simulated redelivery",
        }],
      },
    });

    await publishOnce();
    await drainF3();
    await publishOnce(); // redelivery of the identical messageId
    await drainF3();

    const [emp] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsEmployees).where(eq(hrmsEmployees.id, empRedelivery))));
    expect(emp.basicMinor.toString()).toBe(planned.toMinor); // applied exactly once, not twice
    const sb = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsServiceBookEntries)
      .where(and(eq(hrmsServiceBookEntries.employeeId, empRedelivery), eq(hrmsServiceBookEntries.effectiveDate, "2025-07-01")))));
    expect(sb.filter((e) => e.entryType === "increment")).toHaveLength(1);
  });

  it("simulated concurrent double-submit: two independent requests for the same employee+effectiveDate advance pay at most once", async () => {
    const empRace = randomUUID();
    await seedEmployee(empRace, { basicMinor: 5610000n });

    // Two HTTP requests fired together, BEFORE either's consumer has run:
    // both routes independently read "not yet incremented" and each
    // publishes its own plan proposing the SAME advance for the same
    // employee — this is the exact scenario the partial unique index in
    // migrations/0132b_pay_matrix_increment_idempotency.sql exists to close.
    const [r1, r2] = await Promise.all([
      app.inject({ method: "POST", url: "/v1/hrms/pay-matrix/annual-increment", headers: { ...HR, ...CT }, payload: { effectiveDate: "2026-07-01" } }),
      app.inject({ method: "POST", url: "/v1/hrms/pay-matrix/annual-increment", headers: { ...HR, ...CT }, payload: { effectiveDate: "2026-07-01" } }),
    ]);
    expect(r1.statusCode).toBe(202);
    expect(r2.statusCode).toBe(202);
    const p1 = r1.json().results.find((x: { employeeId: string }) => x.employeeId === empRace);
    const p2 = r2.json().results.find((x: { employeeId: string }) => x.employeeId === empRace);
    // Both requests independently decided to increment this employee — proves
    // the race actually happened (neither saw the other's not-yet-applied
    // write), computing the identical target off the same pre-race basic.
    expect(p1.incremented).toBe(true);
    expect(p2.incremented).toBe(true);
    expect(p1.toMinor).toBe(p2.toMinor);

    await drainF3();

    const [emp] = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsEmployees).where(eq(hrmsEmployees.id, empRace))));
    // Advanced to the SAME single target both requests computed — not past it.
    expect(emp.basicMinor.toString()).toBe(p1.toMinor);
    const sb = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsServiceBookEntries)
      .where(and(eq(hrmsServiceBookEntries.employeeId, empRace), eq(hrmsServiceBookEntries.effectiveDate, "2026-07-01")))));
    // Exactly one service-book entry despite two independently published plans.
    expect(sb.filter((e) => e.entryType === "increment")).toHaveLength(1);
  });
});

// ── 5b. Pay-matrix annual-increment gate: PAY_MATRIX_OFFICIAL ────────
// Every test in section 5 above runs with PAY_MATRIX_OFFICIAL forced
// "true" at module scope (see the comment at the top of this file), so
// none of them ever exercises the `if (!isPayMatrixOfficial() &&
// !body.dryRun)` gate in routes.ts itself (GAP-HR-PAY-MATRIX-01) -- a
// regression there (e.g. `&&` flipped to `||`, or the check reordered
// after the first DB read) would pass this file's suite undetected.
// This block unsets the flag for just its own duration (saving/
// restoring it around itself via beforeAll/afterAll, so sections 6-8
// below are unaffected) and proves the gate's three cases directly
// against the real route, matching what was verified manually:
// unofficial+dryRun:false -> 409, unofficial+dryRun:true -> 200,
// dryRun-omitted -> 409 (the zod default is `false`, not a silent
// bypass).
describe("Pay-matrix annual-increment gate: PAY_MATRIX_OFFICIAL enforcement", () => {
  const ORIGINAL_FLAG = process.env.PAY_MATRIX_OFFICIAL;
  beforeAll(() => {
    delete process.env.PAY_MATRIX_OFFICIAL;
  });
  afterAll(() => {
    if (ORIGINAL_FLAG === undefined) delete process.env.PAY_MATRIX_OFFICIAL;
    else process.env.PAY_MATRIX_OFFICIAL = ORIGINAL_FLAG;
  });

  it("blocks a live run (dryRun: false) with 409 PAY_MATRIX_NOT_OFFICIAL when the matrix is not marked official", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/pay-matrix/annual-increment", headers: { ...HR, ...CT },
      payload: { effectiveDate: "2027-07-01", dryRun: false } });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("PAY_MATRIX_NOT_OFFICIAL");
  });

  it("allows a preview (dryRun: true) through with 200 while the matrix is not marked official", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/pay-matrix/annual-increment", headers: { ...HR, ...CT },
      payload: { effectiveDate: "2027-07-01", dryRun: true } });
    expect(r.statusCode).toBe(200);
    expect(Array.isArray(r.json().results)).toBe(true);
  });

  it("defaults dryRun to false when omitted entirely (zod default) -- blocks the live run, not a silent bypass", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/pay-matrix/annual-increment", headers: { ...HR, ...CT },
      payload: {} });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("PAY_MATRIX_NOT_OFFICIAL");
  });
});

// ── 6. Pension / DCRG (GPF defined benefit) ──────────────────────────
describe("Pension / DCRG computation", () => {
  it("computes defined-benefit pension + DCRG for a GPF employee", async () => {
    const r = await app.inject({ method: "GET",
      url: `/v1/hrms/employees/${empPension}/pension?retirementDate=2024-07-31&daRatePct=50&commutePct=40`, headers: HR });
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.definedBenefit).toBe(true);
    expect(Number(b.dcrg.payableMinor)).toBeGreaterThan(0);
    expect(Number(b.monthlyPensionMinor)).toBeGreaterThan(0);
  });
  it("NPS employee yields no defined benefit", async () => {
    const r = await app.inject({ method: "GET",
      url: `/v1/hrms/employees/${empPromo}/pension?retirementDate=2030-07-31`, headers: HR });
    expect(r.statusCode).toBe(200);
    expect(r.json().definedBenefit).toBe(false);
  });
});

// ── 7. RTI lifecycle ─────────────────────────────────────────────────
describe("RTI lifecycle: filed -> assigned -> responded -> appealed -> closed", () => {
  let rtiId = "";
  it("files an RTI (status filed, due date computed)", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/hrms/rti/requests", headers: { ...HR, ...CT },
      payload: { referenceNo: `RTI/${randomUUID().slice(0, 8)}`, applicantName: "A Citizen", subject: "Records", requestText: "Please provide records", receivedDate: "2024-06-01" } });
    expect(r.statusCode).toBe(202);
    rtiId = r.json().id;
    expect(r.json().status).toBe("accepted");
    expect(r.json().dueDate).toBe("2024-07-01");
    await drainF3();
  });
  it("assigns PIO (filed -> assigned)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/rti/requests/${rtiId}/assign`, headers: { ...HR, ...CT },
      payload: { pioId: randomUUID() } });
    expect(r.statusCode).toBe(202);
    await drainF3();
  });
  it("cannot close before responded (409)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/rti/requests/${rtiId}/close`, headers: { ...HR, ...CT },
      payload: { closedDate: "2024-06-20" } });
    expect(r.statusCode).toBe(409);
  });
  it("responds (assigned -> responded)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/rti/requests/${rtiId}/respond`, headers: { ...HR, ...CT },
      payload: { responseText: "Records attached", respondedDate: "2024-06-15" } });
    expect(r.statusCode).toBe(202);
    await drainF3();
  });
  it("appeals (responded -> appealed) then closes (appealed -> closed)", async () => {
    const a = await app.inject({ method: "POST", url: `/v1/hrms/rti/requests/${rtiId}/appeal`, headers: { ...HR, ...CT },
      payload: { appealText: "Insufficient", appealDate: "2024-06-18" } });
    expect(a.statusCode).toBe(202);
    await drainF3();
    const c = await app.inject({ method: "POST", url: `/v1/hrms/rti/requests/${rtiId}/close`, headers: { ...HR, ...CT },
      payload: { closedDate: "2024-06-25" } });
    expect(c.statusCode).toBe(202);
    await drainF3();
  });
});

// ── 8. LMS nomination completion ─────────────────────────────────────
describe("LMS nomination completion (approved -> completed)", () => {
  const trId = randomUUID();
  const nomId = randomUUID();
  // Completion is gated on an APPROVED nomination (UAT 13 D1/D3, #2815); a bare
  // "nominated" row is rejected 409 INVALID_STATE (training/routes.ts).
  beforeAll(async () => {
    await runWithTenant(TENANT, () => db.transaction(async (tx) => {
      await tx.insert(hrmsTrainings).values({ id: trId, tenantId: TENANT, title: "Ethics in Governance", fromDate: "2024-06-01", toDate: "2024-06-03", status: "planned", createdBy: ACTOR, updatedBy: ACTOR });
      await tx.insert(hrmsNominations).values({ id: nomId, tenantId: TENANT, trainingId: trId, employeeId: empPromo, status: "approved", createdBy: ACTOR, updatedBy: ACTOR });
    }));
  });
  it("completes a nomination and writes a training service-book entry", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/nominations/${nomId}/complete`, headers: { ...HR, ...CT },
      payload: { completedDate: "2024-06-03", result: "pass", score: 88, certificateRef: "CERT/1" } });
    expect(r.statusCode).toBe(202);
    expect(r.json().status).toBe("accepted");
    await drainF3();
    const sb = await runWithTenant(TENANT, () => db.transaction(async (tx) => tx.select().from(hrmsServiceBookEntries).where(eq(hrmsServiceBookEntries.employeeId, empPromo))));
    expect(sb.some((e) => e.entryType === "training")).toBe(true);
  });
  it("re-completing is blocked (409 ALREADY_COMPLETED)", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/hrms/nominations/${nomId}/complete`, headers: { ...HR, ...CT },
      payload: { completedDate: "2024-06-03", result: "pass" } });
    expect(r.statusCode).toBe(409);
  });
});
