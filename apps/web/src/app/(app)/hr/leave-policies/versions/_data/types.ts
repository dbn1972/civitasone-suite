export type PolicyStatus = "pending" | "approved" | "rejected";
export type AccrualFrequency = "none" | "monthly" | "half_yearly" | "yearly";
export type EncashmentRule = "none" | "on_retirement" | "in_service" | "any";

/** One effective-dated version of a leave type's policy (a `type`, not an interface, so it fits DataTable rows). */
export type PolicyVersion = {
  id: string | null;
  leaveTypeCode: string;
  effectiveFrom: string;
  status: PolicyStatus;
  source: "system_default" | "configured";
  accrualFrequency: AccrualFrequency;
  accrualPerPeriod: number;
  accrualPerCompletedMonth: number;
  maxDaysPerYear: number;
  maxAccumulation: number;
  carryForward: boolean;
  carryForwardCap: number | null;
  encashmentRule: EncashmentRule;
  encashmentMaxDays: number;
  minServiceMonths: number;
  countMethod: "calendar" | "working_days";
  maxContinuousDays: number;
  sandwichRule: boolean;
  prefixSuffixRule: boolean;
  halfPayConversionRatio: number | null;
  requestedBy: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  reason: string | null;
};

export type ResolvedPolicy = { leaveTypeCode: string; asOf: string; version: PolicyVersion | null };

export type ProposeVersionPayload = {
  leaveTypeCode: string;
  effectiveFrom: string;
  accrualFrequency: AccrualFrequency;
  accrualPerPeriod: number;
  accrualPerCompletedMonth: number;
  maxDaysPerYear: number;
  maxAccumulation: number;
  carryForward: boolean;
  carryForwardCap: number | null;
  encashmentRule: EncashmentRule;
  encashmentMaxDays: number;
  minServiceMonths: number;
  countMethod: "calendar" | "working_days";
  maxContinuousDays: number;
  sandwichRule: boolean;
  prefixSuffixRule: boolean;
  halfPayConversionRatio: number | null;
  reason: string;
};
