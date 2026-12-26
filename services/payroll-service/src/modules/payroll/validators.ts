import { z } from "zod";
import { listQuerySchema } from "@civitasone/schemas/common";
import { zIsoDate, istToday, addYears, yearsFromEnv } from "@civitasone/schemas/validators";
import { REIMBURSEMENT_ATTACHMENT_MAX, revisionSanityIssue } from "./fin03-domain.js";

/**
 * F3 (HR/Payroll manual review): a payroll run's month must be a REAL calendar month
 * (MM 01-12) within a sane window. The field regex /^\d{4}-\d{2}$/ alone accepted an
 * impossible month (e.g. 2027-99) and arbitrarily-future years, so a period like 2027-08
 * produced failed / duplicate future-dated runs. The window is env-overridable
 * (PAYROLL_RUN_MAX_FUTURE_MONTHS default 1, PAYROLL_RUN_MAX_PAST_MONTHS default 120);
 * `now` (YYYY-MM-DD) is injectable for tests. Returns a message, or null when acceptable.
 */
export function payrollRunMonthIssue(month: string, now: string = istToday()): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return "month must be written YYYY-MM";
  const year = Number(m[1]);
  const mon = Number(m[2]);
  if (mon < 1 || mon > 12) return "month must be a real calendar month (YYYY-MM, 01-12)";
  const envInt = (name: string, fallback: number): number => {
    const raw = Number(process.env[name]);
    return Number.isInteger(raw) && raw >= 0 ? raw : fallback;
  };
  const maxFuture = envInt("PAYROLL_RUN_MAX_FUTURE_MONTHS", 1);
  const maxPast = envInt("PAYROLL_RUN_MAX_PAST_MONTHS", 120);
  const idx = year * 12 + (mon - 1);
  const nowIdx = Number(now.slice(0, 4)) * 12 + (Number(now.slice(5, 7)) - 1);
  if (idx > nowIdx + maxFuture) {
    return maxFuture === 0
      ? "a payroll run cannot be for a future month"
      : `a payroll run cannot be more than ${maxFuture} month(s) ahead of the current month`;
  }
  if (idx < nowIdx - maxPast) return `a payroll run cannot be more than ${maxPast} months before the current month`;
  return null;
}

export const createStructureBody = z.object({
  name:        z.string().min(1).max(128),
  description: z.string().max(500).optional(),
  isDefault:   z.boolean().default(false),
});
export type CreateStructureBody = z.infer<typeof createStructureBody>;

export const createRunBody = z.object({
  runNo:        z.string().min(1).max(64),
  month:        z.string().regex(/^\d{4}-\d{2}$/, "must be YYYY-MM"),
  departmentId: z.string().uuid().optional(),
  // Multi-DDO: scope a run to one DDO; employees are grouped by department->DDO.
  ddoCode:      z.string().min(1).max(32).optional(),
  // structureId is irrelevant for pensioner runs (pension uses the pensioner master).
  structureId:  z.string().uuid().optional(),
  runType:      z.enum(["regular", "supplementary", "arrears", "pensioner"]).optional(),
  // GAP-PAYROLL-PAY-GROUPS-03: pay-group runs. One regular run is created per
  // selected pay group (a pay group is one bill); each includes exactly the
  // employees whose membership covers `month`. Omit all three for the legacy
  // whole-tenant / DDO run (behaviour unchanged).
  payGroupId:         z.string().uuid().optional(),
  payGroupIds:        z.array(z.string().uuid()).min(1).max(20).optional(),
  allPayGroupsOfDdo:  z.boolean().optional(),
}).refine((b) => b.runType === "pensioner" || b.structureId != null, {
  message: "structureId is required for non-pensioner runs",
  path: ["structureId"],
}).refine((b) => !b.allPayGroupsOfDdo || (b.ddoCode != null && b.payGroupId === undefined && b.payGroupIds === undefined), {
  message: "allPayGroupsOfDdo needs ddoCode and cannot be combined with payGroupId / payGroupIds",
  path: ["allPayGroupsOfDdo"],
}).superRefine((b, ctx) => {
  // F3: bound the run month to a real calendar month inside a sane window (see payrollRunMonthIssue).
  const issue = payrollRunMonthIssue(b.month);
  if (issue) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["month"], message: issue });
});
export type CreateRunBody = z.infer<typeof createRunBody>;

