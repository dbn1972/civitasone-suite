/** Server-side pension reads. Envelope is { data } for lists; the case detail answers { case, payable, ppo, revisions }. */
import { fetchJson, type LoaderResult } from "@/app/_data/apiClient";
import { arr, bool, isoDay, minor, num, numOrNull, pickData, rec, str, strOrNull } from "./coerce";
import type { FamilyAward, PensionCase, PensionCaseDetail, PensionPayable, PensionPpo, PensionRevision, PensionStatus, RetirementType } from "./types";

const STATUSES: PensionStatus[] = ["computed", "pending_sanction", "sanctioned", "returned"];
const TYPES: RetirementType[] = ["superannuation", "voluntary", "premature"];

export function mapPensionCase(raw: unknown): PensionCase | null {
  const o = rec(raw);
  if (!o || typeof o.id !== "string") return null;
  const st = str(o.status) as PensionStatus;
  const rt = str(o.retirementType) as RetirementType;
  return {
    id: o.id,
    employeeId: str(o.employeeId),
    retirementType: TYPES.includes(rt) ? rt : "superannuation",
    pensionScheme: str(o.pensionScheme),
    retirementDate: isoDay(o.retirementDate) ?? "",
    dateOfJoining: isoDay(o.dateOfJoining) ?? "",
    lastBasicMinor: minor(o.lastBasicMinor),
    daRatePct: num(o.daRatePct),
    nonQualifyingDays: num(o.nonQualifyingDays),
    elBalanceDays: num(o.elBalanceDays),
    elEncashmentCapDays: numOrNull(o.elEncashmentCapDays),
    avgEmolumentsMinor: minor(o.avgEmolumentsMinor),
    qualifyingHalfYears: num(o.qualifyingHalfYears),
    weightageHalfYears: num(o.weightageHalfYears),
    qualifyingYears: num(o.qualifyingYears),
    eligible: bool(o.eligible),
    ineligibleReason: strOrNull(o.ineligibleReason),
    monthlyPensionMinor: minor(o.monthlyPensionMinor),
    commutePct: num(o.commutePct),
    commutedMonthlyMinor: minor(o.commutedMonthlyMinor),
    commutedValueMinor: minor(o.commutedValueMinor),
    residualPensionMinor: minor(o.residualPensionMinor),
    commutationRestoreOn: isoDay(o.commutationRestoreOn),
    dcrgMinor: minor(o.dcrgMinor),
    elEncashmentMinor: minor(o.elEncashmentMinor),
    familyPensionNormalMinor: minor(o.familyPensionNormalMinor),
    familyPensionEnhancedMinor: minor(o.familyPensionEnhancedMinor),
    breakdown: rec(o.breakdown) ?? {},
    status: STATUSES.includes(st) ? st : "computed",
    proposedBy: strOrNull(o.proposedBy),
    createdBy: strOrNull(o.createdBy),
    sanctionedAt: strOrNull(o.sanctionedAt),
    decisionNote: strOrNull(o.decisionNote),
    ppoNumber: strOrNull(o.ppoNumber),
  };
}

function mapRevision(o: Record<string, unknown>): PensionRevision | null {
  if (typeof o.id !== "string") return null;
  return {
    id: o.id,
    caseId: str(o.caseId),
    eventCode: str(o.eventCode),
    effectiveFrom: isoDay(o.effectiveFrom) ?? "",
    fitmentFactorBps: num(o.fitmentFactorBps),
    reason: str(o.reason),
    previousMonthlyMinor: minor(o.previousMonthlyMinor),
    revisedMonthlyMinor: minor(o.revisedMonthlyMinor),
    previousResidualMinor: minor(o.previousResidualMinor),
    revisedResidualMinor: minor(o.revisedResidualMinor),
    status: str(o.status, "pending"),
    proposedBy: strOrNull(o.proposedBy),
    decisionNote: strOrNull(o.decisionNote),
  };
}

export function getPensionCases(status?: string): Promise<LoaderResult<PensionCase[]>> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return fetchJson<unknown, PensionCase[]>(`/api/v1/hrms/pension-cases${qs}`, [], {
    telemetryKey: "hr.pension.cases",
    mapResponse: (p) => arr(pickData(p)).map(mapPensionCase).filter((c): c is PensionCase => c !== null),
  });
}

export function getPensionCase(id: string): Promise<LoaderResult<PensionCaseDetail | null>> {
  return fetchJson<unknown, PensionCaseDetail | null>(`/api/v1/hrms/pension-cases/${encodeURIComponent(id)}`, null, {
    telemetryKey: "hr.pension.case",
    mapResponse: (p) => {
      const root = rec(p);
      const inner = rec(root?.case) ? root : rec(pickData(p));
      const c = mapPensionCase(inner?.case);
      if (!inner || !c) return null;
      const pay = rec(inner.payable);
      const payable: PensionPayable | null = pay
        ? { asOf: isoDay(pay.asOf) ?? "", phase: str(pay.phase), monthlyMinor: minor(pay.monthlyMinor), restoreOn: isoDay(pay.restoreOn) }
        : null;
      const ppoRaw = rec(inner.ppo);
      const ppo: PensionPpo | null = ppoRaw && typeof ppoRaw.ppoNumber === "string"
        ? { ppoNumber: ppoRaw.ppoNumber, issuedOn: isoDay(ppoRaw.issuedOn) ?? "", revisionNo: num(ppoRaw.revisionNo) }
        : null;
      return { case: c, payable, ppo, revisions: arr(inner.revisions).map(mapRevision).filter((r): r is PensionRevision => r !== null) };
    },
  });
}

export function getFamilyAwards(): Promise<LoaderResult<FamilyAward[]>> {
  return fetchJson<unknown, FamilyAward[]>("/api/v1/hrms/family-pension-awards", [], {
    telemetryKey: "hr.pension.familyAwards",
    mapResponse: (p) =>
      arr(pickData(p))
        .filter((o) => typeof o.id === "string")
        .map((o) => {
          const cur = rec(o.current);
          return {
            id: str(o.id),
            employeeId: str(o.employeeId),
            caseId: strOrNull(o.caseId),
            beneficiaryName: str(o.beneficiaryName),
            relationship: str(o.relationship),
            deathDate: isoDay(o.deathDate) ?? "",
            lastBasicMinor: minor(o.lastBasicMinor),
            enhancedMonthlyMinor: minor(o.enhancedMonthlyMinor),
            normalMonthlyMinor: minor(o.normalMonthlyMinor),
            enhancedUntil: isoDay(o.enhancedUntil) ?? "",
            status: str(o.status, "pending"),
            proposedBy: strOrNull(o.proposedBy),
            decisionNote: strOrNull(o.decisionNote),
            currentPhase: cur ? str(cur.phase) : null,
            currentMonthlyMinor: cur ? minor(cur.monthlyMinor) : null,
          };
        }),
  });
}
