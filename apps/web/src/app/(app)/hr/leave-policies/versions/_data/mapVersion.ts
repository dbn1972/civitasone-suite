import { bool, isoDay, num, numOrNull, rec, str, strOrNull } from "../../../pension/_data/coerce";
import type { AccrualFrequency, EncashmentRule, PolicyStatus, PolicyVersion } from "./types";

const FREQ: AccrualFrequency[] = ["none", "monthly", "half_yearly", "yearly"];
const ENC: EncashmentRule[] = ["none", "on_retirement", "in_service", "any"];

export function mapVersion(raw: unknown): PolicyVersion | null {
  const o = rec(raw);
  if (!o) return null;
  const code = str(o.leaveTypeCode).toUpperCase();
  const day = isoDay(o.effectiveFrom);
  if (!code || !day) return null;
  const status = str(o.status) as PolicyStatus;
  const freq = str(o.accrualFrequency) as AccrualFrequency;
  const enc = str(o.encashmentRule) as EncashmentRule;
  return {
    id: strOrNull(o.id),
    leaveTypeCode: code,
    effectiveFrom: day,
    status: status === "pending" || status === "rejected" ? status : "approved",
    source: o.source === "configured" ? "configured" : "system_default",
    accrualFrequency: FREQ.includes(freq) ? freq : "none",
    accrualPerPeriod: num(o.accrualPerPeriod),
    accrualPerCompletedMonth: num(o.accrualPerCompletedMonth),
    maxDaysPerYear: num(o.maxDaysPerYear),
    maxAccumulation: num(o.maxAccumulation),
    carryForward: bool(o.carryForward),
    carryForwardCap: numOrNull(o.carryForwardCap),
    encashmentRule: ENC.includes(enc) ? enc : "none",
    encashmentMaxDays: num(o.encashmentMaxDays),
    minServiceMonths: num(o.minServiceMonths),
    countMethod: o.countMethod === "working_days" ? "working_days" : "calendar",
    maxContinuousDays: num(o.maxContinuousDays),
    sandwichRule: bool(o.sandwichRule),
    prefixSuffixRule: bool(o.prefixSuffixRule),
    halfPayConversionRatio: numOrNull(o.halfPayConversionRatio),
    requestedBy: strOrNull(o.requestedBy),
    decidedBy: strOrNull(o.decidedBy),
    decidedAt: strOrNull(o.decidedAt),
    decisionNote: strOrNull(o.decisionNote),
    reason: strOrNull(o.reason),
  };
}
