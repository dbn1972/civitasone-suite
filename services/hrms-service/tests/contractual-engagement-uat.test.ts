/**
 * UAT contractual-employee / engagement-policy defects (Section 8 company, contractual staff).
 *   D1  a tenant-defined contractual type (category contractual) is EPF, not NPS -- by CATEGORY, not literal code
 *   D2  create-employee holds an explicit pensionScheme to the same rule as the scheme-change route (422)
 *   D3  third_party staff are on no pension scheme (catalogue: no PF/ESI/NPS, agency-paid)
 *   D5/D6 contract eligibility + 60-month cap (pure rules; route/consumer covered in contracts-*.test.ts)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  defaultPensionScheme, schemeChangeVerdict, hireSchemeVerdict, schemeClassOf,
} from "../src/modules/employee/pension-scheme.js";
import { contractRulesFor } from "../src/modules/employee/engagement-policy.js";
import { calculateDurationMonths } from "../src/modules/contracts/domain.js";

const H = vi.hoisted(() => ({ inserted: [] as Array<Record<string, unknown>>, category: "contractual" }));

vi.mock("../src/shared/db.js", () => {
  const tx = {
    insert: () => ({ values: (v: Record<string, unknown>) => { H.inserted.push(v); return { returning: async () => [{ id: "00000000-0000-4000-8000-0000000000aa" }] }; } }),
  };
  return { scopedRead: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx), db: {}, sqlClient: {} };
});
vi.mock("../src/shared/infra.js", () => ({ queue: { publish: vi.fn() }, cache: { invalidate: vi.fn(), makeKey: (...a: string[]) => a.join(":") } }));
vi.mock("../src/shared/outbox.js", () => ({ enqueue: vi.fn(async () => undefined) }));
vi.mock("../src/shared/global-search.js", () => ({ syncEmployee: vi.fn(async () => undefined) }));
vi.mock("../src/modules/employee/engagement-policy.js", async (orig) => ({
  ...(await orig<typeof import("../src/modules/employee/engagement-policy.js")>()),
  resolveEngagementCategory: vi.fn(async () => H.category),
}));

import { createEmployee } from "../src/modules/employee/commands.js";

const ctx = { tenantId: "11111111-0000-0000-0000-000000000001", actorId: "22222222-0000-0000-0000-000000000002", correlationId: "c1", roles: ["hr_admin"] } as never;
const base = {
  employeeNo: "CNTR-0001", fullName: "Meera Iyer", dateOfJoining: "2026-10-28",
  departmentId: "33333333-0000-4000-8000-000000000003", designationId: "44444444-0000-4000-8000-000000000004",
  employeeType: "CNTR-ENG", basicMinor: 3500000,
} as never;

beforeEach(() => { H.inserted.length = 0; H.category = "contractual"; });

describe("D1: scheme resolved by engagement category, not literal code", () => {
  it("custom type with category contractual defaults to EPF (was NPS)", () => {
    expect(defaultPensionScheme({ dateOfJoining: "2026-10-28", employeeType: "CNTR-ENG", category: "contractual" })).toBe("EPF");
    expect(defaultPensionScheme({ dateOfJoining: "2026-10-28", employeeType: "CNTR-ENG" })).toBe("NPS"); // no category known -> unchanged fallback
  });
  it("such a type cannot be moved to NPS / GPF / UPS / NONE, only EPF", () => {
    const v = (to: string) => schemeChangeVerdict({ employeeType: "CNTR-ENG", category: "contractual", dateOfJoining: "2026-10-28", fromScheme: "EPF", toScheme: to, history: [] }).ok;
    expect(v("EPF")).toBe(true);
    for (const to of ["NPS", "GPF", "UPS", "NONE"]) expect(v(to)).toBe(false);
  });
  it("a custom type in the pay_scale category stays regular even if its code looks like 'contract'", () => {
    expect(schemeClassOf("contract", "pay_scale")).toBe("regular");
  });
  it("legacy / uncategorised codes keep the literal fallback", () => {
    expect(schemeClassOf("contract", "legacy")).toBe("epf");
    expect(schemeClassOf("psu", "other")).toBe("epf");
    expect(schemeClassOf("permanent", "legacy")).toBe("regular");
  });
});

describe("D3: third_party is on no pension scheme", () => {
  it("defaults to NONE by code and by category, and only NONE is allowed", () => {
    expect(defaultPensionScheme({ dateOfJoining: "2026-10-28", employeeType: "third_party" })).toBe("NONE");
    expect(defaultPensionScheme({ dateOfJoining: "2026-10-28", employeeType: "AGENCY-GUARD", category: "third_party" })).toBe("NONE");
    expect(schemeChangeVerdict({ employeeType: "third_party", dateOfJoining: "2026-10-28", fromScheme: "NPS", toScheme: "NONE", history: [] }).ok).toBe(true);
    expect(schemeChangeVerdict({ employeeType: "third_party", dateOfJoining: "2026-10-28", fromScheme: "NONE", toScheme: "NPS", history: [] }).ok).toBe(false);
  });
});

describe("D2: explicit scheme at hire is held to the change-route rule", () => {
  it("NPS / GPF / UPS / NONE for contractual are refused with PENSION_SCHEME_NOT_ALLOWED; EPF passes", () => {
    for (const s of ["NPS", "GPF", "UPS", "NONE"]) {
      expect(hireSchemeVerdict({ employeeType: "contractual", category: "contractual", dateOfJoining: "2026-10-28", scheme: s }))
        .toMatchObject({ ok: false, code: "PENSION_SCHEME_NOT_ALLOWED" });
    }
    expect(hireSchemeVerdict({ employeeType: "contractual", category: "contractual", dateOfJoining: "2026-10-28", scheme: "EPF" }).ok).toBe(true);
  });
  it("regular staff may still pick UPS at hire (not narrowed)", () => {
    expect(hireSchemeVerdict({ employeeType: "permanent", category: "pay_scale", dateOfJoining: "2026-10-28", scheme: "UPS" }).ok).toBe(true);
  });
  it("createEmployee rejects explicit NPS for a tenant-defined contractual type with 422 and inserts nothing", async () => {
    await expect(createEmployee(ctx, { ...(base as object), pensionScheme: "NPS" } as never))
      .rejects.toMatchObject({ status: 422, code: "PENSION_SCHEME_NOT_ALLOWED" });
    expect(H.inserted).toHaveLength(0);
  });
  it("createEmployee defaults a tenant-defined contractual type to EPF, and accepts explicit EPF", async () => {
    await createEmployee(ctx, base);
    await createEmployee(ctx, { ...(base as object), employeeNo: "CNTR-0002", pensionScheme: "EPF" } as never);
    expect(H.inserted.map((r) => r.pensionScheme)).toEqual(["EPF", "EPF"]);
  });
  it("createEmployee defaults a third_party employee to NONE", async () => {
    H.category = "third_party";
    await createEmployee(ctx, { ...(base as object), employeeType: "third_party" } as never);
    expect(H.inserted[0]?.pensionScheme).toBe("NONE");
  });
});

describe("D5/D6: contract eligibility and the 60-month cap", () => {
  const canonical = [{ category: "contractual", maxContractMonths: 60 }, { category: "pay_scale", maxContractMonths: null }];
  it("canonical contractual, tenant-defined contractual and legacy contract are eligible; permanent / pay_scale are not", () => {
    expect(contractRulesFor("contractual", [], canonical)).toMatchObject({ eligible: true, maxMonths: 60 });
    expect(contractRulesFor("CNTR-ENG", [{ code: "CNTR-ENG", category: "contractual" }], canonical)).toMatchObject({ eligible: true, maxMonths: 60 });
    expect(contractRulesFor("contract", [], canonical)).toMatchObject({ eligible: true, maxMonths: 60 });
    expect(contractRulesFor("permanent", [], canonical).eligible).toBe(false);
    expect(contractRulesFor("GRADE-A", [{ code: "GRADE-A", category: "pay_scale" }], canonical).eligible).toBe(false);
  });
  it("the cap boundary: 60 months allowed, 61 and 120 over", () => {
    expect(calculateDurationMonths("2026-01-01", "2031-01-01")).toBe(60);
    expect(calculateDurationMonths("2026-01-01", "2031-02-01")).toBe(61);
    expect(calculateDurationMonths("2026-01-01", "2036-01-01")).toBe(120);
  });
});
