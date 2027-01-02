/**
 * Client-side transport shared by the government-advances and claims screens.
 *
 * Paths are gateway paths WITHOUT the /api prefix ("v1/payroll/advances").
 * payroll-service answers writes with 202 { accepted: true, ... } and failures
 * with { code, message, correlationId, retryable[, fieldErrors] }. A failure is
 * thrown as PayrollApiError carrying the (unread) Response, so the caller can
 * hand it to useFormError().fromResponse — raw server text is never surfaced.
 */
import { browserFetch } from "@/lib/api/browserClient";

export class PayrollApiError extends Error {
  readonly status: number;
  /** The service's machine-readable code (e.g. SELF_SANCTION_FORBIDDEN), when the body carried one. */
  readonly code: string | undefined;
  /** The untouched failed response (body still readable) for useFormError. */
  readonly response: Response;

  constructor(status: number, code: string | undefined, response: Response) {
    super("payroll request failed"); // status-leak-ok: internal only; UI shows useWriteError-mapped copy, never err.message
    this.name = "PayrollApiError";
    this.status = status;
    this.code = code;
    this.response = response;
  }
}

async function peekCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.clone().json()) as { code?: unknown };
    return typeof body?.code === "string" ? body.code : undefined;
  } catch {
    return undefined;
  }
}

export async function payrollCall<T>(
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await browserFetch(path, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new PayrollApiError(res.status, await peekCode(res), res);
  try {
    return (await res.json()) as T;
  } catch {
    // A 202/204 with no JSON body is still a success.
    return {} as T;
  }
}

/** Drops undefined/blank optional fields so strict request schemas never see them. */
export function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.trim() === "") continue;
    out[k] = v;
  }
  return out as Partial<T>;
}
