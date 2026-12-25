/**
 * HRMS loans maker-checker routes (UAT defect D2) — real DB, no mocks.
 * Route-level guards only (buildApp() does not wire the consumers; the
 * state transitions themselves are covered in loans-consumer.test.ts).
 *  - a loan cannot be disbursed unless it is "approved";
 *  - the creator cannot approve (or disburse) their own loan;
 *  - a second actor can approve a pending loan, after which disburse is accepted.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import { withTenantScope } from "@civitasone/db";
import { pgSchema, uuid, varchar, integer, bigint, date } from "drizzle-orm/pg-core";
import { buildApp } from "../app.js";
import { db, sqlClient } from "../shared/db.js";
import { hrmsEmployees } from "../modules/employee/schema.js";
import type { FastifyInstance } from "fastify";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = randomUUID();

const hrmsLoans = pgSchema("employee").table("hrms_loans", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  loanType: varchar("loan_type", { length: 32 }).notNull(),
  sanctionedAmountMinor: bigint("sanctioned_amount_minor", { mode: "bigint" }).notNull().default(0n),
  interestRateBps: integer("interest_rate_bps").notNull().default(0),
  emiMinor: bigint("emi_minor", { mode: "bigint" }).notNull().default(0n),
  totalEmis: integer("total_emis").notNull().default(0),
  sanctionDate: date("sanction_date").notNull(),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  createdBy: uuid("created_by").notNull(),
});

function auth(sub: string, roles: string[]): { authorization: string } {
  return { authorization: `Bearer ${signToken({ sub, tid: TENANT, roles, sid: "sess-loan-approval" }, SECRET, 3600)}` };
}

const MAKER = randomUUID();
const CHECKER = randomUUID();
let app: FastifyInstance;
let empId: string;

async function seedLoan(status: string): Promise<string> {
  const id = randomUUID();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await withTenantScope(db, TENANT, (tx: any) => tx.insert(hrmsLoans).values({
    id, tenantId: TENANT, employeeId: empId, loanType: "personal",
    sanctionedAmountMinor: 1000000n, interestRateBps: 700, emiMinor: 86000n, totalEmis: 12,
    sanctionDate: "2026-12-20", status, createdBy: MAKER,
  }));
  return id;
}

beforeAll(async () => {
  app = await buildApp();
  empId = randomUUID();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await withTenantScope(db, TENANT, (tx: any) => tx.insert(hrmsEmployees).values({
    id: empId, tenantId: TENANT, employeeNo: "E-LOAN-1", fullName: "Loan Borrower",
    departmentId: randomUUID(), designationId: randomUUID(), dateOfJoining: "2020-01-15",
    createdBy: MAKER, updatedBy: MAKER,
  }));
});

afterAll(async () => {
  await app.close();
  await sqlClient.end();
});

describe("loan maker-checker", () => {
  it("a pending (unapproved) loan cannot be disbursed — 409 LOAN_NOT_APPROVED, even by a second actor", async () => {
    const id = await seedLoan("pending");
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/loans/${id}/disburse`, headers: auth(CHECKER, ["hr_admin"]) });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("LOAN_NOT_APPROVED");
  });

  it("the creator cannot approve their own loan (403)", async () => {
    const id = await seedLoan("pending");
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/loans/${id}/approve`, headers: auth(MAKER, ["hr_admin"]) });
    expect(r.statusCode).toBe(403);
  });

  it("a second actor can approve a pending loan (202); an already-approved loan cannot be approved again (409)", async () => {
    const id = await seedLoan("pending");
    const ok = await app.inject({ method: "PATCH", url: `/v1/hrms/loans/${id}/approve`, headers: auth(CHECKER, ["hr_admin"]) });
    expect(ok.statusCode).toBe(202);
    const again = await app.inject({ method: "PATCH", url: `/v1/hrms/loans/${await seedLoan("approved")}/approve`, headers: auth(CHECKER, ["hr_admin"]) });
    expect(again.statusCode).toBe(409);
  });

  it("an approved loan can be disbursed by a non-creator (202) but not by its creator (403)", async () => {
    const id = await seedLoan("approved");
    const self = await app.inject({ method: "PATCH", url: `/v1/hrms/loans/${id}/disburse`, headers: auth(MAKER, ["hr_admin"]) });
    expect(self.statusCode).toBe(403);
    const ok = await app.inject({ method: "PATCH", url: `/v1/hrms/loans/${id}/disburse`, headers: auth(CHECKER, ["hr_admin"]) });
    expect(ok.statusCode).toBe(202);
  });

  it("create rejects an out-of-range interestRateBps with a 4xx (no queue publish)", async () => {
    const r = await app.inject({
      method: "POST", url: "/v1/hrms/loans", headers: auth(MAKER, ["hr_admin"]),
      payload: { employeeId: empId, loanType: "personal", sanctionedAmountMinor: 1000000, interestRateBps: 10_000_000, totalEmis: 360, sanctionDate: "2026-12-20" },
    });
    expect(r.statusCode).toBe(400);
  });

  it("non-HR callers are rejected from approve/disburse (403)", async () => {
    const id = await seedLoan("pending");
    const r = await app.inject({ method: "PATCH", url: `/v1/hrms/loans/${id}/approve`, headers: auth(CHECKER, ["manager"]) });
    expect(r.statusCode).toBe(403);
  });
});
