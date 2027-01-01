/**
 * limitation-sla pure domain (§9.4, §11, §13, §20, §24, §25.1, §47).
 *
 * No I/O and NO wall clock: every function that depends on "today" takes an explicit
 * `asOf` / `onDate` / `now` argument (a 2027 calendar-rollover bug was caused by
 * `new Date().getFullYear()` arithmetic — never repeat it). All date math is UTC
 * DATE-ONLY (YYYY-MM-DD) so it is timezone/DST-free and leap-year-correct.
 *
 * Durations are NEVER hardcoded into logic (§47 acceptance #19): they come from the
 * config-registry namespaces `limitation_period`, `sla_timer` and `reserved_order_limit`.
 * The DEFAULT_* constants below are only the documented FALLBACK used when a tenant
 * has configured nothing.
 */
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import { rollToWorkingDay, type WorkingCalendar } from "../working-calendar/domain.js";

// ─── Date-only helpers ──────────────────────────────────────────────────────────

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** A REAL calendar date in strict YYYY-MM-DD form (rejects 2026-02-30, 2026-13-01, ...). */
export function isValidIsoDate(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = ISO_RE.exec(v);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 9999) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function assertIso(v: string, label: string): void {
  if (!isValidIsoDate(v)) throw new Error(`INVALID_DATE: ${label} '${v}' is not a valid YYYY-MM-DD date`);
}

