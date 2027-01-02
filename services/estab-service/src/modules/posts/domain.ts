/**
 * Post-register domain rules — pure functions (no I/O), unit-testable.
 * A "post line" is N identical sanctioned posts sharing cadre/designation/pay level/office and one
 * effective period. effective_to is the LAST day the line is in force (inclusive); null = open-ended.
 */
export class DomainError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export const RESERVATION_CATEGORIES = ["UR", "SC", "ST", "OBC", "EWS"] as const;
export type Category = (typeof RESERVATION_CATEGORIES)[number];
export const ROSTER_MODELS = { "200_point": 200, "100_point": 100, "13_point": 13 } as const;
export type RosterModel = keyof typeof ROSTER_MODELS;
export const ACTION_TYPES = ["create", "abolish", "convert", "upgrade", "downgrade", "temporary"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function prevDay(iso: string): string {
  if (!ISO.test(iso)) throw new DomainError("INVALID_DATE", `not an ISO date: ${iso}`);
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** True when the line is in force on `asOf` (both bounds inclusive). */
export function activeAsOf(p: { effectiveFrom: string; effectiveTo: string | null }, asOf: string): boolean {
  return p.effectiveFrom <= asOf && (p.effectiveTo == null || asOf <= p.effectiveTo);
}

/** "Level 6" / "L-10" / "10" -> 6 / 10 / 10 (7th CPC pay-matrix level). */
export function payLevelNumber(level: string): number {
  // "13A" (7th CPC Level 13A) ranks between 13 and 14.
  const m = /(\d{1,2})\s*([A-Za-z])?\s*$/.exec(level.trim());
  if (!m) throw new DomainError("INVALID_PAY_LEVEL", `cannot read a pay-matrix level from "${level}"`);
  return Number(m[1]) + (m[2] ? 0.5 : 0);
}

/** Upgrade must raise the pay level, downgrade must lower it. */
export function assertLevelDirection(kind: "upgrade" | "downgrade", from: string, to: string): void {
  const a = payLevelNumber(from), b = payLevelNumber(to);
  if (kind === "upgrade" && !(b > a)) throw new DomainError("LEVEL_NOT_HIGHER", `upgrade needs a level above ${from}`);
  if (kind === "downgrade" && !(b < a)) throw new DomainError("LEVEL_NOT_LOWER", `downgrade needs a level below ${from}`);
}

/** Decision guard shared by approve/reject: pending only, and the checker is never the maker. */
export function assertCanDecide(p: { status: string; proposedBy: string }, actorId: string): void {
  if (p.status !== "pending") throw new DomainError("INVALID_STATE", `proposal is ${p.status}, not pending`);
  if (p.proposedBy === actorId) throw new DomainError("MAKER_CHECKER_VIOLATION", "the proposer cannot decide their own proposal");
}

/** Vacancy of one line on a date. Over-filled lines are reported as `excess`, never netted away. */
export function lineVacancy(sanctioned: number, filled: number): { vacant: number; excess: number } {
  return { vacant: Math.max(0, sanctioned - filled), excess: Math.max(0, filled - sanctioned) };
}

/** Annual cost of a whole line, paise. */
export function lineAnnualCostPaise(count: number, payPaise: bigint, allowancesPaise: bigint): bigint {
  return BigInt(count) * (payPaise + allowancesPaise);
}

// ── Reservation roster ─────────────────────────────────────────────────────

/** Default reservation quotas in percent (OWNER DECISION: confirm against the notified order for the cadre). */
export const DEFAULT_QUOTAS_PCT: Record<Exclude<Category, "UR">, number> = { SC: 15, ST: 7.5, OBC: 27, EWS: 10 };

/**
 * Deterministically spread reserved categories across `total` points: each reserved category's k-th point
 * targets the slot at ceil((k - 0.5) * total / n); a taken slot moves to the next free one. The remainder is UR.
 *
 * NOTE: this is a generated allocation, NOT the DoPT-notified point sequence. Tenants must load their
 * notified register via the explicit `points` form of the create-roster command (see owner decisions).
 */
export function generateRosterPoints(total: number, quotasPct: Record<string, number> = DEFAULT_QUOTAS_PCT): { pointNo: number; category: Category }[] {
  const slots: (Category | null)[] = new Array(total).fill(null);
  const order = (Object.keys(quotasPct) as Category[]).sort((a, b) => quotasPct[b]! - quotasPct[a]!);
  for (const cat of order) {
    const n = Math.round((quotasPct[cat]! * total) / 100);
    for (let k = 1; k <= n; k++) {
      let i = Math.min(total - 1, Math.ceil(((k - 0.5) * total) / n) - 1);
      while (slots[i] !== null) i = (i + 1) % total;
      slots[i] = cat;
    }
  }
  return slots.map((c, i) => ({ pointNo: i + 1, category: c ?? "UR" }));
}

export function assertRosterPoints(model: RosterModel, points: { pointNo: number; category: string }[]): void {
  const total = ROSTER_MODELS[model];
  if (points.length !== total) throw new DomainError("ROSTER_SIZE", `a ${model} roster needs exactly ${total} points (got ${points.length})`);
  const seen = new Set<number>();
  for (const p of points) {
    if (!(RESERVATION_CATEGORIES as readonly string[]).includes(p.category)) throw new DomainError("ROSTER_CATEGORY", `unknown category ${p.category}`);
    if (p.pointNo < 1 || p.pointNo > total || seen.has(p.pointNo)) throw new DomainError("ROSTER_POINTS", `point numbers must be unique and within 1..${total}`);
    seen.add(p.pointNo);
  }
}

export type PointStatus = "vacant" | "filled" | "backlog" | "carried_forward";
const POINT_TRANSITIONS: Record<string, PointStatus[]> = {
  fill: ["vacant", "backlog", "carried_forward"],
  backlog: ["vacant"],
  carry_forward: ["backlog"],
};

/** `backlog` is a reserved-vacancy notion: a UR point can never be backlog or carried forward. */
export function assertPointTransition(action: "fill" | "backlog" | "carry_forward", status: string, category: string): PointStatus {
  if (!POINT_TRANSITIONS[action]!.includes(status as PointStatus)) {
    throw new DomainError("INVALID_POINT_STATE", `cannot ${action} a point that is ${status}`);
  }
  if (action !== "fill" && category === "UR") throw new DomainError("UR_NOT_BACKLOG", "only reserved points (SC/ST/OBC/EWS) can be backlog");
  return action === "fill" ? "filled" : action === "backlog" ? "backlog" : "carried_forward";
}

export interface RosterCategoryRow { category: string; total: number; filled: number; vacant: number; backlog: number; carriedForward: number }

export function rosterReport(points: { pointNo: number; category: string; status: string }[]): {
  byCategory: RosterCategoryRow[]; totals: Omit<RosterCategoryRow, "category">; nextPoint: number | null;
} {
  const rows = new Map<string, RosterCategoryRow>();
  for (const c of RESERVATION_CATEGORIES) rows.set(c, { category: c, total: 0, filled: 0, vacant: 0, backlog: 0, carriedForward: 0 });
  for (const p of points) {
    const r = rows.get(p.category)!;
    r.total++;
    if (p.status === "filled") r.filled++;
    else if (p.status === "backlog") r.backlog++;
    else if (p.status === "carried_forward") r.carriedForward++;
    else r.vacant++;
  }
  const byCategory = [...rows.values()].filter((r) => r.total > 0);
  const sum = (k: keyof Omit<RosterCategoryRow, "category">) => byCategory.reduce((a, r) => a + r[k], 0);
  const next = points.filter((p) => p.status !== "filled").sort((a, b) => a.pointNo - b.pointNo)[0];
  return {
    byCategory,
    totals: { total: sum("total"), filled: sum("filled"), vacant: sum("vacant"), backlog: sum("backlog"), carriedForward: sum("carriedForward") },
    nextPoint: next ? next.pointNo : null,
  };
}
