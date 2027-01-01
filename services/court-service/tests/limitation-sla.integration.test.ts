/**
 * Limitation & SLA engine — REAL Postgres (RLS under the non-superuser court_svc role), real
 * consumers wired through the in-memory queue, real routes. Mirrors
 * cause-list-slot-config.integration.test.ts (DSN + seeding + withTenantConsumer + drain).
 *
 * Proves:
 *   - the 4 new tables are FORCE-RLS (unset GUC and other tenants see nothing)
 *   - SLA tracker is created at registration and cases.target_disposal_date is its summary
 *   - appeal creation is blocked when time-barred (422 at the route; never inserted) and is
 *     allowed once a maker-checker-approved condonation moves the due date
 *   - maker ≠ checker on a condonation decision (403)
 *   - scrutiny raises a `limitation` defect for a time-barred filing
 *   - reserved-order clock opens on →reserved, extends, pronounces on →disposed; SLA completes
 *   - the sweep emits Expired / SlaBreached / ReservedOrderOverdue events
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import { MemoryQueue, type Queue, type Handler } from "@civitasone/queue";
import { withTenantConsumer } from "@civitasone/db";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { registerCaseRegistryConsumers } from "../src/modules/case-registry/consumer.js";
import { registerCaseLifecycleConsumers } from "../src/modules/case-lifecycle/consumer.js";
import { registerScrutinyConsumers } from "../src/modules/scrutiny/consumer.js";
import { registerAppealConsumers } from "../src/modules/appeal/consumer.js";
import { registerLimitationSlaConsumers } from "../src/modules/limitation-sla/consumer.js";
import { istDateOf, addDaysIso } from "../src/modules/limitation-sla/domain.js";
import { drainAllQueues } from "../../../vitest.drain";

const SECRET = process.env.JWT_SECRET as string;
const T = randomUUID();
const OTHER = randomUUID();
const MAKER = randomUUID();   // registrar — files condonation
const CHECKER = randomUUID(); // judge — decides it
const COURT = randomUUID();
const CASE_APPEAL = randomUUID();   // revenue_appeal, issued order 2027-01-01 → appeal due 2027-01-31 (default 30d)
const CASE_SCRUT = randomUUID();    // filed 2027-03-01; cause-of-action clock due 2027-01-01 → time-barred
const CASE_SCRUT_OK = randomUUID(); // filed 2026-12-01 → in time
const CASE_LIFE = randomUUID();     // lifecycle / reserved-order
const ORDER_ID = randomUUID();

const hdr = (actor: string, roles: string[], tid = T) => ({
  authorization: `Bearer ${signToken({ sub: actor, tid, roles, sid: "s-lim" }, SECRET, 3600)}`,
  "x-tenant-id": tid, "content-type": "application/json",
});
const maker = () => hdr(MAKER, ["registrar"]);
const checker = () => hdr(CHECKER, ["judge"]);

let app: FastifyInstance;
let q: Queue;

async function asTenant<R>(tid: string, fn: (sql: typeof sqlClient) => Promise<R>): Promise<R> {
  return sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${tid}, true)`;
    return fn(sql as unknown as typeof sqlClient);
  }) as Promise<R>;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rows = async (tid: string, query: (sql: any) => Promise<any[]>): Promise<any[]> => asTenant(tid, (sql) => query(sql));

async function cleanup() {
  await asTenant(T, async (sql) => {
    for (const t of ["reserved_order", "sla_tracker", "delay_condonation", "limitation_clock", "appeals", "case_defect", "case_scrutiny", "orders"]) {
      await sql.unsafe(`DELETE FROM court.${t} WHERE tenant_id = '${T}'`);
    }
    await sql`DELETE FROM court.case_parties WHERE tenant_id = ${T}`;
    await sql`DELETE FROM court.case_state_transitions WHERE tenant_id = ${T}`;
    await sql`DELETE FROM court.config_entries WHERE tenant_id = ${T}`;
    await sql`DELETE FROM court.cases WHERE tenant_id = ${T}`;
    await sql`DELETE FROM court.courts WHERE tenant_id = ${T}`;
    await sql`DELETE FROM _outbox.messages WHERE tenant_id = ${T}`;
  });
}

const events = async (topic: string) =>
  rows(T, (sql) => sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${T} AND topic = ${topic}`);

beforeAll(async () => {
  app = await buildApp();
  q = new MemoryQueue();
  const raw = q.subscribe.bind(q);
  q.subscribe = ((topic: string, handler: Handler) => raw(topic, withTenantConsumer(handler) as Handler)) as typeof q.subscribe;
  const register = (topic: string, handler: unknown) => (q.subscribe as unknown as (t: string, h: unknown) => void)(topic, handler);
  registerCaseRegistryConsumers(register);
  registerCaseLifecycleConsumers(register);
  registerScrutinyConsumers(register);
  registerAppealConsumers(register);
  registerLimitationSlaConsumers(register);
  await q.start();

  await asTenant(T, async (sql) => {
    await sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES (${COURT}, ${T}, 'Lim Court', 'revenue_court')`;
    const mk = (id: string, type: string, status: string, filing: string | null, cnr: string) => sql`
      INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date)
      VALUES (${id}, ${T}, ${cnr}, ${type}, ${status}, ${status}, 'Matter', ${filing})`;
    await mk(CASE_APPEAL, "revenue_appeal", "disposed", "2026-06-01", "LIMAPPEAL0000001");
    await mk(CASE_SCRUT, "civil", "filed", "2027-03-01", "LIMSCRUT00000001");
    await mk(CASE_SCRUT_OK, "civil", "filed", "2026-12-01", "LIMSCRUTOK000001");
    await mk(CASE_LIFE, "civil", "pending", "2026-12-01", "LIMLIFE000000001");
    await sql`INSERT INTO court.orders (id, tenant_id, case_id, order_type, order_date, status)
      VALUES (${ORDER_ID}, ${T}, ${CASE_APPEAL}, 'final_order', '2027-01-01', 'issued')`;
    // Tenant-configured limitation for the cause-of-action clock (no code default for filing).
    await sql`INSERT INTO court.config_entries (id, tenant_id, namespace, config_key, value, active)
      VALUES (${randomUUID()}, ${T}, 'limitation_period', 'default.filing_cause_of_action', '{"periodDays":365,"condonable":true}'::jsonb, true)`;
    // CASE_LIFE: tenant config drives BOTH the disposal SLA and the reserved-order limit.
    await sql`INSERT INTO court.config_entries (id, tenant_id, namespace, config_key, value, active)
      VALUES (${randomUUID()}, ${T}, 'sla_timer', 'civil', '{"disposalDays":90}'::jsonb, true),
             (${randomUUID()}, ${T}, 'reserved_order_limit', 'default', '{"maxDays":45}'::jsonb, true)`;
  });
});

afterAll(async () => {
  await q.stop();
  await cleanup();
  await app.close();
  await sqlClient.end();
});

describe("RLS on the new tables", () => {
  const TABLES = ["limitation_clock", "delay_condonation", "sla_tracker", "reserved_order"];
  it("ENABLE + FORCE row level security on all four", async () => {
    const r = await sqlClient`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'court' AND relname = ANY(${TABLES})`;
    expect(r.length).toBe(4);
    for (const row of r) { expect(row.relrowsecurity).toBe(true); expect(row.relforcerowsecurity).toBe(true); }
  });
  it("an UNSET tenant GUC sees nothing; another tenant sees nothing; the owner tenant sees its row", async () => {
    const id = randomUUID();
    await asTenant(T, (sql) => sql`INSERT INTO court.sla_tracker (id, tenant_id, case_id, started_on, sla_days, target_date)
      VALUES (${id}, ${T}, ${randomUUID()}, '2027-01-01', 10, '2027-01-11')`);
    expect((await sqlClient`SELECT id FROM court.sla_tracker WHERE id = ${id}`).length).toBe(0);
    expect((await rows(OTHER, (sql) => sql`SELECT id FROM court.sla_tracker WHERE id = ${id}`)).length).toBe(0);
    expect((await rows(T, (sql) => sql`SELECT id FROM court.sla_tracker WHERE id = ${id}`)).length).toBe(1);
    await asTenant(T, (sql) => sql`DELETE FROM court.sla_tracker WHERE id = ${id}`);
  });
});

describe("SLA tracker at registration (replaces the raw target_disposal_date derivation)", () => {
  it("creates an sla_tracker row and writes its target into cases.target_disposal_date", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/court/cases", headers: maker(), payload: {
      cnrNumber: "LIMREG0000000001", caseType: "civil", filingDate: "2026-12-31", title: "Reg Matter", courtId: COURT,
      parties: [{ partyRole: "petitioner", name: "A B" }],
    } });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const c = await rows(T, (sql) => sql`SELECT id, target_disposal_date::text AS tdd FROM court.cases WHERE cnr_number = 'LIMREG0000000001'`);
    expect(c.length).toBe(1);
    const s = await rows(T, (sql) => sql`SELECT sla_days, started_on::text AS started, target_date::text AS target, status FROM court.sla_tracker WHERE case_id = ${c[0].id}`);
    expect(s).toEqual([{ sla_days: 90, started: "2026-12-31", target: "2027-03-31", status: "running" }]); // sla_timer.civil = 90 (config)
    expect(c[0].tdd).toBe("2027-03-31");
  });
});

describe("appeal limitation (§25.1) + delay condonation maker-checker", () => {
  const appeal = (filedDate: string) => app.inject({ method: "POST", url: "/v1/court/appeals", headers: maker(), payload: {
    originalCaseId: CASE_APPEAL, appealType: "appeal", grounds: "Order is contrary to record", filedDate,
  } });
  const appealCount = async () => (await rows(T, (sql) => sql`SELECT id FROM court.appeals WHERE original_case_id = ${CASE_APPEAL}`)).length;
  let clockId = "";
  let condonationId = "";

  it("in time (on the due date 2027-01-31) → accepted and inserted", async () => {
    const res = await appeal("2027-01-31");
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    expect(await appealCount()).toBe(1);
  });

  it("time-barred (2027-02-15) → 422 LIMITATION_BARRED at the route, nothing inserted", async () => {
    const res = await appeal("2027-02-15");
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("LIMITATION_BARRED");
    expect(res.json().error.details).toMatchObject({ dueDate: "2027-01-31", delayDays: 15, condonable: true });
    await drainAllQueues();
    expect(await appealCount()).toBe(1);
  });

  it("compute a persisted clock (trigger defaults to the latest issued order date)", async () => {
    const res = await app.inject({ method: "POST", url: `/v1/court/cases/${CASE_APPEAL}/limitation`, headers: maker(), payload: { triggerKind: "appeal_order_date" } });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ triggerDate: "2027-01-01", periodDays: 30 });
    await drainAllQueues();
    const c = await rows(T, (sql) => sql`SELECT id, due_date::text AS due, original_due_date::text AS orig FROM court.limitation_clock WHERE case_id = ${CASE_APPEAL}`);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ due: "2027-01-31", orig: "2027-01-31" });
    clockId = c[0].id;
    expect((await events("court.limitation.computed")).length).toBe(1);
  });

  it("file a condonation (20 days), then the SAME person cannot decide it (403 MAKER_CHECKER_VIOLATION)", async () => {
    const f = await app.inject({ method: "POST", url: `/v1/court/limitation/${clockId}/condonation`, headers: maker(), payload: { reason: "Order copy received late", daysSought: 20 } });
    expect(f.statusCode).toBe(202);
    condonationId = f.json().condonationId;
    await drainAllQueues();
    const c = await rows(T, (sql) => sql`SELECT status, requested_by::text AS by, version FROM court.delay_condonation WHERE id = ${condonationId}`);
    expect(c[0]).toMatchObject({ status: "filed", by: MAKER, version: 1 });

    const self = await app.inject({ method: "PATCH", url: `/v1/court/condonations/${condonationId}/decide`,
      headers: hdr(MAKER, ["judge"]), payload: { decision: "approved", expectedVersion: 1 } });
    expect(self.statusCode).toBe(403);
    expect(self.json().error.code).toBe("MAKER_CHECKER_VIOLATION");
    await drainAllQueues();
    expect((await rows(T, (sql) => sql`SELECT status FROM court.delay_condonation WHERE id = ${condonationId}`))[0].status).toBe("filed");
  });

  it("a stale optimistic-lock version is refused (409 CONDONATION_VERSION_CONFLICT)", async () => {
    const stale = await app.inject({ method: "PATCH", url: `/v1/court/condonations/${condonationId}/decide`,
      headers: checker(), payload: { decision: "approved", expectedVersion: 9 } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("CONDONATION_VERSION_CONFLICT");
  });

  it("a DIFFERENT actor approves → clock condoned, due date 2027-02-20; events + audit emitted", async () => {
    const d = await app.inject({ method: "PATCH", url: `/v1/court/condonations/${condonationId}/decide`,
      headers: checker(), payload: { decision: "approved", grantedDays: 20, expectedVersion: 1 } });
    expect(d.statusCode).toBe(202);
    await drainAllQueues();
    const c = await rows(T, (sql) => sql`SELECT status, decided_by::text AS by, new_due_date::text AS nd FROM court.delay_condonation WHERE id = ${condonationId}`);
    expect(c[0]).toMatchObject({ status: "approved", by: CHECKER, nd: "2027-02-20" });
    const k = await rows(T, (sql) => sql`SELECT status, due_date::text AS due, original_due_date::text AS orig, condonation_ref::text AS ref FROM court.limitation_clock WHERE id = ${clockId}`);
    expect(k[0]).toMatchObject({ status: "condoned", due: "2027-02-20", orig: "2027-01-31", ref: condonationId });
    expect((await events("court.condonation.filed")).length).toBe(1);
    expect((await events("court.condonation.approved")).length).toBe(1);
    const audit = await rows(T, (sql) => sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${T} AND topic = 'audit.event.record' AND payload->>'action' IN ('file_condonation','approve_condonation')`);
    expect(audit.length).toBe(2);
  });

  it("the previously time-barred appeal (2027-02-15) is now accepted; 2027-02-21 is still barred", async () => {
    const ok = await appeal("2027-02-15");
    expect(ok.statusCode).toBe(202);
    await drainAllQueues();
    expect(await appealCount()).toBe(2);
    const late = await appeal("2027-02-21");
    expect(late.statusCode).toBe(422);
    expect(late.json().error.details).toMatchObject({ dueDate: "2027-02-20", delayDays: 1 });
  });
});

describe("scrutiny flags a time-barred filing (§13 × §9.4)", () => {
  const scrutinize = async (caseId: string) => {
    const r = await app.inject({ method: "POST", url: `/v1/court/cases/${caseId}/scrutiny`, headers: maker(), payload: {} });
    expect(r.statusCode).toBe(202);
    await drainAllQueues();
  };
  const defects = (caseId: string) => rows(T, (sql) => sql`SELECT category, severity, status, scrutiny_id FROM court.case_defect WHERE case_id = ${caseId}`);

  it("cause-of-action 2026-01-01 + 365d (config) = due 2027-01-01; filed 2027-03-01 ⇒ a `limitation` defect", async () => {
    const c = await app.inject({ method: "POST", url: `/v1/court/cases/${CASE_SCRUT}/limitation`, headers: maker(), payload: { triggerKind: "filing_cause_of_action", triggerDate: "2026-01-01" } });
    expect(c.statusCode).toBe(202);
    await drainAllQueues();
    await scrutinize(CASE_SCRUT);
    const d = await defects(CASE_SCRUT);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ category: "limitation", severity: "major", status: "raised" });
    expect(d[0].scrutiny_id).not.toBeNull();
  });

  it("a filing made in time raises no defect", async () => {
    const c = await app.inject({ method: "POST", url: `/v1/court/cases/${CASE_SCRUT_OK}/limitation`, headers: maker(), payload: { triggerKind: "filing_cause_of_action", triggerDate: "2026-06-01" } });
    expect(c.statusCode).toBe(202);
    await drainAllQueues();
    await scrutinize(CASE_SCRUT_OK);
    expect(await defects(CASE_SCRUT_OK)).toHaveLength(0);
  });

  it("computing a limitation whose rule is explicitly disabled is an honest 422, not a silent 202", async () => {
    await asTenant(T, (sql) => sql`INSERT INTO court.config_entries (id, tenant_id, namespace, config_key, value, active)
      VALUES (${randomUUID()}, ${T}, 'limitation_period', 'default.review_order_date', '{"enabled":false}'::jsonb, true)`);
    const r = await app.inject({ method: "POST", url: `/v1/court/cases/${CASE_SCRUT}/limitation`, headers: maker(), payload: { triggerKind: "review_order_date", triggerDate: "2026-01-01" } });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe("LIMITATION_NOT_APPLICABLE");
  });
});

describe("reserved order + SLA lifecycle (case-lifecycle hook)", () => {
  const today = istDateOf(new Date());
  const status = (toStatus: string, expectedVersion: number) =>
    app.inject({ method: "PATCH", url: `/v1/court/cases/${CASE_LIFE}/status`, headers: maker(), payload: { toStatus, expectedVersion } });
  const version = async () => (await rows(T, (sql) => sql`SELECT version FROM court.cases WHERE id = ${CASE_LIFE}`))[0].version as number;
  const reserved = () => rows(T, (sql) => sql`SELECT id, status, version, reserved_on::text AS reserved_on, max_days, expected_pronouncement_date::text AS expected, pronounced_on::text AS pronounced FROM court.reserved_order WHERE case_id = ${CASE_LIFE}`);

  it("→ reserved opens a reserved_order whose limit comes from config (45d)", async () => {
    // Seed the SLA tracker the registration path would have created for this directly-inserted case.
    await asTenant(T, (sql) => sql`INSERT INTO court.sla_tracker (id, tenant_id, case_id, started_on, sla_days, target_date)
      VALUES (${randomUUID()}, ${T}, ${CASE_LIFE}, '2026-12-01', 90, '2027-03-01')`);
    expect((await status("reserved", await version())).statusCode).toBe(202);
    await drainAllQueues();
    const r = await reserved();
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ status: "reserved", reserved_on: today, max_days: 45, expected: addDaysIso(today, 45) });
    expect((await events("court.order.reserved")).length).toBe(1);
  });

  it("extend → status 'extended' with the new date and reference", async () => {
    const r0 = (await reserved())[0];
    const res = await app.inject({ method: "POST", url: `/v1/court/reserved-orders/${r0.id}/extend`, headers: checker(),
      payload: { newExpectedDate: addDaysIso(today, 60), extensionRef: "Bench note 12/2027", expectedVersion: r0.version } });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const r = (await reserved())[0];
    expect(r).toMatchObject({ status: "extended", expected: addDaysIso(today, 60) });
    const bad = await app.inject({ method: "POST", url: `/v1/court/reserved-orders/${r0.id}/extend`, headers: checker(),
      payload: { newExpectedDate: addDaysIso(today, 10), extensionRef: "earlier", expectedVersion: r.version } });
    expect(bad.statusCode).toBe(422);
  });

  it("read model: GET /cases/:id/limitation-sla reports the reserved order + SLA evaluated as of ?asOf", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/court/cases/${CASE_LIFE}/limitation-sla?asOf=${addDaysIso(today, 61)}`, headers: maker() });
    expect(res.statusCode).toBe(200);
    const b = res.json();
    expect(b.reservedOrders[0].evaluation).toMatchObject({ status: "overdue", overdueByDays: 1 });
    expect(b.sla[0].evaluation.status).toMatch(/running|breached/);
    expect(b.targetDisposalDate).toBe("2027-03-01");
  });

  it("sweep as of a far-future date → ReservedOrderOverdue, SlaBreached, LimitationExpired events; rows updated", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/court/limitation-sla/sweep", headers: hdr(MAKER, ["court_admin"]), payload: { asOf: "2099-01-01" } });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    expect((await reserved())[0].status).toBe("overdue");
    expect((await events("court.order.reserved_overdue")).length).toBeGreaterThanOrEqual(1);
    expect((await events("court.sla.breached")).length).toBeGreaterThanOrEqual(1);
    expect((await events("court.limitation.expired")).length).toBeGreaterThanOrEqual(1);
    // non-admin cannot sweep
    expect((await app.inject({ method: "POST", url: "/v1/court/limitation-sla/sweep", headers: maker(), payload: {} })).statusCode).toBe(403);
  });

  it("→ disposed pronounces the reservation and completes the SLA", async () => {
    // overdue → disposed is not a case transition from 'reserved' unless the case is still reserved; it is.
    expect((await status("disposed", await version())).statusCode).toBe(202);
    await drainAllQueues();
    expect((await reserved())[0]).toMatchObject({ status: "pronounced", pronounced: today });
    const s = await rows(T, (sql) => sql`SELECT status, completed_on::text AS done FROM court.sla_tracker WHERE case_id = ${CASE_LIFE}`);
    expect(s[0].done).toBe(today);
    expect(["met", "breached"]).toContain(s[0].status);
  });

  it("another tenant cannot read this case's limitation/SLA (404, RLS-scoped)", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/court/cases/${CASE_LIFE}/limitation-sla`, headers: hdr(MAKER, ["registrar"], OTHER) });
    expect(res.statusCode).toBe(404);
  });
});
