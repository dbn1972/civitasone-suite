export type DpcStatus = "screened" | "panel_prepared" | "held" | "order_proposed" | "approved" | "rejected" | string;
export type Recommendation = "pending" | "fit" | "unfit" | "deferred";

export type DpcCase = {
  id: string;
  vacancyYear: string;
  departmentId: string | null;
  feederDesignationId: string;
  targetDesignationId: string;
  asOf: string;
  vacancies: number;
  minQualifyingYears: number;
  aparBenchmarkGrade: number;
  aparYears: number;
  seniorityListId: string | null;
  status: DpcStatus;
  meetingDate: string | null;
  venue: string | null;
  chairperson: string | null;
  members: string[];
  minutes: string | null;
  remarks: string | null;
  createdAt: string | null;
  createdBy: string | null;
};

export type DpcCandidate = {
  id: string;
  employeeId: string;
  seniorityRank: number;
  dateInGrade: string;
  qualifyingYears: number;
  aparCount: number;
  aparMinGrade: number | null;
  aparAvgGrade: number | null;
  eligible: boolean;
  ineligibleReasons: string[];
  recommendation: Recommendation;
  recommendationRemarks: string | null;
  panelPosition: number | null;
  empanelled: boolean;
};

export type DpcOrder = {
  id: string;
  employeeId: string;
  fromDesigId: string;
  toDesigId: string;
  panelPosition: number;
  orderRef: string;
  effectiveDate: string;
  newBasicMinor: string | null;
  status: "proposed" | "approved" | "rejected" | string;
  proposedBy: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
};

export type DpcCaseDetail = { case: DpcCase; candidates: DpcCandidate[]; orders: DpcOrder[] };

export type NamedOption = { id: string; name: string; code: string | null };

export type SeniorityListSummary = {
  id: string;
  designationId: string;
  departmentId: string | null;
  asOf: string;
  versionNo: number;
  status: string;
  entryCount: number;
  tieBreakRule: string | null;
};

export type SeniorityEntry = {
  rank: number;
  employeeId: string;
  employeeNo: string | null;
  fullName: string;
  dateInGrade: string | null;
  dateOfBirth: string | null;
  rosterPoint: string | null;
  tieBreakTrace: string;
};

export type SeniorityListDetail = {
  id: string;
  versionNo: number;
  status: string;
  asOf: string;
  tieBreakRule: string | null;
  entries: SeniorityEntry[];
};
