export type PensionStatus = "computed" | "pending_sanction" | "sanctioned" | "returned";
export type RetirementType = "superannuation" | "voluntary" | "premature";
export type Relationship = "spouse" | "child" | "parent" | "dependent_other";

/** Money fields are integer paise carried as decimal strings (bigint-safe). */
export type PensionCase = {
  id: string;
  employeeId: string;
  retirementType: RetirementType;
  pensionScheme: string;
  retirementDate: string;
  dateOfJoining: string;
  lastBasicMinor: string;
  daRatePct: number;
  nonQualifyingDays: number;
  elBalanceDays: number;
  elEncashmentCapDays: number | null;
  avgEmolumentsMinor: string;
  qualifyingHalfYears: number;
  weightageHalfYears: number;
  qualifyingYears: number;
  eligible: boolean;
  ineligibleReason: string | null;
  monthlyPensionMinor: string;
  commutePct: number;
  commutedMonthlyMinor: string;
  commutedValueMinor: string;
  residualPensionMinor: string;
  commutationRestoreOn: string | null;
  dcrgMinor: string;
  elEncashmentMinor: string;
  familyPensionNormalMinor: string;
  familyPensionEnhancedMinor: string;
  breakdown: Record<string, unknown>;
  status: PensionStatus;
  proposedBy: string | null;
  createdBy: string | null;
  sanctionedAt: string | null;
  decisionNote: string | null;
  ppoNumber: string | null;
};

export type PensionRevision = {
  id: string;
  caseId: string;
  eventCode: string;
  effectiveFrom: string;
  fitmentFactorBps: number;
  reason: string;
  previousMonthlyMinor: string;
  revisedMonthlyMinor: string;
  previousResidualMinor: string;
  revisedResidualMinor: string;
  status: "pending" | "approved" | "rejected" | string;
  proposedBy: string | null;
  decisionNote: string | null;
};

export type PensionPayable = { asOf: string; phase: "reduced" | "restored" | string; monthlyMinor: string; restoreOn: string | null };

export type PensionPpo = { ppoNumber: string; issuedOn: string; revisionNo: number };

export type PensionCaseDetail = { case: PensionCase; payable: PensionPayable | null; ppo: PensionPpo | null; revisions: PensionRevision[] };

export type FamilyAward = {
  id: string;
  employeeId: string;
  caseId: string | null;
  beneficiaryName: string;
  relationship: Relationship | string;
  deathDate: string;
  lastBasicMinor: string;
  enhancedMonthlyMinor: string;
  normalMonthlyMinor: string;
  enhancedUntil: string;
  status: "pending" | "approved" | "rejected" | string;
  proposedBy: string | null;
  decisionNote: string | null;
  currentPhase: "enhanced" | "normal" | string | null;
  currentMonthlyMinor: string | null;
};
