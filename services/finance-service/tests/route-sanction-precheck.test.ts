/** D1: POST /v1/finance/bills refuses synchronously (422 SANCTION_EXHAUSTED) when the sanction balance < bill net. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { signToken } from "@civitasone/auth";

const state = vi.hoisted(() => ({ sanction: null as null | { id: string; sanctionNo: string; amountMinor: bigint; utilisedMinor: bigint } }));
const createBill = vi.hoisted(() => vi.fn());
vi.mock("../src/modules/payments/commands.js", () => ({ createBill }));
vi.mock("../src/modules/masters/repo.js", () => ({ getVendorById: vi.fn(async () => null) }));
vi.mock("../src/modules/masters/ddo-commands.js", () => ({ assertBillDdoConfigured: vi.fn(async () => undefined) }));
vi.mock("../src/shared/idempotency.js", () => ({ idempotentCreate: vi.fn(async (_c: unknown, _k: string, _b: unknown, fn: () => Promise<unknown>) => fn()) }));
vi.mock("../src/modules/budget/repo.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/modules/budget/repo.js")>()),
  findHeadByIdAndTenant: vi.fn(async () => ({ id: "h", code: "5400", classification: "expense", isControl: false, hoaCode: "207101010101010101" })),
  hasChildHeadsTx: vi.fn(async () => false),
  findSanctionByIdAndTenant: vi.fn(async () => state.sanction),
}));

import { paymentsRoutes } from "../src/modules/payments/routes.js";
import { financeErrorHandler } from "../src/shared/context.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "aaaaaaaa-3333-4000-8000-0000000000d1";
const hdr = { authorization: `Bearer ${signToken({ sub: "00000000-aaaa-4000-8000-0000000000d1", tid: TENANT, roles: ["finance_officer"], sid: "s" }, SECRET)}` };
const SAN = "66666666-cccc-4000-8000-0000000000d1";
const body = { billNo: "INV-1", vendorId: "66666666-aaaa-4000-8000-0000000000d1", headId: "66666666-bbbb-4000-8000-0000000000d1", ddoCode: "DDO123456", grossMinor: "10000", sanctionRef: SAN };

async function post(payload: Record<string, unknown>) {
  const a = Fastify();
  a.setErrorHandler(financeErrorHandler);
  await a.register(paymentsRoutes);
  await a.ready();
  return a.inject({ method: "POST", url: "/v1/finance/bills", headers: hdr, payload });
}

beforeEach(() => {
  vi.stubEnv("FINANCE_VENDOR_BILL_NO_UNIQUE", "0");
  createBill.mockReset().mockResolvedValue({ id: "x", status: "accepted", correlationId: "c" });
});

describe("D1 route pre-check", () => {
  it("422 SANCTION_EXHAUSTED when net exceeds the available sanction balance; nothing published", async () => {
    state.sanction = { id: SAN, sanctionNo: "S-1", amountMinor: 8000n, utilisedMinor: 0n };
    const res = await post(body);
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("SANCTION_EXHAUSTED");
    expect(createBill).not.toHaveBeenCalled();
  });
  it("deductions reduce the net: 10000 gross - 3000 TDS = 7000 fits an 8000 balance (202)", async () => {
    state.sanction = { id: SAN, sanctionNo: "S-1", amountMinor: 8000n, utilisedMinor: 0n };
    const res = await post({ ...body, deductions: [{ type: "TDS", amountMinor: "3000" }] });
    expect(res.statusCode).toBe(202);
    expect(createBill).toHaveBeenCalledTimes(1);
  });
});
