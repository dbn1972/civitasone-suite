/**
 * Government advances — server-side loaders (Server Components only).
 * Each returns LoaderResult<T> and never throws; a failure is { source: "error" }.
 */
import { fetchJson, type LoaderResult } from "@/app/_data/apiClient";
import {
  mapAdvance,
  mapAdvanceTypes,
  mapAdvances,
  mapQuote,
  mapRecoveries,
  mapSchedule,
  obj,
  type Advance,
  type AdvanceType,
  type ForeclosureQuote,
  type Recovery,
  type ScheduleRow,
} from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getAdvanceTypes(): Promise<LoaderResult<AdvanceType[]>> {
  return fetchJson<unknown, AdvanceType[]>("/api/v1/payroll/advance-types", [], {
    telemetryKey: "payroll.advance_types",
    mapResponse: mapAdvanceTypes,
  });
}

export function getAdvances(filters: { status?: string; empId?: string } = {}): Promise<LoaderResult<Advance[]>> {
  const qs = new URLSearchParams();
  if (filters.status) qs.set("status", filters.status);
  if (filters.empId && UUID.test(filters.empId)) qs.set("empId", filters.empId);
  const q = qs.toString();
  return fetchJson<unknown, Advance[]>(`/api/v1/payroll/advances${q ? `?${q}` : ""}`, [], {
    telemetryKey: "payroll.advances",
    mapResponse: mapAdvances,
  });
}

export function getAdvance(id: string): Promise<LoaderResult<Advance | null>> {
  return fetchJson<unknown, Advance | null>(`/api/v1/payroll/advances/${encodeURIComponent(id)}`, null, {
    telemetryKey: "payroll.advance",
    mapResponse: mapAdvance,
  });
}

export function getAdvanceSchedule(id: string): Promise<LoaderResult<ScheduleRow[]>> {
  return fetchJson<unknown, ScheduleRow[]>(`/api/v1/payroll/advances/${encodeURIComponent(id)}/schedule`, [], {
    telemetryKey: "payroll.advance_schedule",
    mapResponse: mapSchedule,
  });
}

export function getForeclosureQuote(id: string): Promise<LoaderResult<ForeclosureQuote | null>> {
  return fetchJson<unknown, ForeclosureQuote | null>(
    `/api/v1/payroll/advances/${encodeURIComponent(id)}/foreclosure-quote`,
    null,
    { telemetryKey: "payroll.advance_quote", mapResponse: mapQuote },
  );
}

export function getRecoveries(period: string): Promise<LoaderResult<Recovery[]>> {
  return fetchJson<unknown, Recovery[]>(
    `/api/v1/payroll/advances/recoveries?period=${encodeURIComponent(period)}`,
    [],
    { telemetryKey: "payroll.advance_recoveries", mapResponse: mapRecoveries },
  );
}

/**
 * Employee id -> "Name (EMP-001)" via the payroll employee lookup (open to the payroll roles; an
 * `employee` caller gets nothing back, and callers then fall back to a short id / "You").
 */
export async function getEmployeeLabels(ids: readonly string[]): Promise<Record<string, string>> {
  const unique = Array.from(new Set(ids.filter((i) => UUID.test(i))));
  if (unique.length === 0) return {};
  const { data } = await fetchJson<unknown, Record<string, string>>(
    `/api/v1/payroll/employee-lookup?ids=${unique.map(encodeURIComponent).join(",")}`,
    {},
    {
      telemetryKey: "payroll.employee_labels",
      mapResponse: (p) => {
        const rows = Array.isArray(p) ? p : obj(p)?.data;
        if (!Array.isArray(rows)) return null;
        const out: Record<string, string> = {};
        for (const r of rows) {
          const o = obj(r);
          if (!o || typeof o.id !== "string" || typeof o.name !== "string") continue;
          out[o.id] = typeof o.employeeNo === "string" && o.employeeNo ? `${o.name} (${o.employeeNo})` : o.name;
        }
        return out;
      },
    },
  );
  return data;
}

/** Current calendar month in IST as YYYY-MM (payroll periods are IST months). */
export function currentPeriodIst(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${y}-${m}`;
}
