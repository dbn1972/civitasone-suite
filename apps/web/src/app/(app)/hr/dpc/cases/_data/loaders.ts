/** Server-side reads for DPC cases + seniority lists. Never throws: failure => source "error". */
import { fetchJson, type LoaderResult } from "@/app/_data/apiClient";
import { arr, bool, num, numOrNull, pickData, rec, str, strOrNull, isoDay, minor } from "../../../pension/_data/coerce";
import type {
  DpcCandidate, DpcCase, DpcCaseDetail, DpcOrder, NamedOption, Recommendation, SeniorityEntry, SeniorityListDetail, SeniorityListSummary,
} from "./types";

const REC: Recommendation[] = ["pending", "fit", "unfit", "deferred"];

export function mapCase(raw: unknown): DpcCase | null {
  const o = rec(raw);
  if (!o || typeof o.id !== "string") return null;
  const members = Array.isArray(o.members) ? o.members.filter((m): m is string => typeof m === "string") : [];
  return {
    id: o.id,
    vacancyYear: str(o.vacancyYear),
    departmentId: strOrNull(o.departmentId),
    feederDesignationId: str(o.feederDesignationId),
    targetDesignationId: str(o.targetDesignationId),
    asOf: isoDay(o.asOf) ?? "",
    vacancies: num(o.vacancies),
    minQualifyingYears: num(o.minQualifyingYears),
    aparBenchmarkGrade: num(o.aparBenchmarkGrade),
    aparYears: num(o.aparYears),
    seniorityListId: strOrNull(o.seniorityListId),
    status: str(o.status, "screened"),
    meetingDate: isoDay(o.meetingDate),
    venue: strOrNull(o.venue),
    chairperson: strOrNull(o.chairperson),
    members,
    minutes: strOrNull(o.minutes),
    remarks: strOrNull(o.remarks),
    createdAt: strOrNull(o.createdAt),
    createdBy: strOrNull(o.createdBy),
  };
}

function mapCandidate(o: Record<string, unknown>): DpcCandidate | null {
  if (typeof o.employeeId !== "string") return null;
  const rc = str(o.recommendation) as Recommendation;
  return {
    id: str(o.id, o.employeeId),
    employeeId: o.employeeId,
    seniorityRank: num(o.seniorityRank),
    dateInGrade: isoDay(o.dateInGrade) ?? "",
    qualifyingYears: num(o.qualifyingYears),
    aparCount: num(o.aparCount),
    aparMinGrade: numOrNull(o.aparMinGrade),
    aparAvgGrade: numOrNull(o.aparAvgGrade),
    eligible: bool(o.eligible),
    ineligibleReasons: Array.isArray(o.ineligibleReasons) ? o.ineligibleReasons.map((r) => str(r)).filter(Boolean) : [],
    recommendation: REC.includes(rc) ? rc : "pending",
    recommendationRemarks: strOrNull(o.recommendationRemarks),
    panelPosition: numOrNull(o.panelPosition),
    empanelled: bool(o.empanelled),
  };
}

function mapOrder(o: Record<string, unknown>): DpcOrder | null {
  if (typeof o.id !== "string") return null;
  return {
    id: o.id,
    employeeId: str(o.employeeId),
    fromDesigId: str(o.fromDesigId),
    toDesigId: str(o.toDesigId),
    panelPosition: num(o.panelPosition),
    orderRef: str(o.orderRef),
    effectiveDate: isoDay(o.effectiveDate) ?? "",
    newBasicMinor: o.newBasicMinor == null ? null : minor(o.newBasicMinor),
    status: str(o.status, "proposed"),
    proposedBy: strOrNull(o.proposedBy),
    decidedBy: strOrNull(o.decidedBy),
    decisionNote: strOrNull(o.decisionNote),
  };
}

export function getDpcCases(status?: string): Promise<LoaderResult<DpcCase[]>> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return fetchJson<unknown, DpcCase[]>(`/api/v1/hrms/dpc/cases${qs}`, [], {
    telemetryKey: "hr.dpc.cases",
    mapResponse: (p) => arr(pickData(p)).map(mapCase).filter((c): c is DpcCase => c !== null),
  });
}

