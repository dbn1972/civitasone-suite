/**
 * post-register - client-side API calls (writes + polling reads).
 *
 * Goes through the BFF proxy (src/lib/api/browserClient.ts); paths are gateway paths without the /api prefix.
 * Writes are command-bus backed and answer 202 { accepted: true, ... }. Every function throws a UserFacingError whose
 * message is plain language - never a raw status code or server body (SF-14 guard).
 */
import { browserFetch, errorMessageFromResponse } from "@/lib/api/browserClient";
import { UserFacingError } from "@/lib/userFacingError";
import type { Post, Proposal } from "./types";

const BASE = "v1/estab/post-register";

/** Domain codes this module's service raises, in the words an establishment officer would use. */
const DOMAIN_MESSAGES: Record<string, string> = {
  MAKER_CHECKER_VIOLATION:
    "You proposed this change, so you cannot approve or reject it yourself. Ask a different officer to decide it.",
  INVALID_STATE: "This proposal has already been decided. Refresh the page to see its current status.",
  CADRE_EXISTS: "A cadre with this code already exists. Use a different code.",
  POST_NUMBER_EXISTS: "This post number is already registered. Use a different post number.",
  POST_NOT_ACTIVE: "This post is no longer active, so it cannot be changed.",
  EFFECTIVE_DATE_TOO_EARLY: "The effective date must fall after the post's own effective-from date.",
  INVALID_PERIOD: "A temporary post needs an end date on or after its effective date.",
  LEVEL_NOT_HIGHER: "An upgrade needs a pay level above the post's current level.",
  LEVEL_NOT_LOWER: "A downgrade needs a pay level below the post's current level.",
  INVALID_PAY_LEVEL: "The pay level could not be read. Enter it like \"Level 10\".",
  ROSTER_SIZE: "The roster needs exactly as many points as its model defines.",
  INVALID_POINT_STATE: "This roster point is not in a state that allows that action. Refresh the page and try again.",
  UR_NOT_BACKLOG: "Only reserved points (SC, ST, OBC, EWS) can be marked as backlog or carried forward.",
};

async function failureMessage(res: Response): Promise<string> {
  let code: string | undefined;
  try {
    const body = (await res.clone().json()) as { code?: unknown };
    if (typeof body?.code === "string") code = body.code;
  } catch {
    // not JSON - fall through to the status-based wording
  }
  if (code && DOMAIN_MESSAGES[code]) return DOMAIN_MESSAGES[code];
  return errorMessageFromResponse(res, res.status === 403 ? "forbidden" : "save", "post register record");
}

async function send<T = { accepted?: boolean }>(path: string, body?: unknown): Promise<T> {
  const res = await browserFetch(path, {
    method: "POST",
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new UserFacingError(await failureMessage(res));
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

async function readRecord<T>(path: string): Promise<T> {
  const res = await browserFetch(path);
  if (!res.ok) throw new UserFacingError(await errorMessageFromResponse(res, "load", "post register record"));
  const out = (await res.json()) as { data?: T };
  return (out.data ?? (out as unknown as T)) as T;
}

// ─── cadres ──────────────────────────────────────────────────────────────────

export interface CadreInput {
  code: string;
  name: string;
  serviceGroup: string;
}
export const createCadre = (input: CadreInput) => send(`${BASE}/cadres`, input);

// ─── proposals (maker-checker) ───────────────────────────────────────────────

export const proposePostAction = (body: Record<string, unknown>) => send(`${BASE}/proposals`, body);
export const approveProposal = (id: string) => send(`${BASE}/proposals/${encodeURIComponent(id)}/approve`, {});
export const rejectProposal = (id: string, remarks: string) =>
  send(`${BASE}/proposals/${encodeURIComponent(id)}/reject`, { remarks });
export const fetchProposal = (id: string) => readRecord<Proposal>(`${BASE}/proposals/${encodeURIComponent(id)}`);

// ─── posts ───────────────────────────────────────────────────────────────────

export interface FilledCountInput {
  asOfDate: string;
  filledCount: number;
  source?: "manual" | "hrms";
}
export const recordFilledCount = (postId: string, input: FilledCountInput) =>
  send(`${BASE}/posts/${encodeURIComponent(postId)}/filled-count`, input);

export interface PostCostInput {
  annualPayPaise: number;
  annualAllowancesPaise: number;
  costBasis?: string;
}
export const setPostCost = (postId: string, input: PostCostInput) =>
  send(`${BASE}/posts/${encodeURIComponent(postId)}/cost`, input);
export const fetchPost = (id: string) => readRecord<Post>(`${BASE}/posts/${encodeURIComponent(id)}`);

// ─── rosters ─────────────────────────────────────────────────────────────────

export interface RosterInput {
  cadreId: string;
  name: string;
  model: string;
}
export const createRoster = (input: RosterInput) => send(`${BASE}/rosters`, input);

export interface PointFillInput {
  incumbentRef: string;
  filledOn: string;
  postId?: string;
}
export const fillRosterPoint = (rosterId: string, pointNo: number, input: PointFillInput) =>
  send(`${BASE}/rosters/${encodeURIComponent(rosterId)}/points/${pointNo}/fill`, input);
export const markPointBacklog = (rosterId: string, pointNo: number) =>
  send(`${BASE}/rosters/${encodeURIComponent(rosterId)}/points/${pointNo}/backlog`, {});
export const carryForwardPoint = (rosterId: string, pointNo: number, fromYear: number) =>
  send(`${BASE}/rosters/${encodeURIComponent(rosterId)}/points/${pointNo}/carry-forward`, { fromYear });
export const fetchRoster = (id: string) => readRecord<unknown>(`${BASE}/rosters/${encodeURIComponent(id)}`);