function toUtcMs(iso: string): number {
  const m = ISO_RE.exec(iso)!;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** `iso` + `days` calendar days (negative allowed), UTC, as YYYY-MM-DD. */
export function addDaysIso(iso: string, days: number): string {
  assertIso(iso, "date");
  if (!Number.isInteger(days)) throw new Error(`INVALID_DAYS: '${days}' is not an integer`);
  return new Date(toUtcMs(iso) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Whole calendar days from `fromIso` to `toIso` (positive when `toIso` is later). */
export function diffDays(fromIso: string, toIso: string): number {
  assertIso(fromIso, "from");
  assertIso(toIso, "to");
  return Math.round((toUtcMs(toIso) - toUtcMs(fromIso)) / MS_PER_DAY);
}

/** The IST calendar date of an instant (courts run on IST). `now` is injected, never read. */
export function istDateOf(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

// ─── Config-driven rules ────────────────────────────────────────────────────────

/** Config namespaces read by this engine (registered in config-registry KNOWN_NAMESPACES). */
export const LIMITATION_NAMESPACE = "limitation_period";
export const RESERVED_LIMIT_NAMESPACE = "reserved_order_limit";
export const SLA_NAMESPACE = "sla_timer";

export const LIMITATION_TRIGGER_KINDS = [
  "filing_cause_of_action", // plaint/petition: from the cause-of-action date
  "appeal_order_date",      // appeal: from the date of the order appealed against
  "revision_order_date",    // revision: from the date of the order revised
  "review_order_date",      // review: from the date of the order reviewed
] as const;
export type LimitationTriggerKind = typeof LIMITATION_TRIGGER_KINDS[number];

/** appeal_type (appeal/validators) → the limitation trigger kind that governs it. */
export const APPEAL_TYPE_TRIGGER: Record<string, LimitationTriggerKind> = {
  appeal: "appeal_order_date",
  revision: "revision_order_date",
  review: "review_order_date",
};

export type LimitationRule = {
  /** Statutory period in calendar days, counted from the trigger date. */
  periodDays: number;
  /** May a delay beyond the period be condoned (§25.1)? */
  condonable: boolean;
  /** Cap on days that may be condoned beyond the period (null = no cap). */
  maxCondonationDays: number | null;
};

/**
 * DOCUMENTED DEFAULTS (fallback only — a tenant's `limitation_period` config, when
 * present for the case_type/trigger, always wins; `{ enabled: false }` switches a
 * limitation off). Limitation Act-style statutory periods; filing has NO default
 * (periods vary per cause of action → unconfigured = no limitation enforced).
 */
export const DEFAULT_LIMITATION_RULES: Readonly<Record<LimitationTriggerKind, LimitationRule | null>> = {
  filing_cause_of_action: null,
  appeal_order_date:   { periodDays: 30, condonable: true, maxCondonationDays: null },
  revision_order_date: { periodDays: 90, condonable: true, maxCondonationDays: null },
  review_order_date:   { periodDays: 30, condonable: true, maxCondonationDays: null },
};

/** Config keys probed in priority order: the case-type-specific key, then `default.<kind>`. */
export function limitationConfigKeys(caseType: string | null | undefined, kind: LimitationTriggerKind): string[] {
  const keys: string[] = [];
  if (caseType && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(caseType)) keys.push(`${caseType}.${kind}`);
  keys.push(`default.${kind}`);
  return keys;
}

function posInt(v: unknown): number | null {
  return Number.isInteger(v) && (v as number) > 0 ? (v as number) : null;
}

/** Parse ONE limitation_period config value. `undefined` = malformed/absent; `null` = explicitly disabled. */
export function parseLimitationRule(value: unknown): LimitationRule | null | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  if (v.enabled === false) return null;
  const periodDays = posInt(v.periodDays);
  if (periodDays === null) return undefined;
  const cap = v.maxCondonationDays;
  return {
    periodDays,
    condonable: v.condonable === undefined ? true : v.condonable === true,
    maxCondonationDays: Number.isInteger(cap) && (cap as number) >= 0 ? (cap as number) : null,
  };
}

/** First well-formed configured value wins (explicit disable stops the chain); else the default. */
export function resolveLimitationRule(configValues: readonly unknown[], kind: LimitationTriggerKind): LimitationRule | null {
  for (const raw of configValues) {
    const parsed = parseLimitationRule(raw);
    if (parsed !== undefined) return parsed;
  }
  return DEFAULT_LIMITATION_RULES[kind];
}

/** Documented fallback when no reserved_order_limit config exists: 90 days (3 months). */
export const DEFAULT_RESERVED_MAX_DAYS = 90;

/** Resolve the statutory reserved-order limit (days) from config values in priority order. */
export function resolveReservedMaxDays(configValues: readonly unknown[], fallback: number = DEFAULT_RESERVED_MAX_DAYS): number {
  for (const raw of configValues) {
    if (raw && typeof raw === "object") {
      const d = posInt((raw as Record<string, unknown>).maxDays);
      if (d !== null) return d;
    }
  }
  return fallback;
}

export function reservedLimitConfigKeys(caseType: string | null | undefined): string[] {
  const keys: string[] = [];
  if (caseType && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(caseType)) keys.push(caseType);
  keys.push("default");
  return keys;
}

/** Statuses that pause the disposal SLA when the tenant has no `pauseOnStatuses` config. */
export const DEFAULT_SLA_PAUSE_STATUSES: readonly string[] = ["appealed"];

/** Extract `pauseOnStatuses` from an sla_timer config value (disposalDays is resolved by case-registry). */
export function resolveSlaPauseStatuses(configValue: unknown): readonly string[] {
  if (configValue && typeof configValue === "object") {
    const p = (configValue as Record<string, unknown>).pauseOnStatuses;
    if (Array.isArray(p) && p.every((s) => typeof s === "string")) return p as string[];
  }
  return DEFAULT_SLA_PAUSE_STATUSES;
}

// ─── Limitation clock ───────────────────────────────────────────────────────────

export const CLOCK_STATUSES = ["running", "expired", "condoned", "waived"] as const;
export type ClockStatus = typeof CLOCK_STATUSES[number];

export type ClockState = {
  triggerDate: string;
  periodDays: number;
  originalDueDate: string;
  dueDate: string;
  status: ClockStatus;
  /** Trigger + period before any working-day rollover (equals dueDate when no calendar applied). */
  rawDueDate?: string;
};

/** Last day a filing is in time: trigger date + period (the trigger day itself is excluded). */
export function computeDueDate(triggerDate: string, periodDays: number): string {
  if (!Number.isInteger(periodDays) || periodDays < 0) throw new Error(`INVALID_PERIOD: '${periodDays}'`);
  return addDaysIso(triggerDate, periodDays);
}

/**
 * A new clock. With a working `calendar` (Limitation Act s.4 / General Clauses Act s.10) a due
 * date that falls on a weekly-off day, holiday or vacation rolls to the NEXT working day; the
 * rolled date is the statutory due date (and the base a condonation extends). No calendar ⇒
 * raw calendar-day arithmetic exactly as before (opt-in, never regresses unconfigured tenants).
 */
export function newClock(triggerDate: string, periodDays: number, calendar?: WorkingCalendar | null): ClockState {
  const raw = computeDueDate(triggerDate, periodDays);
  const due = rollToWorkingDay(raw, calendar);
  return { triggerDate, periodDays, originalDueDate: due, dueDate: due, status: "running", rawDueDate: raw };
}

/** A waived clock never bars; otherwise a filing made AFTER the (possibly condoned) due date is barred. */
export function isTimeBarred(clock: Pick<ClockState, "dueDate" | "status">, filedOn: string): boolean {
  if (clock.status === "waived") return false;
  return diffDays(clock.dueDate, filedOn) > 0;
}

/** Days of delay past the current due date on `filedOn` (0 when in time). */
export function delayDays(clock: Pick<ClockState, "dueDate">, filedOn: string): number {
  return Math.max(0, diffDays(clock.dueDate, filedOn));
}

/** The status a clock should carry as of `asOf` (condoned/waived are sticky; running lapses to expired). */
export function evaluateClockStatus(clock: Pick<ClockState, "dueDate" | "status">, asOf: string): ClockStatus {
  if (clock.status === "waived") return "waived";
  const lapsed = diffDays(clock.dueDate, asOf) > 0;
  if (clock.status === "condoned") return lapsed ? "expired" : "condoned";
  return lapsed ? "expired" : "running";
}

export function daysRemaining(clock: Pick<ClockState, "dueDate">, asOf: string): number {
  return diffDays(asOf, clock.dueDate);
}

/** True when the clock is still open and its due date falls within `windowDays` of `asOf`. */
export function isExpiring(clock: Pick<ClockState, "dueDate" | "status">, asOf: string, windowDays: number): boolean {
  if (clock.status !== "running" && clock.status !== "condoned") return false;
  const left = daysRemaining(clock, asOf);
  return left >= 0 && left <= windowDays;
}

/** Default lead time (days) before a due date at which LimitationExpiring is raised. */
export const DEFAULT_EXPIRY_WARNING_DAYS = 7;

// ─── Delay condonation (maker-checker) ──────────────────────────────────────────

export const CONDONATION_STATUSES = ["filed", "approved", "rejected"] as const;
export type CondonationStatus = typeof CONDONATION_STATUSES[number];

export function assertCondonationTransition(from: string, to: CondonationStatus): void {
  if (from !== "filed" || (to !== "approved" && to !== "rejected")) {
    throw new Error(`INVALID_CONDONATION_TRANSITION: cannot move condonation from '${from}' to '${to}'`);
  }
}

/** A condonation request must be allowed by the rule and within its cap. */
export function validateCondonationRequest(rule: Pick<LimitationRule, "condonable" | "maxCondonationDays">, daysSought: number): void {
  if (!Number.isInteger(daysSought) || daysSought <= 0) {
    throw new Error("INVALID_CONDONATION: daysSought must be a positive integer");
  }
  if (!rule.condonable) {
    throw new Error("LIMITATION_NOT_CONDONABLE: this limitation period does not permit condonation of delay");
  }
  if (rule.maxCondonationDays !== null && daysSought > rule.maxCondonationDays) {
    throw new Error(`CONDONATION_EXCEEDS_MAX: ${daysSought} days sought, at most ${rule.maxCondonationDays} may be condoned`);
  }
}

/** MAKER-CHECKER: the decider must be a different person from the applicant. */
export function assertCondonationChecker(requestedBy: string | null | undefined, decidedBy: string | null | undefined): void {
  const a = (requestedBy ?? "").trim().toLowerCase();
  const b = (decidedBy ?? "").trim().toLowerCase();
  if (a === "" || b === "") {
    throw new Error("MAKER_CHECKER_VIOLATION: both an applicant and a distinct decider identity are required");
  }
  if (a === b) {
    throw new Error("MAKER_CHECKER_VIOLATION: the decider must be a different person from the condonation applicant");
  }
}

export type CondonationDecision = { approve: true; grantedDays: number; waive: boolean } | { approve: false };

/**
 * Apply an APPROVED condonation to a clock: `waive` lifts the bar entirely (status
 * 'waived'); otherwise the due date moves out by `grantedDays` from the ORIGINAL due date
 * (idempotent — never compounds on a prior extension) and the clock becomes 'condoned'.
 * `grantedDays` is clamped by the caller to [1, daysSought]; the rule cap is re-checked here.
 */
export function applyCondonation(
  clock: Pick<ClockState, "originalDueDate">,
  rule: Pick<LimitationRule, "maxCondonationDays">,
  grant: { grantedDays: number; waive: boolean },
): { status: ClockStatus; dueDate: string; newDueDate: string | null } {
  if (grant.waive) return { status: "waived", dueDate: clock.originalDueDate, newDueDate: null };
  if (!Number.isInteger(grant.grantedDays) || grant.grantedDays <= 0) {
    throw new Error("INVALID_CONDONATION: grantedDays must be a positive integer");
  }
  if (rule.maxCondonationDays !== null && grant.grantedDays > rule.maxCondonationDays) {
    throw new Error(`CONDONATION_EXCEEDS_MAX: ${grant.grantedDays} days granted, at most ${rule.maxCondonationDays} may be condoned`);
  }
  const newDue = addDaysIso(clock.originalDueDate, grant.grantedDays);
  return { status: "condoned", dueDate: newDue, newDueDate: newDue };
}

// ─── SLA tracker (pause / resume / breach) ──────────────────────────────────────

export const SLA_STATUSES = ["running", "paused", "met", "breached"] as const;
export type SlaStatus = typeof SLA_STATUSES[number];

export type SlaState = {
  startedOn: string;
  slaDays: number;
  pausedTotalDays: number;
  pausedSince: string | null;
  status: SlaStatus;
  completedOn?: string | null;
};

export function newSla(startedOn: string, slaDays: number): SlaState {
  if (!Number.isInteger(slaDays) || slaDays <= 0) throw new Error(`INVALID_SLA: slaDays '${slaDays}' must be a positive integer`);
  assertIso(startedOn, "startedOn");
  return { startedOn, slaDays, pausedTotalDays: 0, pausedSince: null, status: "running", completedOn: null };
}

/** Total paused days as of `asOf`, including a still-open pause. */
export function pausedDaysAsOf(s: Pick<SlaState, "pausedTotalDays" | "pausedSince">, asOf: string): number {
  const open = s.pausedSince ? Math.max(0, diffDays(s.pausedSince, asOf)) : 0;
  return s.pausedTotalDays + open;
}

/** Target = start + slaDays + paused days accrued so far (an open pause keeps pushing it out). */
export function slaTargetDate(s: Pick<SlaState, "startedOn" | "slaDays" | "pausedTotalDays" | "pausedSince">, asOf: string): string {
  return addDaysIso(s.startedOn, s.slaDays + pausedDaysAsOf(s, asOf));
}

/** Stored target (closed pauses only) — what is persisted in sla_tracker.target_date / cases.target_disposal_date. */
export function slaStoredTarget(s: Pick<SlaState, "startedOn" | "slaDays" | "pausedTotalDays">): string {
  return addDaysIso(s.startedOn, s.slaDays + s.pausedTotalDays);
}

export function pauseSla(s: SlaState, on: string): SlaState {
  if (s.status !== "running") throw new Error(`INVALID_SLA_TRANSITION: cannot pause an SLA that is '${s.status}'`);
  if (diffDays(s.startedOn, on) < 0) throw new Error("INVALID_SLA_TRANSITION: pause date precedes the SLA start");
  return { ...s, status: "paused", pausedSince: on };
}

export function resumeSla(s: SlaState, on: string): SlaState {
  if (s.status !== "paused" || !s.pausedSince) throw new Error(`INVALID_SLA_TRANSITION: cannot resume an SLA that is '${s.status}'`);
  const accrued = Math.max(0, diffDays(s.pausedSince, on));
  return { ...s, status: "running", pausedSince: null, pausedTotalDays: s.pausedTotalDays + accrued };
}

/**
 * Close the SLA on `on` (disposal). Late completion → 'breached', otherwise 'met'. An SLA the
 * sweep already flagged 'breached' (no completedOn yet) can still be closed — it stays
 * 'breached' but now records when the case was actually disposed.
 */
export function completeSla(s: SlaState, on: string): SlaState {
  if (s.completedOn || s.status === "met") throw new Error(`INVALID_SLA_TRANSITION: SLA already '${s.status}'`);
  const closed = s.status === "paused" ? resumeSla(s, on) : s;
  const late = s.status === "breached" || diffDays(slaStoredTarget(closed), on) > 0;
  return { ...closed, status: late ? "breached" : "met", completedOn: on };
}

export type SlaEvaluation = {
  status: SlaStatus;
  targetDate: string;
  elapsedDays: number;
  remainingDays: number;
  pausedDays: number;
  /** First day past the target when breached (target + 1), else null. */
  breachedOn: string | null;
};

/** Evaluate an SLA as of `asOf`. A paused SLA cannot breach; a closed SLA keeps its recorded outcome. */
export function evaluateSla(s: SlaState, asOf: string): SlaEvaluation {
  const target = slaTargetDate(s, asOf);
  const end = s.completedOn ?? asOf;
  const base = {
    targetDate: target,
    elapsedDays: Math.max(0, diffDays(s.startedOn, end)),
    remainingDays: diffDays(asOf, target),
    pausedDays: pausedDaysAsOf(s, asOf),
  };
  if (s.status === "met" || s.status === "breached") {
    return { ...base, status: s.status, breachedOn: s.status === "breached" ? addDaysIso(slaStoredTarget(s), 1) : null };
  }
  if (s.status === "paused") return { ...base, status: "paused", breachedOn: null };
  const breached = diffDays(target, asOf) > 0;
  return { ...base, status: breached ? "breached" : "running", breachedOn: breached ? addDaysIso(target, 1) : null };
}

export type SlaAction = "pause" | "resume" | "complete" | "none";

/** What a case status change does to the disposal SLA (pause statuses are config-driven). */
export function slaActionForStatusChange(from: string | null, to: string, pauseStatuses: readonly string[]): SlaAction {
  if (to === "disposed") return "complete";
  if (pauseStatuses.includes(to)) return "pause";
  if (from !== null && pauseStatuses.includes(from)) return "resume";
  return "none";
}

// ─── Reserved orders (§24) ──────────────────────────────────────────────────────

export const RESERVED_STATUSES = ["reserved", "pronounced", "overdue", "extended", "cancelled"] as const;
export type ReservedStatus = typeof RESERVED_STATUSES[number];

const RESERVED_TRANSITIONS: Record<ReservedStatus, ReservedStatus[]> = {
  reserved:   ["pronounced", "overdue", "extended", "cancelled"],
  overdue:    ["pronounced", "extended", "cancelled"],
  extended:   ["pronounced", "overdue", "extended", "cancelled"],
  pronounced: [],
  cancelled:  [],
};

export function assertReservedTransition(from: string, to: ReservedStatus): void {
  if (!(RESERVED_TRANSITIONS[from as ReservedStatus] ?? []).includes(to)) {
    throw new Error(`INVALID_RESERVED_TRANSITION: cannot move reserved order from '${from}' to '${to}'`);
  }
}

export function isReservedOpen(status: string): boolean {
  return status === "reserved" || status === "overdue" || status === "extended";
}

export function computeExpectedPronouncement(reservedOn: string, maxDays: number, calendar?: WorkingCalendar | null): string {
  if (!Number.isInteger(maxDays) || maxDays <= 0) throw new Error(`INVALID_RESERVED_LIMIT: '${maxDays}'`);
  return rollToWorkingDay(addDaysIso(reservedOn, maxDays), calendar);
}

/** Effective status of a reserved order as of `asOf` (closed states are sticky). */
export function evaluateReserved(
  r: { status: string; expectedPronouncementDate: string }, asOf: string,
): { status: ReservedStatus; overdueByDays: number; daysRemaining: number } {
  const left = diffDays(asOf, r.expectedPronouncementDate);
  if (r.status === "pronounced" || r.status === "cancelled") {
    return { status: r.status, overdueByDays: 0, daysRemaining: left };
  }
  const overdue = left < 0;
  return {
    status: overdue ? "overdue" : (r.status === "extended" ? "extended" : "reserved"),
    overdueByDays: overdue ? -left : 0,
    daysRemaining: left,
  };
}

/** An extension must push the expected date strictly later than the current one. */
export function assertValidExtension(currentExpected: string, newExpected: string): void {
  assertIso(newExpected, "newExpectedDate");
  if (diffDays(currentExpected, newExpected) <= 0) {
    throw new Error("INVALID_EXTENSION: the new expected pronouncement date must be later than the current one");
  }
}

// ─── Id derivation (idempotency) ────────────────────────────────────────────────

export function deriveClockId(tenantId: string, caseId: string, triggerKind: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:limclock:${caseId}:${triggerKind}`);
}
/** `seq` = number of applications already filed on the clock, so a re-application after a rejection gets a fresh id. */
export function deriveCondonationId(tenantId: string, clockId: string, requestedBy: string, daysSought: number, seq: number): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:condonation:${clockId}:${requestedBy}:${daysSought}:${seq}`);
}
export function deriveSlaId(tenantId: string, caseId: string, slaKind: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:sla:${caseId}:${slaKind}`);
}
export function deriveReservedId(tenantId: string, caseId: string, reservedOn: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:reserved:${caseId}:${reservedOn}`);
}
/** Deterministic id of the defect raised when scrutiny finds a time-barred filing. */
export function deriveLimitationDefectId(tenantId: string, caseId: string, triggerKind: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:defect:${caseId}:limitation:${triggerKind}`);
}
