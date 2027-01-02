/**
 * HRMS leave-version / DPC / pension web lane -- shared browser-side HTTP helper.
 *
 * Calls go through the BFF proxy (browserFetch, paths WITHOUT the /api prefix, e.g. "v1/hrms/pension-cases").
 * Every failure throws an Error whose message is plain language for a clerk: it is chosen from the service's
 * typed error `code` (MAKER_CHECKER, SELF_INTEREST, ALREADY_DECIDED, EFFECTIVE_DATE_PASSED ...) and falls back to
 * a status-based sentence. Raw response text and raw status codes are never surfaced.
 *
 * Writes answer 202 { id, status: "accepted", correlationId }; the caller drives useAcceptedWrite + AcceptedNotice.
 */
import { browserFetch } from "@/lib/api/browserClient";
import { UserFacingError } from "@/lib/userFacingError";

/** Plain-language copy per backend error code (maker-checker, self-interest and state conflicts first). */
export const CODE_MESSAGES: Record<string, string> = {
  MAKER_CHECKER: "You proposed or opened this record, so a different officer has to decide it.",
  SELF_INTEREST: "This decision is about your own record, so another officer has to take it.",
  ALREADY_DECIDED: "This has already been decided by someone else. Refresh the page to see its current state.",
  NOT_PENDING: "This is no longer waiting for a decision. Refresh the page to see its current state.",
  EFFECTIVE_DATE_PASSED:
    "This version's effective date has already passed, so it can no longer be approved. Propose a new version with a later date instead.",
  EFFECTIVE_DATE_NOT_LATER:
    "A new version must take effect after the latest existing version. Pick a later effective date.",
  EFFECTIVE_DATE_IN_PAST: "A policy version cannot take effect in the past. Pick today or a later date.",
  LEAVE_TYPE_NOT_FOUND: "That leave type does not exist. Pick one from the list.",
  PENSION_CASE_EXISTS: "A pension case is already open for this employee. Open the existing case instead.",
  CASE_LOCKED: "This case can no longer be changed in its current state. Refresh the page to see where it stands.",
  NOT_ELIGIBLE: "No pension is payable on this case, so it cannot be put forward.",
  NOT_SANCTIONED: "Only a sanctioned pension can be revised.",
  EFFECTIVE_BEFORE_RETIREMENT: "A revision cannot take effect before the retirement date.",
  FAMILY_AWARD_EXISTS: "A family pension award already exists for this employee.",
  DPC_LOCKED: "This committee can no longer change its panel in its current state.",
  DPC_STATE: "This step is not available yet. Complete the earlier steps first, then refresh the page.",
  INVALID_GRADES: "The feeder grade and the target grade must be different.",
};

/** Fallback copy by HTTP status when the service sent no known code. */
function statusMessage(status: number | undefined): string {
  if (status === 401) return "Your session has expired. Sign in again and retry.";
  if (status === 403) return "You do not have permission to do this.";
  if (status === 404) return "We could not find that record. It may have been removed.";
  if (status === 409) return "This record changed in the meantime. Refresh the page and try again.";
  if (status === 400 || status === 422) return "Some details were not accepted. Check the form and try again.";
  return "We could not complete that. Please try again in a moment.";
}

/** Per-call wording for a code whose meaning depends on the route (e.g. NOT_ELIGIBLE in pension vs DPC). */
export type MessageOverrides = Record<string, string>;

export function messageForFailure(status: number | undefined, code: string | undefined, verb: "load" | "save", overrides?: MessageOverrides): string {
  if (code && overrides?.[code]) return overrides[code];
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code];
  if (status === undefined) {
    return verb === "load"
      ? "We could not reach the server to load this. Check your connection and try again."
      : "We could not reach the server, so nothing was saved. Check your connection and try again.";
  }
  return statusMessage(status);
}

async function readCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { code?: unknown } | null;
    return typeof body?.code === "string" ? body.code : undefined;
  } catch {
    return undefined;
  }
}

async function request(method: "GET" | "POST", path: string, body?: unknown, verb: "load" | "save" = "save", overrides?: MessageOverrides): Promise<unknown> {
  let res: Response;
  try {
    res = await browserFetch(path, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new UserFacingError(messageForFailure(undefined, undefined, verb));
  }
  if (!res.ok) throw new UserFacingError(messageForFailure(res.status, await readCode(res), verb, overrides));
  try {
    return await res.json();
  } catch {
    return {};
  }
}

export function hrmsGet(path: string): Promise<unknown> {
  return request("GET", path, undefined, "load");
}

export function hrmsPost(path: string, body?: unknown, overrides?: MessageOverrides): Promise<unknown> {
  return request("POST", path, body ?? {}, "save", overrides);
}

/** The 202 receipt of a queued command. */
export interface AcceptedReceipt {
  id: string | null;
  status: string;
  correlationId: string | null;
}

export function toReceipt(payload: unknown): AcceptedReceipt {
  const o = (payload && typeof payload === "object" ? ((payload as { data?: unknown }).data ?? payload) : {}) as Record<string, unknown>;
  return {
    id: typeof o.id === "string" ? o.id : null,
    status: typeof o.status === "string" ? o.status : "accepted",
    correlationId: typeof o.correlationId === "string" ? o.correlationId : null,
  };
}
