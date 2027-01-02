/** SmartTransfer read models (camelCase rows as returned by smarttransfer-service; see movement/schema.ts). */

type Base = {
  id: string;
  status: string;
  createdAt?: string | null;
  createdBy?: string | null;
  version?: number;
};

export type Cycle = Base & {
  name: string;
  movementTypeId: string | null;
  calendar: { opensAt?: string; freezesAt?: string; closesAt?: string } | null;
};

export type RequestDetails = {
  profile?: {
    cadre?: string;
    district?: string;
    currentPostSince?: string;
    disciplinaryHold?: boolean;
    designation?: string;
    sourceOfficeId?: string;
  };
  target?: { cadre?: string; district?: string; org?: string; postId?: string };
  terms?: { periodMonths?: number; lienRetained?: boolean; foreignServiceTermsRef?: string; cadreChangeConsent?: boolean };
  history?: Array<{ status: string; at: string; by: string }>;
};

export type TransferRequest = Base & {
  cycleId: string;
  employeeId: string;
  movementKind: string;
  initiation: string;
  reasonCode: string | null;
  requiredAuthority: string | null;
  details: RequestDetails | null;
  eligibility: { eligible: boolean; reasons: string[]; asOf: string; rulesVersion: string } | null;
};

export type PreferenceItem = { postId: string; rank: number };

export type Preference = Base & {
  cycleId: string;
  employeeId: string;
  counselling: { sessionOn: string; counsellorId?: string; outcome: string; notes?: string } | null;
  items?: PreferenceItem[];
};

export type Draw = Base & {
  cycleId: string;
  postId: string;
  vacancies: number;
  seed: number;
  winners: string[];
  candidates: string[];
  resultHash: string;
};

export type Scenario = Base & {
  cycleId: string;
  name: string;
  params: { capacity: Record<string, number> } | null;
};

export type Run = Base & {
  cycleId: string;
  scenarioId: string | null;
  seed: number | null;
  result: { outputHash: string; score: number; assigned: number; unassigned: number; solver: string } | null;
  errorCode: string | null;
};

export type Assignment = Base & {
  runId: string;
  employeeId: string;
  postId: string;
  requestId: string | null;
  rank: number | null;
  source: string;
  overridden: boolean;
  overrideReason: string | null;
};

export type TransferOrder = Base & {
  assignmentId: string;
  employeeId: string;
  orderNumber: string | null;
  requestId: string | null;
  postId: string | null;
  movementKind: string | null;
  requiredAuthority: string | null;
  effectiveDate: string | null;
  makerId: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  issuedAt: string | null;
  reasonCode: string | null;
};

export type Relieving = Base & {
  orderId: string;
  employeeId: string;
  sourceOfficeId: string | null;
  relievedOn: string | null;
  data: Record<string, unknown> | null;
};

export type Joining = Base & {
  orderId: string;
  employeeId: string;
  destOfficeId: string | null;
  joinedOn: string | null;
  data: Record<string, unknown> | null;
};

export type Appeal = Base & {
  orderId: string;
  employeeId: string;
  groundCode: string | null;
  statement: string | null;
  outcome: string | null;
  reasonCode: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  modifiedPostId: string | null;
  resultingOrderId: string | null;
};

/** The 202 body of every write: the command to poll. */
export type Accepted = { commandId: string; statusUrl?: string };

/** GET /commands/:id once terminal. 404 COMMAND_PENDING while in flight. */
export type CommandStatus = {
  status: "succeeded" | "rejected" | "failed" | string;
  code?: string | null;
  params?: Record<string, unknown> | null;
};

export const MOVEMENT_KINDS = ["inter_district", "inter_cadre", "deputation"] as const;
export const APPEAL_OUTCOMES = ["upheld", "modified", "rejected"] as const;
