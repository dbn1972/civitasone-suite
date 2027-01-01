/**
 * limitation-sla service (no DB): the transactional hooks other modules call, with the repo +
 * config-registry + outbox mocked so the control flow is exercised deterministically.
 * Proves: config-driven durations (nothing hardcoded), clock-vs-derived assessment, SLA
 * start/pause/resume/complete wiring to cases.target_disposal_date, reserved-order open/close.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const enqueued: Array<{ topic: string; payload: Record<string, unknown> }> = [];
const cfg = new Map<string, unknown>();

vi.mock("../src/shared/outbox.js", () => ({
  enqueue: vi.fn(async (_tx: unknown, e: { topic: string; payload: Record<string, unknown> }) => { enqueued.push(e); }),
  versionedUpdate: vi.fn(async () => {}),
}));
vi.mock("../src/modules/config-registry/repo.js", () => ({
  getConfigValueOnTx: vi.fn(async (_tx: unknown, _t: string, ns: string, key: string) => cfg.get(`${ns}/${key}`)),
}));
vi.mock("../src/modules/limitation-sla/repo.js", () => ({
  getCaseCore: vi.fn(), getClockByCaseKind: vi.fn(), getLatestOrderDate: vi.fn(),
  insertSla: vi.fn(async () => {}), getSlaByCaseKind: vi.fn(), setCaseTargetDisposal: vi.fn(async () => {}),
  getOpenReservedByCase: vi.fn(), insertReserved: vi.fn(async () => {}),
}));
// No working calendar configured in these unit tests => raw calendar-day behaviour (rollover is opt-in).
vi.mock("../src/modules/working-calendar/service.js", () => ({ resolveWorkingCalendarTx: vi.fn(async () => null) }));
vi.mock("../src/modules/scrutiny/repo.js", () => ({ insertDefect: vi.fn(async () => {}) }));

import * as repo from "../src/modules/limitation-sla/repo.js";
import * as scrutinyRepo from "../src/modules/scrutiny/repo.js";
import { versionedUpdate } from "../src/shared/outbox.js";
import {
  assessLimitation, startDisposalSla, transitionSla, openReservedOrder, closeReservedOrder,
  applyCaseStatusChange, flagTimeBarredFiling, loadReservedMaxDays,
} from "../src/modules/limitation-sla/service.js";

const tx = {} as never;
const T = "aaaaaaaa-1111-4000-8000-000000000001";
const CASE = "bbbbbbbb-1111-4000-8000-000000000002";
const ctx = { tenantId: T, actorId: "cccccccc-1111-4000-8000-000000000003", correlationId: "corr" };
const m = <F>(f: F) => f as unknown as ReturnType<typeof vi.fn>;

const slaRow = (over: Record<string, unknown> = {}) => ({
  id: "sla-1", version: 3, slaKind: "disposal", startedOn: "2027-01-01", slaDays: 30, targetDate: "2027-01-31",
  pausedTotalDays: 0, pausedSince: null, status: "running", completedOn: null, breachedOn: null, pauseReason: null, caseId: CASE, ...over,
});

beforeEach(() => {
  enqueued.length = 0; cfg.clear(); vi.clearAllMocks();
  m(repo.getCaseCore).mockResolvedValue({ id: CASE, caseType: "revenue_appeal", filingDate: "2027-03-01", status: "pending", version: 1 });
  m(repo.getClockByCaseKind).mockResolvedValue(undefined);
  m(repo.getLatestOrderDate).mockResolvedValue("2027-01-01");
});

describe("assessLimitation — config-driven, clock-aware", () => {
  it("derives the period from the case-type config key (nothing hardcoded)", async () => {
    cfg.set("limitation_period/revenue_appeal.appeal_order_date", { periodDays: 60 });
    const a = await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2027-03-02" });
    expect(a).toMatchObject({ applicable: true, source: "derived", dueDate: "2027-03-02", barred: false });
    const late = await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2027-03-03" });
    expect(late).toMatchObject({ barred: true, delayDays: 1 });
  });
  it("falls back to default.<kind> config, then to the documented code default (30d for appeal)", async () => {
    cfg.set("limitation_period/default.appeal_order_date", { periodDays: 10 });
    expect((await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2027-01-11" })).barred).toBe(false);
    expect((await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2027-01-12" })).barred).toBe(true);
    cfg.clear();
    expect((await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2027-01-31" })).barred).toBe(false);
    expect((await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2027-02-01" })).barred).toBe(true);
  });
  it("explicitly disabled / no trigger date / filing with no clock ⇒ not applicable (never blocks)", async () => {
    cfg.set("limitation_period/default.appeal_order_date", { enabled: false });
    expect((await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2099-01-01" })).applicable).toBe(false);
    cfg.clear();
    m(repo.getLatestOrderDate).mockResolvedValue(undefined);
    expect((await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2099-01-01" })).applicable).toBe(false);
    expect((await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "filing_cause_of_action", filedOn: "2099-01-01" })).applicable).toBe(false);
    m(repo.getCaseCore).mockResolvedValue(undefined);
    expect((await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2099-01-01" })).applicable).toBe(false);
  });
  it("an existing clock wins, and an approved condonation (later due date) un-bars the filing", async () => {
    m(repo.getClockByCaseKind).mockResolvedValue({ id: "clock-1", triggerDate: "2027-01-01", dueDate: "2027-02-20", status: "condoned" });
    const a = await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2027-02-15" });
    expect(a).toMatchObject({ source: "clock", clockId: "clock-1", barred: false });
    expect((await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2027-02-21" })).barred).toBe(true);
    m(repo.getClockByCaseKind).mockResolvedValue({ id: "clock-1", triggerDate: "2027-01-01", dueDate: "2027-01-31", status: "waived" });
    expect((await assessLimitation(tx, { tenantId: T, caseId: CASE, triggerKind: "appeal_order_date", filedOn: "2030-01-01" })).barred).toBe(false);
  });
});

describe("startDisposalSla — replaces the raw target_disposal_date derivation", () => {
  it("uses sla_timer.disposalDays for the case type and persists a tracker row", async () => {
    cfg.set("sla_timer/civil", { disposalDays: 90 });
    const r = await startDisposalSla(tx, { tenantId: T, caseId: CASE, caseType: "civil", filingDate: "2026-12-31", actorId: ctx.actorId });
    expect(r).toEqual({ targetDate: "2027-03-31", slaDays: 90 });
    expect(repo.insertSla).toHaveBeenCalledWith(tx, expect.objectContaining({ caseId: CASE, slaKind: "disposal", slaDays: 90, targetDate: "2027-03-31", startedOn: "2026-12-31" }));
  });
  it("defaults to 180 days when unconfigured or malformed", async () => {
    expect((await startDisposalSla(tx, { tenantId: T, caseId: CASE, caseType: "civil", filingDate: "2026-12-31", actorId: null })).slaDays).toBe(180);
    cfg.set("sla_timer/civil", { disposalDays: -4 });
    expect((await startDisposalSla(tx, { tenantId: T, caseId: CASE, caseType: "civil", filingDate: "2026-12-31", actorId: null })).targetDate).toBe("2027-06-29");
  });
});

describe("transitionSla / applyCaseStatusChange", () => {
  it("pause → version-guarded write + summary column + SlaPaused event", async () => {
    m(repo.getSlaByCaseKind).mockResolvedValue(slaRow());
    const r = await transitionSla(tx, ctx, { caseId: CASE, action: "pause", on: "2027-01-10", reason: "stay" });
    expect(r).toMatchObject({ changed: true, status: "paused" });
    expect(versionedUpdate).toHaveBeenCalledWith(tx, expect.anything(), expect.objectContaining({ expectedVersion: 3, set: expect.objectContaining({ status: "paused", pausedSince: "2027-01-10" }) }));
    expect(repo.setCaseTargetDisposal).toHaveBeenCalledWith(tx, T, CASE, "2027-01-31");
    expect(enqueued.map((e) => e.topic)).toEqual(["court.sla.paused"]);
  });
  it("resume pushes the stored target and the cases summary column out by the paused days", async () => {
    m(repo.getSlaByCaseKind).mockResolvedValue(slaRow({ status: "paused", pausedSince: "2027-01-10" }));
    await transitionSla(tx, ctx, { caseId: CASE, action: "resume", on: "2027-01-20" });
    expect(repo.setCaseTargetDisposal).toHaveBeenCalledWith(tx, T, CASE, "2027-02-10");
    expect(enqueued.map((e) => e.topic)).toEqual(["court.sla.resumed"]);
  });
  it("complete late → SlaBreached event + audit; on time → silent", async () => {
    m(repo.getSlaByCaseKind).mockResolvedValue(slaRow());
    await transitionSla(tx, ctx, { caseId: CASE, action: "complete", on: "2027-02-05" });
    expect(enqueued.map((e) => e.topic)).toEqual(["court.sla.breached", "audit.event.record"]);
    enqueued.length = 0;
    await transitionSla(tx, ctx, { caseId: CASE, action: "complete", on: "2027-01-31" });
    expect(enqueued).toEqual([]);
  });
  it("illegal/absent moves are no-ops, never throw", async () => {
    m(repo.getSlaByCaseKind).mockResolvedValue(undefined);
    expect((await transitionSla(tx, ctx, { caseId: CASE, action: "pause", on: "2027-01-10" })).changed).toBe(false);
    m(repo.getSlaByCaseKind).mockResolvedValue(slaRow({ status: "met" }));
    expect((await transitionSla(tx, ctx, { caseId: CASE, action: "complete", on: "2027-01-10" })).changed).toBe(false);
    m(repo.getSlaByCaseKind).mockResolvedValue(slaRow());
    expect((await transitionSla(tx, ctx, { caseId: CASE, action: "resume", on: "2027-01-10" })).changed).toBe(false);
  });
  it("pause statuses come from sla_timer config (default: appealed)", async () => {
    m(repo.getSlaByCaseKind).mockResolvedValue(slaRow());
    await applyCaseStatusChange(tx, ctx, { caseId: CASE, from: "disposed", to: "appealed", asOf: "2027-01-10" });
    expect(enqueued.map((e) => e.topic)).toContain("court.sla.paused");
    enqueued.length = 0;
    cfg.set("sla_timer/revenue_appeal", { pauseOnStatuses: ["part_heard"] });
    await applyCaseStatusChange(tx, ctx, { caseId: CASE, from: "pending", to: "part_heard", asOf: "2027-01-10" });
    expect(enqueued.map((e) => e.topic)).toContain("court.sla.paused");
  });
});

describe("reserved orders", () => {
  it("opening uses reserved_order_limit config (case type, then default, then 90d) and emits OrderReserved", async () => {
    m(repo.getOpenReservedByCase).mockResolvedValue(undefined);
    cfg.set("reserved_order_limit/default", { maxDays: 30 });
    await openReservedOrder(tx, ctx, { caseId: CASE, caseType: "civil", reservedOn: "2027-01-01" });
    expect(repo.insertReserved).toHaveBeenCalledWith(tx, expect.objectContaining({ maxDays: 30, expectedPronouncementDate: "2027-01-31", status: "reserved" }));
    expect(enqueued.map((e) => e.topic)).toEqual(["court.order.reserved", "audit.event.record"]);
    cfg.set("reserved_order_limit/civil", { maxDays: 15 });
    expect(await loadReservedMaxDays(tx, T, "civil")).toBe(15);
    cfg.clear();
    expect(await loadReservedMaxDays(tx, T, "civil")).toBe(90);
  });
  it("already-open reservation ⇒ idempotent no-op", async () => {
    m(repo.getOpenReservedByCase).mockResolvedValue({ id: "r1" });
    await openReservedOrder(tx, ctx, { caseId: CASE, caseType: null, reservedOn: "2027-01-01" });
    expect(repo.insertReserved).not.toHaveBeenCalled();
  });
  it("closing as pronounced records lateness; nothing open ⇒ false", async () => {
    m(repo.getOpenReservedByCase).mockResolvedValue({ id: "r1", status: "reserved", version: 2, orderId: null, expectedPronouncementDate: "2027-01-31" });
    expect(await closeReservedOrder(tx, ctx, { caseId: CASE, outcome: "pronounced", on: "2027-02-03", orderId: "o1" })).toBe(true);
    expect(enqueued[0]).toMatchObject({ topic: "court.order.reserved_pronounced", payload: { late: true } });
    m(repo.getOpenReservedByCase).mockResolvedValue(undefined);
    expect(await closeReservedOrder(tx, ctx, { caseId: CASE, outcome: "cancelled", on: "2027-02-03" })).toBe(false);
  });
  it("case status change opens on →reserved and closes on reserved→…", async () => {
    m(repo.getOpenReservedByCase).mockResolvedValue(undefined);
    await applyCaseStatusChange(tx, ctx, { caseId: CASE, from: "pending", to: "reserved", asOf: "2027-01-01" });
    expect(repo.insertReserved).toHaveBeenCalled();
    m(repo.getOpenReservedByCase).mockResolvedValue({ id: "r1", status: "reserved", version: 1, orderId: null, expectedPronouncementDate: "2027-03-31" });
    await applyCaseStatusChange(tx, ctx, { caseId: CASE, from: "reserved", to: "part_heard", asOf: "2027-01-05" });
    expect(versionedUpdate).toHaveBeenCalledWith(tx, expect.anything(), expect.objectContaining({ set: expect.objectContaining({ status: "cancelled" }) }));
  });
});

describe("flagTimeBarredFiling (scrutiny hook)", () => {
  it("raises a deterministic `limitation` defect for a barred filing; no-op when in time", async () => {
    m(repo.getClockByCaseKind).mockResolvedValue({ id: "c1", triggerDate: "2026-01-01", dueDate: "2027-01-01", status: "expired" });
    cfg.set("limitation_period/default.filing_cause_of_action", { periodDays: 365, condonable: true });
    expect(await flagTimeBarredFiling(tx, ctx, { caseId: CASE, scrutinyId: "s1" })).toBe(true);
    expect(scrutinyRepo.insertDefect).toHaveBeenCalledWith(tx, expect.objectContaining({ category: "limitation", severity: "major", scrutinyId: "s1", caseId: CASE }));
    expect(enqueued.map((e) => e.topic)).toEqual(["court.defect.raised", "audit.event.record"]);

    enqueued.length = 0; vi.mocked(scrutinyRepo.insertDefect).mockClear();
    m(repo.getCaseCore).mockResolvedValue({ id: CASE, caseType: "civil", filingDate: "2026-12-31", status: "filed", version: 1 });
    expect(await flagTimeBarredFiling(tx, ctx, { caseId: CASE, scrutinyId: "s1" })).toBe(false);
    expect(scrutinyRepo.insertDefect).not.toHaveBeenCalled();
  });
  it("no clock ⇒ no defect", async () => {
    expect(await flagTimeBarredFiling(tx, ctx, { caseId: CASE, scrutinyId: "s1" })).toBe(false);
  });
});
