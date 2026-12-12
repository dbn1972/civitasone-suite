/**
 * HIGH (review of PR #1786): GET /v1/finance/bills[/:id] must serve bills the
 * service itself emits as `passed` / `on_hold` (and detail threeWayMatch
 * "pending") through the REAL route + sendValidated. Before the schema was
 * aligned with mapBillStatus the route threw on the first such row.
 * Also: POST /v1/finance/bills refuses a deactivated vendor (409).
 * repo / masters repo / commands are mocked; no Postgres needed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { signToken } from "@civitasone/auth";

const listBillsByTenant = vi.fn();
const findBillByIdAndTenant = vi.fn();
const getVendorById = vi.fn();
const getVendorNamesByIds = vi.fn();
const createBill = vi.fn();

vi.mock("../src/modules/payments/repo.js", () => ({
  listBillsByTenant: (...a: unknown[]) => listBillsByTenant(...a),
  findBillByIdAndTenant: (...a: unknown[]) => findBillByIdAndTenant(...a),
}));
vi.mock("../src/modules/masters/repo.js", () => ({
  getVendorById: (...a: unknown[]) => getVendorById(...a),
  // UAT b24: the bill route pre-checks the DDO master; this suite is DB-free, so the DDO "exists".
  ddoExists: async () => true,
  // GAP2-FINANCE-BILLS-VENDORNAME-01: listBillSummaries now resolves vendor
  // names from the masters repo (batched); provide the stub so these route
  // tests stay DB-free. Returns the names set by each test (default empty).
  getVendorNamesByIds: (...a: unknown[]) => getVendorNamesByIds(...a),
}));
vi.mock("../src/modules/payments/commands.js", () => ({ createBill: (...a: unknown[]) => createBill(...a) }));
// UAT T-EDGE b21: bill create now checks the head and its head-of-account code synchronously;
// these vendor-check tests use a head that exists with a valid HoA.
vi.mock("../src/modules/budget/repo.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/modules/budget/repo.js")>()),
  findHeadByIdAndTenant: vi.fn(async (id: string, tenantId: string) => ({ id, tenantId, hoaCode: "202001010010000002" })),
}));
vi.mock("../src/modules/hoa/domain.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/modules/hoa/domain.js")>()),
  assertValidHoAWithMaster: vi.fn(async () => undefined),
}));

import { paymentsRoutes } from "../src/modules/payments/routes.js";
import { financeErrorHandler } from "../src/shared/context.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "aaaaaaaa-3333-4000-8000-0000000000b1";
const ACTOR = "00000000-aaaa-4000-8000-0000000000b1";
const VENDOR = "66666666-aaaa-4000-8000-0000000000b1";
const HEAD = "66666666-bbbb-4000-8000-0000000000b1";

const hdr = (roles: string[]) => ({ authorization: `Bearer ${signToken({ sub: ACTOR, tid: TENANT, roles, sid: "s" }, SECRET)}` });
async function app() {
  const a = Fastify();
  a.setErrorHandler(financeErrorHandler);
  await a.register(paymentsRoutes);
  await a.ready();
  return a;
}
const row = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id, tenantId: TENANT, billNo: `B-${status}`, vendorId: VENDOR, netMinor: 150000n, createdAt: "2026-09-01T00:00:00.000Z",
  status, poRef: null, grnRef: null, ...over,
});

describe("bills routes with passed / on_hold rows", () => {
  beforeEach(() => { [listBillsByTenant, findBillByIdAndTenant, getVendorById, getVendorNamesByIds, createBill].forEach((m) => m.mockReset()); getVendorNamesByIds.mockResolvedValue(new Map()); getVendorById.mockResolvedValue(null); });

  it("GET /v1/finance/bills serves passed, on_hold, draft and approved rows (200, statuses as emitted)", async () => {
    listBillsByTenant.mockResolvedValue([
      row("00000000-0000-4000-8000-000000000001", "passed"),
      row("00000000-0000-4000-8000-000000000002", "on_hold"),
      row("00000000-0000-4000-8000-000000000003", "draft"),
      row("00000000-0000-4000-8000-000000000004", "approved"),
    ]);
    // GAP2-FINANCE-BILLS-VENDORNAME-01: a non-fixture vendor id resolves to its
    // real master-data name; an unresolved one shows "Unknown vendor".
    getVendorNamesByIds.mockResolvedValue(new Map([[VENDOR, "M/s Real Tenant Vendor Ltd."]]));
    const res = await (await app()).inject({ method: "GET", url: "/v1/finance/bills", headers: hdr(["finance_officer"]) });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    const statuses = body.map((b: { status: string }) => b.status);
    expect(statuses).toEqual(["passed", "on_hold", "pending", "passed"]);
    expect(body[0].vendor).toBe("M/s Real Tenant Vendor Ltd.");
    expect(body[0].vendor).not.toMatch(/^Vendor \(/);
  });

  // GAP-FINANCE-PAYMENTS-01: ids (not names) of the bill's creator and, while passed, its passer, so the
  // payment UI can stop offering "Release payment" to an officer the server would refuse.
  it("GET /v1/finance/bills exposes createdBy, and passedBy only while the bill is passed", async () => {
    const MAKER = "11111111-aaaa-4000-8000-0000000000b1";
    const PASSER = "22222222-aaaa-4000-8000-0000000000b1";
    listBillsByTenant.mockResolvedValue([
      row("00000000-0000-4000-8000-000000000001", "passed", { createdBy: MAKER, updatedBy: PASSER }),
      row("00000000-0000-4000-8000-000000000002", "pending", { createdBy: MAKER, updatedBy: MAKER }),
      row("00000000-0000-4000-8000-000000000003", "paid", { createdBy: MAKER, updatedBy: PASSER }),
    ]);
    // limit=7 keeps this list out of the per-tenant cache entry the first test above filled (list:50:0).
    const res = await (await app()).inject({ method: "GET", url: "/v1/finance/bills?limit=7", headers: hdr(["finance_officer"]) });
    expect(res.statusCode).toBe(200);
    const [passed, pending, paid] = JSON.parse(res.body);
    expect(passed).toMatchObject({ status: "passed", createdBy: MAKER, passedBy: PASSER });
    expect(pending.createdBy).toBe(MAKER);
    expect(pending).not.toHaveProperty("passedBy");
    expect(paid.createdBy).toBe(MAKER);
    expect(paid).not.toHaveProperty("passedBy");
  });

  it("GET /v1/finance/bills/:id carries the same actor ids on the detail", async () => {
    const MAKER = "11111111-aaaa-4000-8000-0000000000b1";
    const PASSER = "22222222-aaaa-4000-8000-0000000000b1";
    // A distinct bill id: the detail is cached per tenant+id, and the next test reads ...0001.
    const id = "00000000-0000-4000-8000-0000000000a1";
    findBillByIdAndTenant.mockResolvedValue(row(id, "passed", { createdBy: MAKER, updatedBy: PASSER }));
    const res = await (await app()).inject({ method: "GET", url: `/v1/finance/bills/${id}`, headers: hdr(["finance_officer"]) });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ status: "passed", createdBy: MAKER, passedBy: PASSER });
  });

  it("GET /v1/finance/bills/:id serves a passed bill with threeWayMatch 'pending' (PO without GRN)", async () => {
    findBillByIdAndTenant.mockResolvedValue(row("00000000-0000-4000-8000-000000000001", "passed", { poRef: "PO-1" }));
    const res = await (await app()).inject({ method: "GET", url: "/v1/finance/bills/00000000-0000-4000-8000-000000000001", headers: hdr(["finance_officer"]) });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ status: "passed", threeWayMatch: "pending" });
  });
});

describe("POST /v1/finance/bills vendor check", () => {
  const body = { billNo: "INV-1", vendorId: VENDOR, headId: HEAD, ddoCode: "DDO12345", grossMinor: "100000" };
  // Vendor-bill-number uniqueness (default ON, DEF-48) is not under test here and payments/repo is mocked without it: opt out.
  beforeEach(() => { vi.stubEnv("FINANCE_VENDOR_BILL_NO_UNIQUE", "0"); });
  afterEach(() => { vi.unstubAllEnvs(); });
  beforeEach(() => { getVendorById.mockReset(); createBill.mockReset().mockResolvedValue({ id: "x", status: "accepted", correlationId: "c" }); });

  it("409 VENDOR_INACTIVE for a deactivated vendor, and nothing is queued", async () => {
    getVendorById.mockResolvedValue({ id: VENDOR, isActive: false });
    const res = await (await app()).inject({ method: "POST", url: "/v1/finance/bills", headers: hdr(["finance_officer"]), payload: body });
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).code).toBe("VENDOR_INACTIVE");
    expect(createBill).not.toHaveBeenCalled();
  });

  it("accepts an active vendor", async () => {
    getVendorById.mockResolvedValue({ id: VENDOR, isActive: true });
    const res = await (await app()).inject({ method: "POST", url: "/v1/finance/bills", headers: hdr(["finance_officer"]), payload: body });
    expect(res.statusCode).toBe(202);
    expect(createBill).toHaveBeenCalledTimes(1);
  });

  it("an unknown vendor row is tolerated (bills.vendor_id has no FK yet)", async () => {
    getVendorById.mockResolvedValue(null);
    const res = await (await app()).inject({ method: "POST", url: "/v1/finance/bills", headers: hdr(["finance_officer"]), payload: body });
    expect(res.statusCode).toBe(202);
  });
});
