/**
 * adjournment domain (§20) — PURE: no I/O, no wall clock (callers inject `asOf`), no DB.
 *
 * What lives here:
 *   - the lifecycle (requested → approved | rejected; both terminal) + maker-checker,
 *   - the §47 config-driven requester vocabulary and per-case policy (limits/thresholds),
 *   - delay attribution,
 *   - the SLA & limitation IMPACT model (a read-only projection — it never mutates a clock),
 *   - the alert-flag evaluation (producer-side facts only; no notification logic).
 */
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import { diffDays, isValidIsoDate } from "../limitation-sla/domain.js";

export { isValidIsoDate };

// ─── Vocabulary (§47) ───────────────────────────────────────────────────────────

/** Config namespaces read by this module (registered in config-registry KNOWN_NAMESPACES). */
export const ADJOURNMENT_REQUESTER_NAMESPACE = "adjournment_requester";
export const ADJOURNMENT_POLICY_NAMESPACE = "adjournment_policy";

/** Built-in requester kinds; a tenant's configured set REPLACES these (effectiveAllowed). */
export const DEFAULT_REQUESTER_KINDS = ["litigant", "advocate", "administrative", "court"] as const;

export const DELAY_ATTRIBUTIONS = ["court", "party", "advocate", "administrative"] as const;
export type DelayAttribution = typeof DELAY_ATTRIBUTIONS[number];

/** Default attribution of a delay from who asked for it (overridable by the decider). */
export function defaultAttribution(requestedByKind: string): DelayAttribution {
  switch (requestedByKind) {
    case "advocate": return "advocate";
    case "administrative": return "administrative";
    case "court": return "court";
    default: return "party"; // litigant + any bespoke tenant-configured kind
  }
}

export function assertRequesterKindAllowed(kind: string, allowed: ReadonlySet<string>): void {
  if (!allowed.has(kind)) {
    throw new Error(`ADJOURNMENT_INVALID: '${kind}' is not an allowed adjournment requester for this tenant`);
  }
}

// ─── Lifecycle ──────────────────────────────────────────────────────────────────

export const ADJOURNMENT_STATUSES = ["requested", "approved", "rejected"] as const;
export type AdjournmentStatus = typeof ADJOURNMENT_STATUSES[number];

const TRANSITIONS: Record<AdjournmentStatus, readonly AdjournmentStatus[]> = {
  requested: ["approved", "rejected"],
  approved: [],
  rejected: [],
};

export function assertAdjournmentTransition(from: string, to: string): void {
  const allowed = TRANSITIONS[from as AdjournmentStatus];
  if (!allowed || !allowed.includes(to as AdjournmentStatus)) {
    throw new Error(`ADJOURNMENT_INVALID_TRANSITION: cannot move an adjournment from '${from}' to '${to}'`);
  }
}

/**
 * Maker-checker (§20 approval): the decider must be neither the officer who recorded the request
 * NOR the last officer to amend it (`updatedBy`) — an amender has contributed to the content.
 */
export function assertAdjournmentChecker(requestedBy: string, updatedBy: string | null, decidedBy: string): void {
  if (requestedBy === decidedBy || updatedBy === decidedBy) {
    throw new Error("MAKER_CHECKER_VIOLATION: the officer who recorded or amended the adjournment request cannot decide it");
  }
}

/** A hearing that can still be adjourned (or whose adjournment is being regularised). */
export const ADJOURNABLE_HEARING_STATUSES = ["scheduled", "adjourned"] as const;
export function assertHearingAdjournable(hearingStatus: string): void {
  if (!(ADJOURNABLE_HEARING_STATUSES as readonly string[]).includes(hearingStatus)) {
    throw new Error(`HEARING_INVALID_TRANSITION: a hearing in status '${hearingStatus}' cannot be adjourned`);
  }
}

/** The next hearing date must be a real date on/after the request date. */
export function assertNextDateValid(nextDate: string, requestDate: string): void {
  if (!isValidIsoDate(nextDate)) throw new Error(`ADJOURNMENT_INVALID: nextHearingDate '${nextDate}' is not a valid date`);
  if (diffDays(requestDate, nextDate) < 0) {
    throw new Error(`ADJOURNMENT_INVALID: nextHearingDate ${nextDate} is before the request date ${requestDate}`);
  }
}

/** Costs are imposed only on an approval, and only as a non-negative paise amount. */
export function assertCostAllowed(decision: "approved" | "rejected", costMinor: bigint): void {
  if (costMinor < 0n) throw new Error("ADJOURNMENT_INVALID: cost imposed cannot be negative");
  if (decision === "rejected" && costMinor !== 0n) {
    throw new Error("ADJOURNMENT_INVALID: cost can only be imposed when an adjournment is approved");
  }
}

// ─── Policy (§47 per-case limits) ───────────────────────────────────────────────

export type AdjournmentPolicy = {
  /** Max APPROVED adjournments per case before the next request trips the limit alert. */
  maxPerCase: number;
  /** One requester seeking this many (non-rejected, incl. the current) adjournments is "repeated". */
  repeatPartyThreshold: number;
  /** Case age (days from filing) above which ageing is critical. */
  ageingCriticalDays: number;
  /** An order reserved for more than this many days is flagged (earlier than the statutory limit). */
  reservedThresholdDays: number;
};

/** Documented fallbacks (CPC O.XVII r.1: at most three adjournments per party per stage). */
export const DEFAULT_ADJOURNMENT_POLICY: AdjournmentPolicy = {
  maxPerCase: 3,
  repeatPartyThreshold: 2,
  ageingCriticalDays: 730,
  reservedThresholdDays: 45,
};