// fix/high-data-issues: optional exact-month filter for GET /v1/payroll/runs
// so a caller that already knows the target period (e.g. the run detail
// page's month-over-month comparison) can ask for just that one row instead
// of paging through the tenant's whole run history to find it client-side.
export const listRunsQuery = listQuerySchema.extend({
  month: z.string().regex(/^\d{4}-\d{2}$/, "must be YYYY-MM").optional(),
});
export type ListRunsQuery = z.infer<typeof listRunsQuery>;

export const idParam = z.object({ id: z.string().uuid() });

/**
 * GAP-PAYROLL-DETAIL-02: the optional body of PATCH /runs/:id/{approve,disburse,revert}.
 * The web dialog collects a reason (>= 10 chars) for each irreversible step; it is
 * recorded on the audit event. Absent is fine (older callers); present must be a real
 * sentence, not a character.
 *
 * OWNER DECISION (open): `reason` is optional on the wire, so the 10-character rule
 * is a web-dialog gate only -- a direct API call (script, other client) can still
 * approve or disburse without a recorded reason. Maker-checker itself is enforced
 * server-side regardless. Making `reason` required here (and on the F&F disburse
 * body, fnf/routes.ts) is a one-line change, but it breaks every client that does not
 * send one yet (e.g. scripts/dev/test-hr-payroll-flow.mjs), so it waits for the owner
 * to confirm all API clients are updated.
 */
export const runActionBody = z.object({
  reason: z.string().trim().min(10).max(1000).optional(),
});
export type RunActionBody = z.infer<typeof runActionBody>;

/**
 * PATCH /runs/:id/disburse. A run is disbursed only after its bank file / NACH / transfer ledger rows exist; the
 * salary was paid by another channel (cheque, treasury, an earlier file) only with this explicit, reasoned override.
 */
export const disburseRunBody = runActionBody.extend({
  paymentOutsideSystem: z.boolean().optional(),
});
export type DisburseRunBody = z.infer<typeof disburseRunBody>;

/** UAT L2-N3 review: send back / stuck-run recovery -- the reason is mandatory. */
export const runReasonBody = z.object({
  reason: z.string().trim().min(10).max(1000),
});

/**
 * T-STAT M-ZERO: PATCH /runs/:id/approve. `zeroBasicExclusions` explicitly
 * excludes named Rs 0-basic slips (HRMS basic missing) from the approval
 * guard, each with a reason that is recorded on the approval audit event.
 */
const employeeReason = z.object({
  employeeId: z.string().uuid(),
  reason: z.string().trim().min(10).max(500),
});
export const approveRunBody = runActionBody.extend({
  zeroBasicExclusions: z.array(employeeReason).max(5000).optional(),
  /** Review SF4: acknowledgement of each employee whose arrears exceed the review threshold. */
  arrearsAcknowledgements: z.array(employeeReason).max(5000).optional(),
  /** UAT T-PERIOD D-02b: acknowledgement of each slip with net pay <= 0 / deductions above gross. */
  netPayAcknowledgements: z.array(employeeReason).max(5000).optional(),
  /** PR #2459 review B2: acknowledgement of each employee with presumed TDS months / an unrecoverable TDS shortfall. */
  tdsAcknowledgements: z.array(employeeReason).max(5000).optional(),
});

/** Review SF4 / SF5: GET /v1/payroll/runs/:id/approval-review (money as paise digit strings). */
export const runApprovalReviewResponse = z.object({
  runId: z.string().uuid(),
  zeroBasic: z.array(z.object({ employeeId: z.string(), employeeNo: z.string() })),
  arrears: z.object({
    totalMinor: z.string().regex(/^\d+$/),
    thresholdBps: z.number().int().nonnegative(),
    employees: z.array(z.object({
      employeeId: z.string(), employeeNo: z.string(),
      arrearsMinor: z.string().regex(/^\d+$/), regularGrossMinor: z.string().regex(/^-?\d+$/),
      requiresReview: z.boolean(),
    })),
  }),
  /** UAT T-PERIOD D-02b: slips that pay nothing (net <= 0 or deductions above gross); each needs an acknowledgement. */
  nonPositiveNet: z.array(z.object({
    employeeId: z.string(), employeeNo: z.string(),
    grossMinor: z.string().regex(/^-?\d+$/), totalDeductionsMinor: z.string().regex(/^-?\d+$/),
    netPayMinor: z.string().regex(/^-?\d+$/), tdsMinor: z.string().regex(/^-?\d+$/),
  })),
  /** PR #2459 review B2: TDS signals (presumed months, excess, shortfall, deferred recovery) with the text the approver reads. */
  tds: z.array(z.object({
    employeeId: z.string(), employeeNo: z.string(),
    kind: z.enum(["presumed_months", "excess", "shortfall", "recovery_deferred"]),
    amountMinor: z.string().regex(/^\d+$/), presumedMonths: z.number().int().nonnegative(),
    finalMonth: z.boolean(), requiresAck: z.boolean(), message: z.string(),
  })),
  // Delta review: EPF members whose EPS eligibility is not recorded (treated
  // as EPS members); with policy "block" approval is refused until recorded.
  epsUnrecorded: z.object({
    policy: z.enum(["advisory", "block"]),
    employees: z.array(z.object({ employeeId: z.string(), employeeNo: z.string() })),
  }),
});
export type RunApprovalReview = z.infer<typeof runApprovalReviewResponse>;
export type ApproveRunBody = z.infer<typeof approveRunBody>;

