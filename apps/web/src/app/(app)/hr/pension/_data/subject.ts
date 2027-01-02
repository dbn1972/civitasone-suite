/**
 * Server-side, best-effort: the login (user_ref) linked to each employee a decision is ABOUT, so the UI can
 * disable the button when the viewer IS that employee (self-interest). The employee detail route is not
 * guaranteed to expose the link, so a missing value simply means "unknown" -- the service still answers
 * 403 SELF_INTEREST before any write, and the dialog shows that in plain language.
 */
import { fetchJson } from "@/app/_data/apiClient";
import { rec, strOrNull } from "./coerce";
import { resolveEmployeeNames } from "@/app/_data/employeeNames";

const MAX_LOOKUPS = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getSubjectLogins(employeeIds: Iterable<string>): Promise<Record<string, string>> {
  const ids = [...new Set([...employeeIds].filter((i) => UUID_RE.test(i)))].slice(0, MAX_LOOKUPS);
  const out: Record<string, string> = {};
  await Promise.all(
    ids.map(async (id) => {
      const r = await fetchJson<unknown, string | null>(`/api/v1/hrms/employees/${encodeURIComponent(id)}`, null, {
        telemetryKey: "hr.subjectLogin",
        mapResponse: (p) => {
          const o = rec((p as { data?: unknown })?.data ?? p);
          return o ? (strOrNull(o.userRef) ?? strOrNull(o.userId)) : null;
        },
      });
      if (r.source === "api" && r.data) out[id] = r.data;
    }),
  );
  return out;
}

/** employeeId -> "Name (EMP001)" for the ids shown on a screen; an unresolved id is simply absent. */
export async function getEmployeeLabels(employeeIds: Iterable<string>): Promise<Record<string, string>> {
  const names = await resolveEmployeeNames(employeeIds);
  const out: Record<string, string> = {};
  for (const [id, n] of names) out[id] = n.employeeNo ? `${n.name} (${n.employeeNo})` : n.name;
  return out;
}

export function labelFor(labels: Record<string, string>, id: string | null | undefined): string {
  return (id && labels[id]) || "Unknown employee";
}