function posInt(v: unknown): number | null {
  return Number.isInteger(v) && (v as number) > 0 ? (v as number) : null;
}

/**
 * Resolve the policy PER FIELD from config values in priority order (case-type key, then
 * `default`): the first well-formed value for a field wins, else the documented default.
 */
export function resolveAdjournmentPolicy(configValues: readonly unknown[]): AdjournmentPolicy {
  const out: AdjournmentPolicy = { ...DEFAULT_ADJOURNMENT_POLICY };
  (Object.keys(out) as (keyof AdjournmentPolicy)[]).forEach((field) => {
    for (const raw of configValues) {
      if (raw && typeof raw === "object") {
        const n = posInt((raw as Record<string, unknown>)[field]);
        if (n !== null) { out[field] = n; break; }
      }
    }
  });
  return out;
}

export function adjournmentPolicyConfigKeys(caseType: string | null | undefined): string[] {
  const keys: string[] = [];
  if (caseType && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(caseType)) keys.push(caseType);
  keys.push("default");
  return keys;
}

// ─── SLA & limitation impact (read-only projection) ─────────────────────────────

export type ImpactInput = {
  /** Date of the hearing being adjourned (null when unscheduled). */
  hearingDate: string | null;
  nextHearingDate: string;
  /** Disposal SLA snapshot: target date + tracker status (running|paused|met|breached) — or null when none. */
  sla: { targetDate: string; status: string } | null;
  /** Nearest still-live limitation clock due date (running|condoned) — or null when none. */
  limitationDueDate: string | null;
};

export type AdjournmentImpact = {
  /** Calendar days the case is pushed out (hearing date → next date; 0 when unknown). */
  delayDays: number;
  slaTargetDate: string | null;
  /** Days from the next hearing to the SLA target (negative = the next date is already past it). */
  slaDaysToTargetAfter: number | null;
  slaBreachProjected: boolean;
  limitationDueDate: string | null;
  limitationDaysToDueAfter: number | null;
  /** The next hearing falls AFTER the nearest live limitation due date. */
  limitationAtRisk: boolean;
};

/**
 * Compute the SLA & limitation impact of moving a hearing to `nextHearingDate`. This is a
 * PROJECTION recorded on the adjournment and emitted as an event; the limitation clock and
 * the SLA tracker are deliberately NOT mutated here (deferred: pause/extend wiring).
 */
export function computeImpact(i: ImpactInput): AdjournmentImpact {
  const delayDays = i.hearingDate ? Math.max(0, diffDays(i.hearingDate, i.nextHearingDate)) : 0;
  const slaLive = i.sla !== null && (i.sla.status === "running" || i.sla.status === "paused");
  const slaDays = slaLive ? diffDays(i.nextHearingDate, i.sla!.targetDate) : null;
  const limDays = i.limitationDueDate ? diffDays(i.nextHearingDate, i.limitationDueDate) : null;
  return {
    delayDays,
    slaTargetDate: slaLive ? i.sla!.targetDate : null,
    slaDaysToTargetAfter: slaDays,
    slaBreachProjected: slaDays !== null && slaDays < 0,
    limitationDueDate: i.limitationDueDate,
    limitationDaysToDueAfter: limDays,
    limitationAtRisk: limDays !== null && limDays < 0,
  };
}

// ─── Alerts (§20) — computed flags, producer-side only ──────────────────────────

export const ALERT_FLAGS = [
  "ADJOURNMENT_LIMIT_EXCEEDED",
  "AGEING_CRITICAL",
  "DISPOSAL_AT_RISK",
  "REPEAT_PARTY_ADJOURNMENTS",
  "ORDER_RESERVED_BEYOND_THRESHOLD",
] as const;
export type AlertFlag = typeof ALERT_FLAGS[number];

export type AlertInput = {
  policy: AdjournmentPolicy;
  /** APPROVED adjournments already on the case (before this one). */
  previousApprovedCount: number;
  /** Non-rejected adjournments by the same requester on the case, INCLUDING the current one. */
  requesterCount: number;
  caseFilingDate: string | null;
  /** `reservedOn` of an open reserved order on the case, if any. */
  reservedOn: string | null;
  /** Present once a next date is proposed/decided; drives DISPOSAL_AT_RISK. */
  impact: AdjournmentImpact | null;
  asOf: string;
};

export function evaluateAlerts(a: AlertInput): AlertFlag[] {
  const flags: AlertFlag[] = [];
  if (a.previousApprovedCount + 1 > a.policy.maxPerCase) flags.push("ADJOURNMENT_LIMIT_EXCEEDED");
  if (a.caseFilingDate && diffDays(a.caseFilingDate, a.asOf) > a.policy.ageingCriticalDays) flags.push("AGEING_CRITICAL");
  if (a.impact && (a.impact.slaBreachProjected || a.impact.limitationAtRisk)) flags.push("DISPOSAL_AT_RISK");
  if (a.requesterCount >= a.policy.repeatPartyThreshold) flags.push("REPEAT_PARTY_ADJOURNMENTS");
  if (a.reservedOn && diffDays(a.reservedOn, a.asOf) > a.policy.reservedThresholdDays) flags.push("ORDER_RESERVED_BEYOND_THRESHOLD");
  return flags;
}

// ─── Deterministic ids ──────────────────────────────────────────────────────────

/** `seq` = number of adjournment rows already on the hearing, so a fresh request after a rejection gets a fresh id. */
export function deriveAdjournmentId(tenantId: string, hearingId: string, seq: number): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:adjournment:${hearingId}:${seq}`);
}