// Multi-DDO admin
export const createDdoBody = z.object({
  ddoCode: z.string().min(1).max(32),
  name:    z.string().min(1).max(200),
  // GAP-PAYROLL-DDOS-02: with a `reason`, this is the DDO's COMPLETE
  // department set -- departments no longer listed are unmapped (the web UI
  // always sends the full set plus a reason, and shows the diff). Without a
  // reason the list is add-only, as before, so an older client sending []
  // cannot wipe the mapping. Omitted = leave the mapping untouched.
  departmentIds: z.array(z.string().uuid()).max(500)
    .transform((ids) => [...new Set(ids)])
    .optional(),
  // Recorded on the audit event (before/after department sets).
  reason: z.string().trim().min(10).max(500).optional(),
});
export type CreateDdoBody = z.infer<typeof createDdoBody>;

// Pensioner master admin. Money is paise (bigint, sent as integer string/number).
// GAP-PAYROLL-PENSIONERS-NEW-01: was `z.union([z.string(), z.number()])
// .transform(BigInt)` -- BigInt("12.5") / BigInt("abc") threw a raw
// SyntaxError out of the transform (a 500, not a 400), and negatives passed.
// Now a whole, non-negative paise integer only.
const paise = z.union([
  z.string().regex(/^\d{1,15}$/, "must be a whole number of paise"),
  z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
]).transform((v) => BigInt(v));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");
/**
 * Today as YYYY-MM-DD in Asia/Kolkata (UTC+5:30, no DST) -- the same calendar
 * the web form uses (lib/formatters todayIST), so a date entered on the IST
 * morning before UTC midnight isn't rejected by one side only. ISO date
 * strings compare correctly as text.
 */
const IST_OFFSET_MS = 330 * 60 * 1000;
const todayIso = (): string => new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
// GAP-PAYROLL-PENSIONERS-NEW-02: format rules for the bank/PAN fields. The
// web form enforces the same rules client-side; the server must still check.
export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const BANK_ACCOUNT_REGEX = /^\d{9,18}$/;
export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const createPensionerBody = z.object({
  ppoNo:                 z.string().min(1).max(64),
  fullName:              z.string().min(1).max(200),
  dateOfBirth:           isoDate,
  // GAP-PAYROLL-PENSIONERS-NEW-01: a blank web field used to arrive as 0 and
  // create an "active" pensioner with a ₹0.00 basic pension.
  basicPensionMinor:     paise.refine((v) => v > 0n, "basic pension must be greater than zero"),
  commutedPensionMinor:  paise.optional(),
  commutationDate:       isoDate.optional(),
  medicalAllowanceMinor: paise.optional(),
  ddoCode:               z.string().min(1).max(32).optional(),
  bankAccountNo:         z.string().regex(BANK_ACCOUNT_REGEX, "bank account must be 9-18 digits").optional(),
  bankIfsc:              z.string().regex(IFSC_REGEX, "invalid IFSC").optional(),
  pan:                   z.string().regex(PAN_REGEX, "invalid PAN").optional(),
  taxRegime:             z.enum(["old", "new"]).default("new"),
}).superRefine((b, ctx) => {
  // GAP-PAYROLL-PENSIONERS-NEW-01: DOB must not be in the future.
  if (b.dateOfBirth > todayIso()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["dateOfBirth"], message: "date of birth cannot be in the future" });
  }
  // GAP-PAYROLL-PENSIONERS-NEW-04: commuted amount and commutation date are a
  // pair -- both (amount > 0 and a date) or neither.
  const hasCommutedAmount = (b.commutedPensionMinor ?? 0n) > 0n;
  const hasCommutationDate = b.commutationDate !== undefined;
  if (hasCommutedAmount !== hasCommutationDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [hasCommutedAmount ? "commutationDate" : "commutedPensionMinor"],
      message: "commuted pension and commutation date must be given together",
    });
  }
  if (b.commutationDate !== undefined) {
    if (b.commutationDate < b.dateOfBirth) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["commutationDate"], message: "commutation date cannot be before date of birth" });
    }
    if (b.commutationDate > todayIso()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["commutationDate"], message: "commutation date cannot be in the future" });
    }
  }
});
export type CreatePensionerBody = z.infer<typeof createPensionerBody>;

