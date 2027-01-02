import type { AccrualFrequency, EncashmentRule, PolicyVersion } from "./_data/types";

export const FREQ_LABEL: Record<AccrualFrequency, string> = {
  none: "No accrual",
  monthly: "Monthly",
  half_yearly: "Half-yearly",
  yearly: "Yearly",
};

export const ENCASH_LABEL: Record<EncashmentRule, string> = {
  none: "Not allowed",
  on_retirement: "On retirement only",
  in_service: "During service",
  any: "Any time",
};

export function accrualSummary(v: PolicyVersion): string {
  if (v.accrualFrequency === "none") return FREQ_LABEL.none;
  return `${v.accrualPerPeriod} day(s) ${FREQ_LABEL[v.accrualFrequency].toLowerCase()}`;
}

export const yesNo = (b: boolean): string => (b ? "Yes" : "No");

export const sourceLabel = (v: PolicyVersion): string => (v.source === "system_default" ? "Built-in default" : "Configured");
