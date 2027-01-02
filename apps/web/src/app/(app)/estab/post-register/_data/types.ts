/**
 * post-register - shared types + plain-language labels.
 * Mirrors services/estab-service/src/modules/posts (schema.ts, queries.ts). Money is integer paise carried as
 * a digit string (the service serialises bigint that way) - never a float.
 */

export const SERVICE_GROUPS = ["Group A", "Group B", "Group C", "Group D"] as const;
export type ServiceGroup = (typeof SERVICE_GROUPS)[number];

export interface Cadre {
  id: string;
  code: string;
  name: string;
  serviceGroup: string;
  status: string;
}

export interface Post {
  id: string;
  postNumber: string;
  cadreId: string;
  designation: string;
  payLevel: string;
  orgUnit: string;
  office: string;
  sanctionedCount: number;
  postType: string;
  status: string;
  sanctionOrderRef: string;
  sanctionOrderDate: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  annualPayPaise: string;
  annualAllowancesPaise: string;
  costBasis: string | null;
}

export interface PostsPage {
  posts: Post[];
  total: number;
  hasMore: boolean;
}

export const ACTION_TYPES = ["create", "temporary", "abolish", "convert", "upgrade", "downgrade"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const ACTION_LABEL: Record<ActionType, string> = {
  create: "Create a post",
  temporary: "Temporary post",
  abolish: "Abolish a post",
  convert: "Convert a post",
  upgrade: "Upgrade a post",
  downgrade: "Downgrade a post",
};

export interface Proposal {
  id: string;
  actionType: ActionType | string;
  targetPostId: string | null;
  newPostId: string | null;
  payload: Record<string, unknown>;
  sanctionOrderRef: string;
  effectiveDate: string;
  status: string;
  proposedBy: string;
  proposedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionRemarks: string | null;
}

export const PROPOSAL_STATUSES = ["pending", "approved", "rejected"] as const;

export type ReportKind = "strength" | "vacancies" | "budget";
export type GroupBy = "cadre" | "grade" | "office" | "unit";
export const GROUP_BY_LABEL: Record<GroupBy, string> = {
  cadre: "Cadre",
  grade: "Pay level",
  office: "Office",
  unit: "Organisation unit",
};
export const REPORT_LABEL: Record<ReportKind, string> = {
  strength: "Sanctioned strength",
  vacancies: "Vacancies",
  budget: "Salary budget",
};

export interface StrengthReport {
  asOf: string;
  groupBy: GroupBy;
  rows: { key: string; label: string; sanctioned: number; lines: number }[];
  totalSanctioned: number;
}

export interface VacancyReport {
  asOf: string;
  groupBy: GroupBy;
  rows: { key: string; label: string; sanctioned: number; filled: number; vacant: number; excess: number; unreportedLines: number }[];
  totals: { sanctioned: number; filled: number; vacant: number; excess: number; unreportedLines: number };
}

export interface BudgetReport {
  asOf: string;
  groupBy: GroupBy;
  rows: { key: string; label: string; sanctioned: number; payPaise: string; allowancesPaise: string; totalPaise: string }[];
  totalPaise: string;
}

export type ReportData = StrengthReport | VacancyReport | BudgetReport;

export const ROSTER_MODELS = ["200_point", "100_point", "13_point"] as const;
export type RosterModel = (typeof ROSTER_MODELS)[number];
export const ROSTER_MODEL_LABEL: Record<string, string> = {
  "200_point": "200-point roster",
  "100_point": "100-point roster",
  "13_point": "13-point roster",
};
export const ROSTER_SIZE: Record<RosterModel, number> = { "200_point": 200, "100_point": 100, "13_point": 13 };

export interface Roster {
  id: string;
  cadreId: string;
  name: string;
  model: string;
  totalPoints: number;
  status: string;
}

export type PointStatus = "vacant" | "filled" | "backlog" | "carried_forward";
export interface RosterPoint {
  pointNo: number;
  category: string;
  status: PointStatus | string;
  postId: string | null;
  incumbentRef: string | null;
  filledOn: string | null;
  carriedFromYear: number | null;
}

export interface RosterCategoryRow {
  category: string;
  total: number;
  filled: number;
  vacant: number;
  backlog: number;
  carriedForward: number;
}

export interface RosterDetail {
  roster: Roster;
  points: RosterPoint[];
  report: {
    byCategory: RosterCategoryRow[];
    totals: Omit<RosterCategoryRow, "category">;
    nextPoint: number | null;
  };
}

/** Roster point transitions, mirroring domain.ts assertPointTransition (UR can never be backlog/carried forward). */
export function pointActions(p: Pick<RosterPoint, "status" | "category">): { fill: boolean; backlog: boolean; carryForward: boolean } {
  const reserved = p.category !== "UR";
  return {
    fill: p.status === "vacant" || p.status === "backlog" || p.status === "carried_forward",
    backlog: p.status === "vacant" && reserved,
    carryForward: p.status === "backlog" && reserved,
  };
}

export function humanizeToken(v: string): string {
  const s = v.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