export const slipQueryParams = z.object({
  runId: z.string().uuid().optional(),
});

// ─── CQRS lift (quality-payroll-95): arrears/bonus/reimbursements ──────────
// Hoisted out of world-class-routes.ts (were inline z.object literals) so
// commands.ts can share the exact same shape/types as the route validation —
// mirrors createDdoBody/createPensionerBody above.
// BUG-4 fix: oldAmountMinor/newAmountMinor are absolute salary-component
// amounts — like createEmployeeBody.basicMinor in hrms-service, they can
// never legitimately be negative — so both get the same .nonnegative()
// floor. The DELTA between them (newAmountMinor - oldAmountMinor, computed
// and persisted as difference_minor in consumer.ts's arrearCreate handler)
// is deliberately left unconstrained in sign: a back-dated pay DECREASE is
// a legitimate business case (demotion, correction of a prior overpayment)
// and must produce a negative delta so it is recovered, not paid out. This
// mirrors the codebase's own established pattern for the automatic
// retro-arrears generator (consumer.ts generateRetroArrears, "H1" comment),
// which explicitly treats a negative basicDelta as an ARREAR_RECOVERY, not
// as invalid input. Constraining the two inputs (not the result) is
// therefore the business-correct floor here.
export const createArrearBody = z.object({
  employeeId:     z.string().uuid(),
  componentCode:  z.string(),
  fromPeriod:     z.string(),
  toPeriod:       z.string(),
  oldAmountMinor: z.number().int().nonnegative(),
  newAmountMinor: z.number().int().nonnegative(),
  reason:         z.string().optional(),
}).superRefine((b, ctx) => {
  // UAT: a malformed period / reversed range / future period / zero difference used to return 202 and create nothing
  // (the DB CHECKs failed in the consumer). Refuse them at the door with a real 400.
  const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
  const okFrom = PERIOD.test(b.fromPeriod), okTo = PERIOD.test(b.toPeriod);
  if (!okFrom) ctx.addIssue({ code: "custom", path: ["fromPeriod"], message: "must be a real month, YYYY-MM" });
  if (!okTo) ctx.addIssue({ code: "custom", path: ["toPeriod"], message: "must be a real month, YYYY-MM" });
  if (okFrom && okTo) {
    if (b.fromPeriod > b.toPeriod) ctx.addIssue({ code: "custom", path: ["toPeriod"], message: "toPeriod must not be before fromPeriod" });
    const thisMonth = istToday().slice(0, 7);
    if (b.toPeriod > thisMonth) ctx.addIssue({ code: "custom", path: ["toPeriod"], message: "arrears cannot be for a future period" });
  }
  if (b.newAmountMinor === b.oldAmountMinor) ctx.addIssue({ code: "custom", path: ["newAmountMinor"], message: "old and new amounts are equal: there is no arrear difference" });
});
export type CreateArrearBody = z.infer<typeof createArrearBody>;

