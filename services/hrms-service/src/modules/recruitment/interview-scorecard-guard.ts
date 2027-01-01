/**
 * Pure guard for PATCH /interviews/:id/scorecard (no I/O): the submitter must be on the
 * interview's panel, the interview must have started, and a submitted scorecard is immutable.
 */

export interface ScorecardTarget {
  panelMembers: unknown;
  scheduledDate: string;   // YYYY-MM-DD (UTC, as written by the schedule route)
  scheduledTime: string;   // HH:MM (UTC)
  status: string;
  scorecard: unknown;
}

export interface ScorecardRefusal { status: 403 | 409 | 422; code: string; message: string }

/** Panel-member user ids from the loosely typed panel_members jsonb (same shapes as interview-scoring-routes). */
export function panelIds(panel: unknown): Set<string> {
  const ids = new Set<string>();
  if (Array.isArray(panel)) {
    for (const m of panel) {
      if (typeof m === "string") ids.add(m);
      else if (m && typeof m === "object") {
        const o = m as Record<string, unknown>;
        for (const k of ["id", "userId", "memberId", "employeeId", "actorId"]) if (typeof o[k] === "string") ids.add(o[k] as string);
      }
    }
  }
  return ids;
}

export function scheduledAtMs(scheduledDate: string, scheduledTime: string): number {
  return Date.parse(`${String(scheduledDate).slice(0, 10)}T${scheduledTime}:00.000Z`);
}

export function checkScorecardSubmission(iv: ScorecardTarget, actorId: string, nowMs: number): ScorecardRefusal | null {
  if (!panelIds(iv.panelMembers).has(actorId)) {
    return { status: 403, code: "NOT_A_PANELIST", message: "only a panel member of this interview may submit its scorecard" };
  }
  const at = scheduledAtMs(iv.scheduledDate, iv.scheduledTime);
  if (!Number.isNaN(at) && at > nowMs) {
    return { status: 422, code: "INTERVIEW_NOT_STARTED", message: "a scorecard cannot be submitted before the interview is scheduled to take place" };
  }
  if (iv.status === "completed" || iv.scorecard != null) {
    return { status: 409, code: "SCORECARD_ALREADY_SUBMITTED", message: "a scorecard has already been submitted for this interview and cannot be overwritten" };
  }
  return null;
}