export function getDpcCase(id: string): Promise<LoaderResult<DpcCaseDetail | null>> {
  return fetchJson<unknown, DpcCaseDetail | null>(`/api/v1/hrms/dpc/cases/${encodeURIComponent(id)}`, null, {
    telemetryKey: "hr.dpc.case",
    mapResponse: (p) => {
      const root = rec(pickData(p));
      const c = mapCase(root?.case);
      if (!root || !c) return null;
      return {
        case: c,
        candidates: arr(root.candidates).map(mapCandidate).filter((x): x is DpcCandidate => x !== null),
        orders: arr(root.orders).map(mapOrder).filter((x): x is DpcOrder => x !== null),
      };
    },
  });
}

function mapNamed(o: Record<string, unknown>): NamedOption | null {
  if (typeof o.id !== "string") return null;
  const name = str(o.name) || str(o.title) || str(o.code);
  return name ? { id: o.id, name, code: strOrNull(o.code) } : null;
}

export async function getDesignationOptions(): Promise<LoaderResult<NamedOption[]>> {
  return fetchJson<unknown, NamedOption[]>("/api/v1/hrms/designations", [], {
    telemetryKey: "hr.dpc.designations",
    mapResponse: (p) => arr(pickData(p)).map(mapNamed).filter((x): x is NamedOption => x !== null),
  });
}

export async function getDepartmentOptions(): Promise<LoaderResult<NamedOption[]>> {
  return fetchJson<unknown, NamedOption[]>("/api/v1/hrms/departments", [], {
    telemetryKey: "hr.dpc.departments",
    mapResponse: (p) => arr(pickData(p)).map(mapNamed).filter((x): x is NamedOption => x !== null),
  });
}

export function nameMap(options: NamedOption[]): Record<string, string> {
  return Object.fromEntries(options.map((o) => [o.id, o.name]));
}

export function getSeniorityLists(designationId?: string): Promise<LoaderResult<SeniorityListSummary[]>> {
  const qs = designationId ? `?designationId=${encodeURIComponent(designationId)}` : "";
  return fetchJson<unknown, SeniorityListSummary[]>(`/api/v1/hrms/seniority/cadre-lists${qs}`, [], {
    telemetryKey: "hr.seniority.lists",
    mapResponse: (p) =>
      arr(pickData(p))
        .filter((o) => typeof o.id === "string")
        .map((o) => ({
          id: str(o.id),
          designationId: str(o.designationId),
          departmentId: strOrNull(o.departmentId),
          asOf: isoDay(o.asOf) ?? "",
          versionNo: num(o.versionNo),
          status: str(o.status),
          entryCount: num(o.entryCount),
          tieBreakRule: strOrNull(o.tieBreakRule),
        })),
  });
}

export function getSeniorityList(id: string): Promise<LoaderResult<SeniorityListDetail | null>> {
  return fetchJson<unknown, SeniorityListDetail | null>(`/api/v1/hrms/seniority/cadre-lists/${encodeURIComponent(id)}`, null, {
    telemetryKey: "hr.seniority.list",
    mapResponse: (p) => {
      const o = rec(pickData(p));
      if (!o || typeof o.id !== "string") return null;
      const entries: SeniorityEntry[] = arr(o.entries).map((e) => ({
        rank: num(e.rank),
        employeeId: str(e.employeeId),
        employeeNo: strOrNull(e.employeeNo),
        fullName: str(e.fullName),
        dateInGrade: isoDay(e.dateInGrade),
        dateOfBirth: isoDay(e.dateOfBirth),
        rosterPoint: strOrNull(e.rosterPoint),
        tieBreakTrace: typeof e.tieBreakTrace === "string" ? e.tieBreakTrace : e.tieBreakTrace == null ? "" : JSON.stringify(e.tieBreakTrace),
      }));
      return { id: o.id, versionNo: num(o.versionNo), status: str(o.status), asOf: isoDay(o.asOf) ?? "", tieBreakRule: strOrNull(o.tieBreakRule), entries };
    },
  });
}