// BUG-4 fix: basicMinor here is the salary base a bonus percentage is
// computed against (see consumer.ts bonusCompute: basicMinor * bonusPctBps).
// Unlike an arrear delta, there is no legitimate business case for a
// negative basic here, so the input itself gets the floor (no signed
// "result" to preserve, unlike createArrearBody above).
// round2 fix (regression re-test): bonusPct had no floor, unlike its sibling
// basicMinor above — a negative bonusPct (e.g. -8.33) survived to the
// consumer's bonusCompute handler and produced a negative bonus_amount_minor,
// which collectAdHocEarnings (payroll/consumer.ts) then feeds in as a
// negative "earning" line, bypassing the protected-net floor that only
// guards recognized deductions. Same floor, same rationale as basicMinor.
// GAP-PAYROLL-BONUS-03: the web form's 8.33-20 range (Payment of Bonus Act
// s.10 minimum / s.11 maximum) was enforced only by HTML min/max -- a
// cleared or scripted value reached this route unchecked. Same bounds here
// so the server is authoritative; at most 2 decimals so the consumer's
// bps conversion (Math.round(pct * 100)) is exact. fy is "YYYY-YY" with
// consecutive years (2025-26), the same shape every other payroll FY uses.
const BONUS_FY_RE = /^(\d{4})-(\d{2})$/;
export const computeBonusBody = z.object({
  employeeId: z.string().uuid(),
  fy:         z.string().regex(BONUS_FY_RE).refine((fy) => {
    const m = BONUS_FY_RE.exec(fy);
    return !!m && Number(m[2]) === (Number(m[1]) + 1) % 100;
  }, "fy must be consecutive years, e.g. 2025-26"),
  basicMinor: z.number().int().nonnegative(),
  bonusPct:   z.number().min(8.33).max(20)
    .refine((p) => Math.abs(p * 100 - Math.round(p * 100)) < 1e-9, "bonusPct allows at most 2 decimals")
    .default(8.33),
  // GAP-PAYROLL-BONUS-02: why the basic differs from the HRMS value the form prefilled (audited, never part of the amount).
  overrideReason: z.string().trim().min(5).max(256).optional(),
});
export type ComputeBonusBody = z.infer<typeof computeBonusBody>;

export const createReimbursementBody = z.object({
  employeeId:  z.string().uuid(),
  category:    z.enum(["medical", "travel", "lta", "food", "telephone", "internet", "fuel", "other"]),
  amountMinor: z.number().int().positive(),
  billDate:    z.string().optional(),
  billRef:     z.string().max(128).optional(),
  // GAP-PAYROLL-REIMBURSEMENTS-04: a real calendar month (2026-13 was
  // accepted), same "YYYY-MM" the payroll run compares against.
  period:      z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "period must be YYYY-MM"),
  // GAP-PAYROLL-REIMBURSEMENTS-03: private object-store keys from the
  // presign endpoint (the route checks each lives under this tenant's prefix
  // and was actually uploaded). Bill/receipt images and PDFs only -- never
  // file bytes through this API.
  attachmentKeys: z.array(z.string().min(1).max(400)).max(REIMBURSEMENT_ATTACHMENT_MAX).optional(),
  // Receipt policy: true = the filer signs a self-declaration in place of a
  // receipt (honoured only where the tenant's rule for the category allows it
  // for this amount; recorded on the claim and in the audit trail).
  selfDeclaration: z.boolean().optional(),
});
export type CreateReimbursementBody = z.infer<typeof createReimbursementBody>;

// GAP-PAYROLL-REIMBURSEMENTS-02: approve takes an optional note; reject
// requires a reason (it is the only record of why the claimant was refused).
export const reimbursementDecisionBody = z.object({
  reason: z.string().trim().max(512).optional(),
});
export const reimbursementRejectBody = z.object({
  reason: z.string().trim().min(10).max(512),
});

