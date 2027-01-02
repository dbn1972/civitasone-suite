/**
 * SmartTransfer server-side loaders (Server Components only). Every loader returns LoaderResult<T> and never throws;
 * a failure is `source: "error"` (rendered with LoadErrorState), distinct from a genuinely empty list.
 * Gateway: /api/v1/smarttransfer/* -> smarttransfer-service /v1/smarttransfer/*. Envelope: { data, meta } (bare
 * arrays and { data } alone are tolerated).
 */
import { fetchJson, type LoaderResult } from "@/app/_data/apiClient";

const BASE = "/api/v1/smarttransfer";

function isObj(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}

function rowsOf<T>(payload: unknown): T[] {
  const body = isObj(payload) && "data" in payload ? payload.data : payload;
  return (Array.isArray(body) ? body : []).filter((r): r is T => isObj(r) && typeof r.id === "string");
}

function rowOf<T>(payload: unknown): T | null {
  const body = isObj(payload) && "data" in payload ? payload.data : payload;
  return isObj(body) && typeof body.id === "string" ? (body as T) : null;
}

function query(params: Record<string, string | undefined>): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) usp.set(k, v);
  const s = usp.toString();
  return s ? `?${s}` : "";
}

/** GET /v1/smarttransfer/<resource>[?filters] */
export function stList<T>(resource: string, params: Record<string, string | undefined> = {}): Promise<LoaderResult<T[]>> {
  return fetchJson<unknown, T[]>(`${BASE}/${resource}${query({ pageSize: "100", ...params })}`, [], {
    telemetryKey: `smarttransfer.${resource}`,
    mapResponse: (p) => rowsOf<T>(p),
  });
}

/** GET /v1/smarttransfer/<resource>/<id> — `data` null + status 404 when the record does not exist. */
export function stOne<T>(resource: string, id: string): Promise<LoaderResult<T | null>> {
  return fetchJson<unknown, T | null>(`${BASE}/${resource}/${encodeURIComponent(id)}`, null, {
    telemetryKey: `smarttransfer.${resource}.detail`,
    mapResponse: (p) => rowOf<T>(p),
  });
}
