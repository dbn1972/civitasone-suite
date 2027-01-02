/**
 * post-register - proposal form model + validation.
 *
 * Mirrors the discriminated body in services/estab-service/src/modules/posts/routes.ts (proposalBody):
 *   create | temporary  -> details = new post (temporary also effectiveTo)
 *   convert | upgrade | downgrade -> targetPostId + details = revised line (upgrade/downgrade need payLevel)
 *   abolish -> targetPostId only
 * Money is typed in rupees and converted to integer paise with no float maths.
 */
import { z } from "zod";
import { parseRupeesToPaise } from "@/lib/money";
import type { ActionType } from "./types";

export interface ProposalFormState {
  actionType: ActionType;
  sanctionOrderRef: string;
  effectiveDate: string;
  effectiveTo: string;
  targetPostId: string;
  postNumber: string;
  cadreId: string;
  designation: string;
  payLevel: string;
  orgUnit: string;
  office: string;
  sanctionedCount: string;
  sanctionOrderDate: string;
  annualPay: string;
  annualAllowances: string;
  costBasis: string;
}

export const EMPTY_PROPOSAL_FORM: ProposalFormState = {
  actionType: "create",
  sanctionOrderRef: "",
  effectiveDate: "",
  effectiveTo: "",
  targetPostId: "",
  postNumber: "",
  cadreId: "",
  designation: "",
  payLevel: "",
  orgUnit: "",
  office: "",
  sanctionedCount: "",
  sanctionOrderDate: "",
  annualPay: "",
  annualAllowances: "",
  costBasis: "",
};

export type ProposalErrors = Partial<Record<keyof ProposalFormState, string>>;
export type BuildResult = { ok: true; body: Record<string, unknown> } | { ok: false; errors: ProposalErrors };

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const needsTarget = (a: ActionType): boolean => a !== "create" && a !== "temporary";
export const carriesNewPost = (a: ActionType): boolean => a === "create" || a === "temporary";
export const carriesRevision = (a: ActionType): boolean => a === "convert" || a === "upgrade" || a === "downgrade";

export function buildProposalBody(f: ProposalFormState): BuildResult {
  const errors: ProposalErrors = {};
  const fail = (k: keyof ProposalFormState, m: string) => {
    if (!errors[k]) errors[k] = m;
  };
  const text = (k: keyof ProposalFormState, label: string, min: number, max?: number) => {
    const v = f[k].trim();
    if (v.length < min) fail(k, min <= 1 ? `${label} is required.` : `${label} needs at least ${min} characters.`);
    else if (max && v.length > max) fail(k, `${label} can be at most ${max} characters.`);
  };
  const date = (k: keyof ProposalFormState, label: string) => {
    if (!isoDate.safeParse(f[k]).success) fail(k, `Pick a valid ${label}.`);
  };

  text("sanctionOrderRef", "Sanction order reference", 3, 200);
  date("effectiveDate", "effective date");

  if (needsTarget(f.actionType) && !f.targetPostId) fail("targetPostId", "Choose the post this applies to.");

  const details: Record<string, unknown> = {};
  const cost: Record<string, unknown> = {};

  if (carriesNewPost(f.actionType) || carriesRevision(f.actionType)) {
    text("postNumber", "Post number", 3, 48);
    date("sanctionOrderDate", "sanction order date");
    details.postNumber = f.postNumber.trim();
    details.sanctionOrderDate = f.sanctionOrderDate;
  }

  if (carriesNewPost(f.actionType)) {
    if (!f.cadreId) fail("cadreId", "Choose a cadre.");
    text("designation", "Designation", 2);
    text("payLevel", "Pay level", 1, 16);
    text("orgUnit", "Organisation unit", 2);
    text("office", "Office", 2);
    const n = Number(f.sanctionedCount);
    if (!/^\d+$/.test(f.sanctionedCount.trim()) || !Number.isInteger(n) || n < 1 || n > 100000) {
      fail("sanctionedCount", "Enter a whole number of posts between 1 and 1,00,000.");
    }
    Object.assign(details, {
      cadreId: f.cadreId,
      designation: f.designation.trim(),
      payLevel: f.payLevel.trim(),
      orgUnit: f.orgUnit.trim(),
      office: f.office.trim(),
      sanctionedCount: n,
    });
    if (f.actionType === "temporary") {
      date("effectiveTo", "end date");
      if (isoDate.safeParse(f.effectiveTo).success && isoDate.safeParse(f.effectiveDate).success && f.effectiveTo < f.effectiveDate) {
        fail("effectiveTo", "The end date must be on or after the effective date.");
      }
      details.effectiveTo = f.effectiveTo;
    }
  }

  if (carriesRevision(f.actionType)) {
    // Revised line: only the fields the officer filled in are changed.
    if (f.cadreId) details.cadreId = f.cadreId;
    for (const k of ["designation", "orgUnit", "office"] as const) {
      if (f[k].trim()) {
        if (f[k].trim().length < 2) fail(k, "Enter at least 2 characters or leave this blank.");
        details[k] = f[k].trim();
      }
    }
    if (f.actionType === "upgrade" || f.actionType === "downgrade") text("payLevel", "New pay level", 1, 16);
    else if (f.payLevel.trim().length > 16) fail("payLevel", "Pay level can be at most 16 characters.");
    if (f.payLevel.trim()) details.payLevel = f.payLevel.trim();
  }

  if (carriesNewPost(f.actionType) || carriesRevision(f.actionType)) {
    for (const [k, out, label] of [
      ["annualPay", "annualPayPaise", "annual pay"],
      ["annualAllowances", "annualAllowancesPaise", "annual allowances"],
    ] as const) {
      if (!f[k].trim()) continue;
      const paise = parseRupeesToPaise(f[k], { allowZero: true });
      const n = paise === null ? NaN : Number(paise);
      if (paise === null || !Number.isSafeInteger(n)) fail(k, `Enter ${label} in rupees, for example 6,50,000 (up to two decimals).`);
      else cost[out] = n;
    }
    if (f.costBasis.trim()) {
      if (f.costBasis.length > 500) fail("costBasis", "Cost basis can be at most 500 characters.");
      cost.costBasis = f.costBasis.trim();
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const common = { actionType: f.actionType, sanctionOrderRef: f.sanctionOrderRef.trim(), effectiveDate: f.effectiveDate };
  if (f.actionType === "abolish") return { ok: true, body: { ...common, targetPostId: f.targetPostId } };
  const body: Record<string, unknown> = { ...common, details: { ...details, ...cost } };
  if (needsTarget(f.actionType)) body.targetPostId = f.targetPostId;
  return { ok: true, body };
}

/** Rupees -> integer paise for the cost forms; null when not a valid non-negative amount with <= 2 decimals. */
export function rupeesToPaiseNumber(input: string): number | null {
  const p = parseRupeesToPaise(input, { allowZero: true });
  if (p === null) return null;
  const n = Number(p);
  return Number.isSafeInteger(n) ? n : null;
}