// ─── F3 leftover CQRS: salary revisions / settings ─────────────────────────
// Hoisted out of world-class-routes.ts (were inline z.object literals) so
// commands.ts can share the exact same shape/types as the route validation —
// mirrors createArrearBody/computeBonusBody/createReimbursementBody above.
export const createSalaryRevisionBody = z.object({
  employeeId:    z.string().uuid(),
  // UAT T-EDGE TE-01 / TE-07 (S01-S04): a real date, at most SALARY_REVISION_MAX_PAST_YEARS (default 5,
  // pay-commission arrears) back and SALARY_REVISION_MAX_FUTURE_YEARS (default 1) ahead.
  effectiveDate: zIsoDate({ label: "effective date", window: () => ({ min: addYears(istToday(), -yearsFromEnv("SALARY_REVISION_MAX_PAST_YEARS", 5)), max: addYears(istToday(), yearsFromEnv("SALARY_REVISION_MAX_FUTURE_YEARS", 1)) }) }),
  // .safe(): these arrive as JSON numbers (doubles); one above 2^53-1 paise would already have been
  // rounded by JSON.parse, so it is refused rather than stored as a different amount.
  oldBasicMinor: z.number().int().safe().nonnegative(),
  newBasicMinor: z.number().int().safe().positive(),
  oldGrossMinor: z.number().int().safe().nonnegative(),
  newGrossMinor: z.number().int().safe().positive(),
  revisionType:  z.enum(["annual_increment", "promotion", "correction", "fitment"]).default("annual_increment"),
  // GAP-PAYROLL-SALARY-REVISIONS-02: a revision rewrites HRMS basic pay, so it must cite its sanctioning order.
  orderNo:       z.string().trim().min(1).max(64),
  // GAP-PAYROLL-SALARY-REVISIONS-02: the maker's stated reason, written to the
  // audit trail with the revision. Optional on the API (older clients / scripts
  // keep working) but, when sent, it must be a real sentence -- the web form
  // always sends it (ConfirmDialog requires >= 10 characters).
  reason:        z.string().trim().min(10).max(512).optional(),
  // Owner decision 2026-11-26 (GAP-PAYROLL-SALARY-REVISIONS-02): oldBasicMinor must equal the basic HRMS holds today.
  // A deliberate mismatch is accepted only with this stated reason, which is written to the audit record.
  oldBasicOverrideReason: z.string().trim().min(10).max(512).optional(),
}).superRefine((b, ctx) => {
  // GAP-PAYROLL-SALARY-REVISIONS-03: the same sanity rules the web form applies.
  const issue = revisionSanityIssue(b);
  if (issue) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [issue.path], message: issue.message });
});
export type CreateSalaryRevisionBody = z.infer<typeof createSalaryRevisionBody>;

const bps = z.number().int().min(0).max(10000);
export const updateSettingsBody = z.object({
  protectedNetFloorMinor: z.number().int().nonnegative(),
  // FR 53 subsistence allowance (migration 0057). Optional: omitted fields
  // keep their current value (FR 53 defaults on a tenant's first save).
  subsistenceInitialPctBps: bps.optional(),
  subsistenceReviewAfterDays: z.number().int().min(1).max(366).optional(),
  subsistenceRevisedMinPctBps: bps.optional(),
  subsistenceRevisedMaxPctBps: bps.optional(),
  // GAP-PAYROLL-FLEX-BENEFITS-05 (migration 0070): maker-checker on flex-benefit
  // election approval. Optional: omitted keeps the stored value (default ON).
  flexElectionMakerChecker: z.boolean().optional(),
  // GAP-PAYROLL-SALARY-REVISIONS-04: per-tenant maker != checker switch for
  // salary revisions (default ON when never set).
  salaryRevisionSecondApprover: z.boolean().optional(),
  // UAT T-PERIOD D-02b / PR #2459 review (migration 0165): ceiling on a slip
  // total deductions, TDS and recoveries included, as a share of the wages
  // earned (bps). Omitted keeps the stored value (default 5000 = 50%, Code on
  // Wages 2019 s.18(2)).
  maxDeductionShareBps: z.number().int().min(1000).max(10000).optional(),
  // Whether that wage-law ceiling applies to the tenant (default true). For
  // regular government servants (FR/SR, CCS) legal confirmation is awaited;
  // false leaves the protected-net floor and the approval acknowledgements.
  deductionCapApplies: z.boolean().optional(),
  // M9 (migration 0171): force the ledger mode; null clears the override (the mode is then derived from Finance).
  ledgerModeOverride: z.enum(["finance", "export"]).nullable().optional(),
  // The payroll go-live date: TDS is presumed only for months before it (and
  // before the employee first slip) when no opening YTD exists. null clears it.
  payrollGoLiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  // Delta review (ERP-head decision 2026-11-05): "advisory" (default) lists EPF
  // members with no recorded EPS eligibility on the approval review; "block"
  // refuses run approval until it is recorded. Optional: omitted keeps it.
  epsUnrecordedPolicy: z.enum(["advisory", "block"]).optional(),
}).refine(
  (b) => b.subsistenceRevisedMinPctBps == null || b.subsistenceRevisedMaxPctBps == null
    || b.subsistenceRevisedMinPctBps <= b.subsistenceRevisedMaxPctBps,
  { message: "subsistenceRevisedMinPctBps must not exceed subsistenceRevisedMaxPctBps", path: ["subsistenceRevisedMinPctBps"] },
);
export type UpdateSettingsBody = z.infer<typeof updateSettingsBody>;

/**
 * GAP-PAYROLL-PAY-GROUPS-04: a pay group's timezone drives pay-day cut-offs,
 * so only a real IANA zone name is accepted ("Mars/Base" used to be stored).
 */
export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz.trim()) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
