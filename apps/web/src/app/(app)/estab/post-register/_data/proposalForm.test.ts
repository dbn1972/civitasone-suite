import { describe, it, expect } from "vitest";
import { buildProposalBody, EMPTY_PROPOSAL_FORM, rupeesToPaiseNumber, type ProposalFormState } from "./proposalForm";
import { CADRE_ID, POST_ID } from "./testData";

const base: ProposalFormState = { ...EMPTY_PROPOSAL_FORM, sanctionOrderRef: "GO/EST/2026/30", effectiveDate: "2026-07-01" };
const newPost: Partial<ProposalFormState> = {
  postNumber: "EST-2026-010", cadreId: CADRE_ID, designation: "Clerk", payLevel: "Level 4", orgUnit: "Accounts", office: "Secretariat",
  sanctionedCount: "5", sanctionOrderDate: "2026-06-20", annualPay: "3,60,000", annualAllowances: "90,000.50",
};

describe("buildProposalBody", () => {
  it("create: builds details with integer paise", () => {
    const r = buildProposalBody({ ...base, actionType: "create", ...newPost });
    expect(r).toEqual({
      ok: true,
      body: {
        actionType: "create", sanctionOrderRef: "GO/EST/2026/30", effectiveDate: "2026-07-01",
        details: {
          postNumber: "EST-2026-010", sanctionOrderDate: "2026-06-20", cadreId: CADRE_ID, designation: "Clerk", payLevel: "Level 4",
          orgUnit: "Accounts", office: "Secretariat", sanctionedCount: 5, annualPayPaise: 36000000, annualAllowancesPaise: 9000050,
        },
      },
    });
  });

  it("create: reports every missing required field", () => {
    const r = buildProposalBody({ ...base, actionType: "create" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(
      ["cadreId", "designation", "office", "orgUnit", "payLevel", "postNumber", "sanctionOrderDate", "sanctionedCount"].sort(),
    );
  });

  it("temporary: needs an end date on or after the effective date", () => {
    const early = buildProposalBody({ ...base, actionType: "temporary", ...newPost, effectiveTo: "2026-06-30" });
    expect(early.ok).toBe(false);
    const ok = buildProposalBody({ ...base, actionType: "temporary", ...newPost, effectiveTo: "2027-06-30" });
    expect(ok.ok && (ok.body.details as Record<string, unknown>).effectiveTo).toBe("2027-06-30");
  });

  it("abolish: target only, no details", () => {
    expect(buildProposalBody({ ...base, actionType: "abolish", targetPostId: POST_ID })).toEqual({
      ok: true,
      body: { actionType: "abolish", sanctionOrderRef: "GO/EST/2026/30", effectiveDate: "2026-07-01", targetPostId: POST_ID },
    });
    const missing = buildProposalBody({ ...base, actionType: "abolish" });
    expect(!missing.ok && missing.errors.targetPostId).toBeTruthy();
  });

  it("convert: sends only the revised fields that were filled", () => {
    const r = buildProposalBody({ ...base, actionType: "convert", targetPostId: POST_ID, postNumber: "EST-2026-011", sanctionOrderDate: "2026-06-20", designation: "Senior Clerk" });
    expect(r.ok && r.body).toMatchObject({ targetPostId: POST_ID, details: { postNumber: "EST-2026-011", designation: "Senior Clerk" } });
    expect(r.ok && Object.keys(r.body.details as object)).not.toContain("payLevel");
  });

  it("upgrade/downgrade: require a new pay level", () => {
    const r = buildProposalBody({ ...base, actionType: "upgrade", targetPostId: POST_ID, postNumber: "EST-2026-012", sanctionOrderDate: "2026-06-20" });
    expect(!r.ok && r.errors.payLevel).toBeTruthy();
  });

  it("rejects sub-paise or malformed money and non-integer counts", () => {
    const r = buildProposalBody({ ...base, actionType: "create", ...newPost, annualPay: "12.345", sanctionedCount: "2.5" });
    expect(!r.ok && r.errors.annualPay).toBeTruthy();
    expect(!r.ok && r.errors.sanctionedCount).toBeTruthy();
  });
});

describe("rupeesToPaiseNumber", () => {
  it("converts without float error", () => {
    expect(rupeesToPaiseNumber("0.10")).toBe(10);
    expect(rupeesToPaiseNumber("1,20,000.50")).toBe(12000050);
    expect(rupeesToPaiseNumber("")).toBeNull();
    expect(rupeesToPaiseNumber("-5")).toBeNull();
  });
});
