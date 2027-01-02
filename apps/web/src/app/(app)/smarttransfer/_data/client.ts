/**
 * SmartTransfer client-side API calls (writes + command polling). Uses the browser client (BFF proxy); paths are
 * gateway paths WITHOUT the /api prefix. Every write answers 202 { commandId }: the change lands later in a consumer,
 * so callers poll fetchCommandStatus (via useStCommand) and never claim success on the 202 alone.
 * Errors are thrown as UserFacingError carrying plain-language copy; raw response text is never surfaced.
 */
import { browserFetch, errorCodeFromResponse } from "@/lib/api/browserClient";
import { userFacingErrorFromResponse } from "@/lib/api/userFacingFromResponse";
import { UserFacingError } from "@/lib/userFacingError";
import { httpCodeMessage } from "./outcomes";
import type { Accepted, CommandStatus } from "./types";

const P = "v1/smarttransfer";

async function failure(res: Response): Promise<Error> {
  const mapped = httpCodeMessage(await errorCodeFromResponse(res));
  if (mapped) return new UserFacingError(mapped);
  return userFacingErrorFromResponse(res, "save", "transfer record");
}

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

async function post(path: string, body?: unknown): Promise<Accepted> {
  const res = await browserFetch(`${P}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-idempotency-key": newKey() },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw await failure(res);
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  const o = (json && typeof json === "object" ? json : {}) as { commandId?: unknown; data?: { commandId?: unknown } };
  const id = o.commandId ?? o.data?.commandId;
  return { commandId: typeof id === "string" ? id : "" };
}

/** GET /commands/:id. `null` while the command is still in flight (404 COMMAND_PENDING); the terminal view otherwise. */
export async function fetchCommandStatus(commandId: string): Promise<CommandStatus | null> {
  if (!commandId) return null;
  const res = await browserFetch(`${P}/commands/${encodeURIComponent(commandId)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw await failure(res);
  const json = (await res.json()) as { data?: CommandStatus } & Partial<CommandStatus>;
  const view = json.data ?? (json.status ? (json as CommandStatus) : null);
  return view && typeof view.status === "string" ? view : null;
}

/** Posts (sanctioned post register, estab). Empty when the register is unavailable — callers fall back to a typed id. */
export async function fetchPosts(): Promise<Array<{ id: string; label: string }>> {
  const res = await browserFetch("v1/estab/post-register/posts?pageSize=100");
  if (!res.ok) return [];
  try {
    const json = (await res.json()) as unknown;
    const body = json && typeof json === "object" && "data" in json ? (json as { data: unknown }).data : json;
    const items = Array.isArray(body) ? body : body && typeof body === "object" && Array.isArray((body as { items?: unknown }).items) ? (body as { items: unknown[] }).items : [];
    return items
      .filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && typeof (r as { id?: unknown }).id === "string")
      .map((r) => ({
        id: String(r.id),
        label: [r.postNumber, r.designation, r.office].filter((x) => typeof x === "string" && x).join(" · ") || String(r.id),
      }));
  } catch {
    return [];
  }
}

// Cycles
export const createCycle = (b: { name: string; movementTypeId: string; calendar: { opensAt: string; freezesAt: string; closesAt: string } }) => post("cycles", b);
export const openCycle = (id: string) => post(`cycles/${id}/open`);

// Requests
export type NewRequestBody = {
  cycleId: string;
  employeeId: string;
  movementKind: string;
  initiation: string;
  reasonCode: string;
  profile: { cadre: string; district: string; currentPostSince: string; disciplinaryHold: boolean; sourceOfficeId?: string; designation?: string };
  target: { cadre?: string; district?: string; org?: string; postId?: string };
  terms?: { periodMonths?: number; lienRetained?: boolean; foreignServiceTermsRef?: string; cadreChangeConsent?: boolean };
};
export const createRequest = (b: NewRequestBody) => post("requests", b);
export const validateRequest = (id: string) => post(`requests/${id}/validate`);
export const submitRequest = (id: string) => post(`requests/${id}/submit`);

// Preferences + draws
export const submitPreference = (b: { requestId: string; items: Array<{ postId: string; rank: number }> }) => post("preferences", b);
export const counselPreference = (id: string, b: { sessionOn: string; outcome: string; notes?: string; revisedItems?: Array<{ postId: string; rank: number }> }) => post(`preferences/${id}/counsel`, b);
export const executeDraw = (b: { cycleId: string; postId: string; vacancies: number; seed?: number }) => post("draws", b);

// Scenarios, runs, assignments
export const createScenario = (b: { cycleId: string; name: string; capacity: Record<string, number> }) => post("scenarios", b);
export const startRun = (b: { scenarioId: string; seed?: number }) => post("runs", b);
export const acceptAssignment = (id: string) => post(`assignments/${id}/accept`);
export const overrideAssignment = (id: string, b: { postId: string; reasonCode: string }) => post(`assignments/${id}/override`, b);
export const lockAssignment = (id: string) => post(`assignments/${id}/lock`);

// Orders
export const generateOrder = (b: { assignmentId: string; effectiveDate: string }) => post("orders", b);
export const approveOrder = (id: string) => post(`orders/${id}/approve`);
export const rejectOrder = (id: string, reasonCode: string) => post(`orders/${id}/reject`, { reasonCode });
export const publishOrder = (id: string) => post(`orders/${id}/publish`);
export const cancelOrder = (id: string, reasonCode: string) => post(`orders/${id}/cancel`, { reasonCode });

// Relieving / joining / appeals
export const recordRelieving = (b: { orderId: string; relievedOn: string; sourceOfficeId: string; relievingOrderRef?: string; handover: { handedOverTo: string; chargeReportRef: string }; lpcRequested: boolean }) => post("relievings", b);
export const recordJoining = (b: { orderId: string; joinedOn: string; destOfficeId: string; joiningReportRef: string }) => post("joinings", b);
export const submitAppeal = (b: { orderId: string; groundCode: string; statement: string }) => post("appeals", b);
export const decideAppeal = (id: string, b: { outcome: string; reasonCode: string; modifiedPostId?: string; effectiveDate?: string }) => post(`appeals/${id}/decide`, b);
