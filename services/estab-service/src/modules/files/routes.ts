import { sendAccepted } from "@civitasone/schemas/validate";
import { acceptedResponseSchema, listQuerySchema } from "@civitasone/schemas/common";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import {
  idParam, createFileBody, addNotingBody, moveFileBody, closeFileBody,
  createDispatchBody, registerInwardBody, submitNotingBody, openFileFromInwardBody,
  addAttachmentBody, recallFileBody, reopenFileBody, attachInwardBody, detachInwardBody,
  deliveryUpdateBody, fileSearchQuery, duplicateCheckQuery, registerListQuery,
  openVolumeBody, openPartFileBody, linkFileBody, setFileTypeBody, reclassifyInwardBody,
} from "./validators.js";
import * as commands from "./commands.js";
import * as queries from "./queries.js";
import { noteSheetPrintRoutes } from "./note-sheet-print/routes.js";
import {
  publishFileAccessAudit, assertRoleMayAccess, assertFileClassAccess, assertInwardClassAccess,
  assertClassifiedHolder, mayViewClassified,
} from "./classAccess.js";
import { isTopSecret, isFileReadOnly, roleMayAccessClassification, isConfidentialOrAbove } from "./domain.js";
import {
  isMoveAllowed, isAccessAllowed, isActiveOperator, assertDepartmentInMaster,
  clearanceRankFor, tenantHasOperators, CLASSIFICATION_RANK,
} from "../operators/eligibility.js";
import { findRecord } from "../records/repo.js";
import { actorHoldsOpenFileTask } from "../../shared/workflow-client.js";
import { computeAllowedActions, isNotingAuthor, latestUnsigned } from "./allowedActions.js";
import { assertMayHandOverFrom } from "../handover/scope.js";
import { resolveActorEmployeeId, HrmsUnavailableError } from "../../shared/hrms-client.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GAP-ESTAB-LIST-01: drop files above the viewer's clearance from a LIST/SEARCH result, so a
 * classified subject line never reaches an uncleared viewer's browser (the detail route has
 * always enforced this; the register and search did not). Same rule as isAccessAllowed:
 * public is always visible; once the tenant has adopted the operator model, a file is
 * visible only to an actor whose clearance rank is at least the file's classification rank.
 * One adoption lookup + one clearance lookup per request, not one per row.
 */
async function withinClearance<T extends { classification: string }>(
  ctx: { tenantId: string; actorId: string; roles: string[] },
  rows: T[],
): Promise<T[]> {
  // D14: Confidential+ rows are visible only to the classified-access roles, adopted or not.
  if (ctx.roles) rows = rows.filter((r) => roleMayAccessClassification(ctx.roles, r.classification));
  if (!(await tenantHasOperators(ctx.tenantId))) return rows;
  const rank = await clearanceRankFor(ctx.tenantId, ctx.actorId);
  return rows.filter((r) => (CLASSIFICATION_RANK[r.classification] ?? 1) <= Math.max(rank, 1));
}

/**
 * GAP-ESTAB-FILES-DETAIL-01: a closed / archived file takes no further noting, submission,
 * signing or movement. Refused synchronously with 409 (nothing is enqueued), so the officer
 * sees an answer instead of a command the consumer quietly drops. A missing file falls
 * through to the consumers' existing no-op, as before.
 */
async function assertFileWritable(tenantId: string, fileId: string): Promise<void> {
  if (isFileReadOnly(await queries.getFileStatus(tenantId, fileId))) {
    throw new HttpError(409, "FILE_READ_ONLY", "this file is closed or archived; no further noting, submission, signing, movement or attachments are possible");
  }
}

/**
 * EST-D3: only the officer who CURRENTLY HOLDS a file may forward it. Enforced synchronously at the
 * move route (409 NOT_CURRENT_HOLDER, nothing enqueued) so a non-holder gets an answer, not a 202 for a
 * move the file's real holder never made. A holder is stored under either id space (identity sub of
 * whoever opened it, or the hrms employee id of an officer a file was forwarded to), so the caller
 * matches under both, bridged through hrms exactly as GET /files/mine does; if hrms cannot answer the
 * route fails closed (503) rather than guess. estab_admin / super_admin keep an administrative
 * override (re-routing a stranded file); a missing file falls through to the existing no-op.
 */
const HOLDER_OVERRIDE_ROLES = ["estab_admin", "super_admin"];
async function assertCurrentHolder(ctx: { tenantId: string; actorId: string; roles: string[] }, fileId: string): Promise<void> {
  if (ctx.roles.some((r) => HOLDER_OVERRIDE_ROLES.includes(r))) return;
  const holder = await queries.getFileHolder(ctx.tenantId, fileId);
  if (holder === null || holder === ctx.actorId) return;
  let employeeId: string | null = null;
  try {
    employeeId = UUID_RE.test(ctx.actorId) ? await resolveActorEmployeeId(ctx.tenantId, ctx.actorId) : null;
  } catch (err) {
    if (err instanceof HrmsUnavailableError) {
      throw new HttpError(503, "HRMS_UNAVAILABLE", "could not confirm your officer identity right now; try again shortly");
    }
    throw err;
  }
  if (!employeeId || holder !== employeeId) {
    throw new HttpError(409, "NOT_CURRENT_HOLDER", "only the officer who currently holds this file may forward it");
  }
}

/**
 * UAT W8-A: tenant-scoped existence read before a file command is published, so an unknown
 * file answers 404 instead of a 202 for a command the consumer silently drops.
 */
async function assertFileExists(tenantId: string, fileId: string): Promise<void> {
  if (!(await queries.fileExists(tenantId, fileId))) throw new HttpError(404, "NOT_FOUND", "file not found");
}

/** 404 when the DAK entry does not exist, 409 when it is already linked to a file. */
async function assertInwardAvailable(tenantId: string, inwardId: string): Promise<void> {
  const state = await queries.inwardLinkState(tenantId, inwardId);
  if (state === "missing") throw new HttpError(404, "INWARD_NOT_FOUND", "the DAK entry does not exist");
  if (state === "linked") throw new HttpError(409, "DAK_ALREADY_LINKED", "this DAK is already linked to a file");
}

const ESTAB_ROLES  = ["estab_officer", "estab_admin", "estab_deputy_secretary", "super_admin"];
const READER_ROLES = [...ESTAB_ROLES, "audit_officer"];

export async function filesRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/estab/files", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const body = createFileBody.parse(req.body);
    await assertDepartmentInMaster(ctx.tenantId, body.dept);
    await assertRoleMayAccess(ctx, body.classification, "create_denied_role");
    assertClassifiedHolder(ctx, body.classification, body.currentWith);
    // GAP-ESTAB-WORKSPACE-03: a file may only be CREATED at a classification
    // the creating actor is cleared for — client-side option hiding is not a
    // control. Mirrors the GET/move clearance gate (isAccessAllowed): public is
    // always allowed, and the check is a no-op until the tenant adopts the
    // operator/clearance model (greenfield), so existing flows aren't broken.
    if (!(await isAccessAllowed(ctx.tenantId, ctx.actorId, body.classification))) {
      await publishFileAccessAudit(ctx, {
        action: "create_denied_clearance",
        resourceType: "file",
        outcome: "denied",
        classification: body.classification,
      });
      throw new HttpError(403, "FORBIDDEN", "insufficient security clearance to open a file at this classification");
    }
    // GAP-ESTAB-FILES-NEW-02: a file may only be based on a real, still-unlinked DAK and hang off a
    // real parent file; a second file for an already-linked DAK is a records-integrity error (409).
    if (body.inwardId) await assertInwardAvailable(ctx.tenantId, body.inwardId);
    if (body.parentFileId && !(await queries.fileExists(ctx.tenantId, body.parentFileId))) {
      throw new HttpError(404, "PARENT_FILE_NOT_FOUND", "the parent file does not exist");
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.createFile(ctx, body));
  });

  app.post("/v1/estab/files/:id/notings", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "noting_add_denied_role");
    const body = addNotingBody.parse(req.body);
    await assertFileWritable(ctx.tenantId, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.addNoting(ctx, id, body));
  });

  // ── R2 file-type taxonomy ─────────────────────────────────────────────────
  app.post("/v1/estab/files/:id/volumes", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "volume_denied_role");
    const body = openVolumeBody.parse(req.body ?? {});
    await assertFileExists(ctx.tenantId, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.openVolume(ctx, id, body));
  });

  app.post("/v1/estab/files/:id/parts", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "part_denied_role");
    const body = openPartFileBody.parse(req.body ?? {});
    await assertFileExists(ctx.tenantId, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.openPartFile(ctx, id, body));
  });

  app.post("/v1/estab/files/:id/links", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "link_denied_role");
    const body = linkFileBody.parse(req.body);
    await assertFileClassAccess(ctx, body.targetFileId, "link_target_denied_role");
    await assertFileExists(ctx.tenantId, id);
    // UAT W8-A: the file being linked to must exist in this tenant too.
    if (!(await queries.fileExists(ctx.tenantId, body.targetFileId))) {
      throw new HttpError(404, "TARGET_FILE_NOT_FOUND", "the file to link does not exist");
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.linkFile(ctx, id, body));
  });

  app.patch("/v1/estab/files/:id/type", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "type_denied_role");
    const body = setFileTypeBody.parse(req.body);
    await assertFileExists(ctx.tenantId, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.setFileType(ctx, id, body));
  });

  app.post("/v1/estab/files/:id/submit-for-approval", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "submit_denied_role");
    const body = submitNotingBody.parse(req.body);
    await assertFileWritable(ctx.tenantId, id);
    // B23: only the author of the draft may submit it. A missing / foreign noting falls through to the
    // consumer's existing no-op exactly as before; a noting that exists on this file but is someone
    // else's is refused here.
    const toSubmit = await queries.getNoting(ctx.tenantId, body.notingId);
    if (toSubmit && toSubmit.fileId === id && !isNotingAuthor(toSubmit, ctx.actorId)) {
      throw new HttpError(403, "NOT_NOTING_AUTHOR", "only the officer who wrote this draft may submit it for approval");
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.submitNotingForApproval(ctx, id, body));
  });

  // G2 — sign (green) a specific noting at this officer's level. The file
  // accumulates a hash-chained chain of green notes (SO → US → DS).
  app.post("/v1/estab/files/:id/notings/:notingId/sign", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "sign_denied_role");
    const { notingId } = z.object({ notingId: z.string().uuid() }).parse(req.params);
    await assertFileExists(ctx.tenantId, id);
    // UAT W8-A: the noting must exist in this tenant and belong to this file.
    const noting = await queries.getNoting(ctx.tenantId, notingId);
    if (!noting || noting.fileId !== id) throw new HttpError(404, "NOT_FOUND", "noting not found on this file");
    await assertFileWritable(ctx.tenantId, id);
    // B23: the task is file-level, so the sign must also be NOTING-level: only the latest unsigned
    // note on the file (the one the approver is actually deciding) may be signed.
    const target = latestUnsigned(await queries.listNotingsForActions(ctx.tenantId, id));
    if (!target || target.id !== notingId) {
      throw new HttpError(409, "NOT_LATEST_UNSIGNED_NOTING", "only the latest unsigned note on this file can be signed");
    }
    // B23: only the current approver (the actor holding the open file_noting workflow task) may sign.
    // Fails closed: an unreachable workflow-service is a 503, never an implicit yes.
    const holds = await actorHoldsOpenFileTask({ tenantId: ctx.tenantId, actorId: ctx.actorId, roles: ctx.roles, fileId: id });
    if (holds === null) throw new HttpError(503, "WORKFLOW_UNAVAILABLE", "cannot confirm you are the current approver right now; try again shortly");
    if (!holds) throw new HttpError(403, "NOT_CURRENT_APPROVER", "only the current approver on this file's approval chain may sign; submit the draft for approval instead");
    return sendAccepted(reply, acceptedResponseSchema, await commands.signNoting(ctx, id, notingId));
  });

  app.patch("/v1/estab/files/:id/move", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "move_denied_role");
    const body = moveFileBody.parse(req.body);
    await assertFileWritable(ctx.tenantId, id);
    await assertCurrentHolder(ctx, id);
    // O6 — a file may only be marked to an ACTIVE enrolled eOffice operator,
    // enforced once the tenant has adopted the operator model (so existing /
    // greenfield flows aren't broken before operators are set up).
    if (!(await isMoveAllowed(ctx.tenantId, body.toOfficer))) {
      throw new HttpError(422, "NOT_AN_OPERATOR", "the receiving officer is not an active eOffice operator; enrol them in the division first");
    }
    // Classification gate: the receiving officer must be cleared for this file.
    const target = await queries.getFileDetail(ctx.tenantId, id);
    if (target && !(await isAccessAllowed(ctx.tenantId, body.toOfficer, target.classification))) {
      throw new HttpError(422, "INSUFFICIENT_CLEARANCE", "the receiving officer's clearance is below this file's classification");
    }
    // D14: and the receiving officer must be a verified classified-access holder (refuse rather than strand the file).
    if (target) assertClassifiedHolder(ctx, target.classification, body.toOfficer);
    return sendAccepted(reply, acceptedResponseSchema, await commands.moveFile(ctx, id, body));
  });

  app.patch("/v1/estab/files/:id/close", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "close_denied_role");
    const body = closeFileBody.parse(req.body);
    await assertFileExists(ctx.tenantId, id);
    // EST-D8: a file closes only once a record category is assigned (RRS disposal regime). The consumer
    // enforces it too; checking here makes the refusal a synchronous 409 instead of an async-rejected 202.
    if (!(await findRecord(ctx.tenantId, id))) {
      throw new HttpError(409, "RECORD_CATEGORY_REQUIRED", "assign a record category to this file before closing it");
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.closeFile(ctx, id, body));
  });

  // CSMOP movement verb — recall a wrongly-marked file back to the sender.
  app.patch("/v1/estab/files/:id/recall", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "recall_denied_role");
    const body = recallFileBody.parse(req.body ?? {});
    await assertFileExists(ctx.tenantId, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.recallFile(ctx, id, body));
  });

  // CSMOP — reopen a closed file with a recorded reason.
  app.patch("/v1/estab/files/:id/reopen", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "reopen_denied_role");
    const body = reopenFileBody.parse(req.body);
    await assertFileExists(ctx.tenantId, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.reopenFile(ctx, id, body));
  });

  // Attach an already-diarised receipt to an existing file.
  app.post("/v1/estab/files/:id/attach-receipt", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "attach_receipt_denied_role");
    const body = attachInwardBody.parse(req.body);
    await assertInwardClassAccess(ctx, body.inwardId, "attach_receipt_dak_denied_role");
    await assertFileExists(ctx.tenantId, id);
    // UAT W8-A: the DAK entry being attached must exist in this tenant.
    if ((await queries.inwardLinkState(ctx.tenantId, body.inwardId)) === "missing") {
      throw new HttpError(404, "INWARD_NOT_FOUND", "the DAK entry does not exist");
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.attachInward(ctx, body, id));
  });

  // D12: reclassify a DAK. Only the dealing hand (assignedTo) may do so, reason mandatory + audited.
  // Raising it to Confidential+ additionally needs a classified-access role (D14).
  app.post("/v1/estab/inward/:id/reclassify", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    const body = reclassifyInwardBody.parse(req.body);
    const inward = await queries.getInward(ctx.tenantId, id);
    if (!inward) throw new HttpError(404, "NOT_FOUND", "DAK not found");
    if (!inward.assignedTo) {
      throw new HttpError(409, "NO_DEALING_HAND", "this DAK has no dealing hand assigned; assign one before reclassifying");
    }
    // assignedTo may be an identity sub OR an HRMS employee id (estab stores both id spaces, see
    // /files/mine), so the dealing hand is matched under either of the caller's ids.
    if (inward.assignedTo !== ctx.actorId) {
      let employeeId: string | null = null;
      try {
        employeeId = UUID_RE.test(ctx.actorId) ? await resolveActorEmployeeId(ctx.tenantId, ctx.actorId) : null;
      } catch (err) {
        if (err instanceof HrmsUnavailableError) {
          throw new HttpError(503, "HRMS_UNAVAILABLE", "could not confirm your officer identity right now; try again shortly");
        }
        throw err;
      }
      if (!employeeId || inward.assignedTo !== employeeId) {
        throw new HttpError(403, "FORBIDDEN", "only the dealing hand of this DAK may reclassify it");
      }
    }
    // Downgrading (or touching) a Confidential+ DAK needs the classified-access role too.
    await assertRoleMayAccess(ctx, inward.classification, "reclassify_denied_role", id);
    if (isConfidentialOrAbove(body.classification)) {
      await assertRoleMayAccess(ctx, body.classification, "reclassify_denied_role", id);
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.reclassifyInward(ctx, id, body));
  });

  // Detach a wrongly-attached receipt (reason mandatory, audited).
  app.post("/v1/estab/inward/detach", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const body = detachInwardBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.detachInward(ctx, body));
  });

  // Record dispatch delivery proof/status.
  app.post("/v1/estab/dispatch/delivery", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const body = deliveryUpdateBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.updateDelivery(ctx, body));
  });

  app.get("/v1/estab/inward/:id/movements", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { id } = idParam.parse(req.params);
    await assertInwardClassAccess(ctx, id, "inward_movements_denied_role");
    const movements = await queries.listInwardMovements(ctx.tenantId, id);
    return reply.send({ data: movements });
  });

  app.post("/v1/estab/dispatch", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const body = createDispatchBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.createDispatch(ctx, body));
  });

  app.post("/v1/estab/inward", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const body = registerInwardBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.registerInward(ctx, body));
  });

  app.post("/v1/estab/inward/:id/open-file", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    const parsed = openFileFromInwardBody.parse(req.body);
    // D12: omitted classification => inherit the DAK's own (Ordinary unless reclassified).
    const inwardRow = parsed.classification ? null : await queries.getInward(ctx.tenantId, id);
    const body = { ...parsed, classification: parsed.classification ?? inwardRow?.classification ?? "public" } as typeof parsed & { classification: string };
    await assertDepartmentInMaster(ctx.tenantId, body.dept);
    await assertRoleMayAccess(ctx, body.classification, "open_file_denied_role");
    assertClassifiedHolder(ctx, body.classification, body.currentWith);
    // GAP-ESTAB-WORKSPACE-03: same clearance gate as direct file creation —
    // opening a file from a receipt must not escalate classification beyond the
    // actor's clearance. Public is always allowed; no-op until operators adopted.
    if (!(await isAccessAllowed(ctx.tenantId, ctx.actorId, body.classification))) {
      await publishFileAccessAudit(ctx, {
        action: "open_file_denied_clearance",
        resourceType: "file",
        outcome: "denied",
        classification: body.classification,
      });
      throw new HttpError(403, "FORBIDDEN", "insufficient security clearance to open a file at this classification");
    }
    // GAP-ESTAB-FILES-NEW-02: one DAK, one file.
    await assertInwardAvailable(ctx.tenantId, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.openFileFromInward(ctx, id, body));
  });

  // GAP-ESTAB-INBOX-01: "My Desk" - files currently on the authenticated officer's desk.
  //
  // A file's holder is stored under two id spaces: the identity-provider subject of whoever opened
  // it (ctx.actorId, the default currentWith on create) and the hrms employee id of an officer a
  // file was forwarded to from the operator directory (fileMove). The desk therefore matches BOTH,
  // bridging actor -> employee through hrms (resolveActorEmployeeId). The bridge fails closed: if
  // hrms cannot answer, a partial desk would read as "nothing forwarded to you", so the route says
  // so (503) instead of returning the actor-only subset.
  //
  // The response also says whether the caller is an enrolled eOffice operator, so the screen can
  // explain an empty desk for someone who cannot be forwarded files at all.
  app.get("/v1/estab/files/mine", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { limit, offset } = z.object({
      limit: z.coerce.number().int().min(1).max(200).default(100),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);
    const adopted = await tenantHasOperators(ctx.tenantId);
    // actorId is the Keycloak sub - may not be a UUID in test/dev. A non-UUID cannot be a holder
    // (current_with is a uuid column) and cannot be bridged, so the officer has no desk.
    if (!UUID_RE.test(ctx.actorId)) {
      return reply.send({ data: [], actorId: ctx.actorId, employeeId: null, operator: { adopted, enrolled: false } });
    }
    let employeeId: string | null;
    try {
      employeeId = await resolveActorEmployeeId(ctx.tenantId, ctx.actorId);
    } catch (err) {
      if (err instanceof HrmsUnavailableError) {
        throw new HttpError(503, "HRMS_UNAVAILABLE", "could not confirm your officer identity right now; try again shortly");
      }
      throw err;
    }
    const holderIds = [...new Set([ctx.actorId, ...(employeeId && UUID_RE.test(employeeId) ? [employeeId] : [])])];
    const files = await queries.listFilesByHolder(ctx.tenantId, holderIds, limit, offset, !mayViewClassified(ctx));
    const enrolled = employeeId ? await isActiveOperator(ctx.tenantId, employeeId) : false;
    return reply.send({ data: files, actorId: ctx.actorId, employeeId, operator: { adopted, enrolled } });
  });

  // GAP-ESTAB-HANDOVER-03: how many files are CURRENTLY on an officer's desk, so a charge-handover
  // confirm dialog can preview the blast radius. `count` is every live (non-terminal) file;
  // `movableCount` is the subset a charge handover will actually reassign (the same predicate the
  // handover consumer uses), so a preview never overstates what moves. Reader roles plus the
  // division admin: the charge-handover screen admits estab_division_admin (it may POST a
  // handover), and its confirm dialog needs this count. A count is not classified content.
  app.get("/v1/estab/files/held-count", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, [...READER_ROLES, "estab_division_admin"]);
    const { officerId } = z.object({ officerId: z.string().uuid() }).parse(req.query);
    // B25: a caller admitted ONLY as a division admin sees counts for their own division(s) alone.
    if (!READER_ROLES.some((r) => ctx.roles.includes(r))) await assertMayHandOverFrom(ctx, officerId);
    const counts = await queries.countFilesByHolder(ctx.tenantId, officerId);
    return reply.send({ officerId, count: counts.live, movableCount: counts.movable });
  });

  app.get("/v1/estab/files", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = listQuerySchema.parse(req.query);
    const all = await queries.listFiles(ctx.tenantId, q.limit);
    const files = await withinClearance(ctx, all);
    return reply.send({ data: files, pagination: { hasMore: all.length === q.limit, pageSize: q.limit } });
  });

  // GAP-ESTAB-WORKSPACE-03: expose which classifications the authenticated
  // actor may open a file at, so the UI can offer only those (defence in depth
  // on top of the server-side gate on create/open-file). When the tenant has
  // not adopted the operator/clearance model yet, all levels are allowed
  // (greenfield), matching isAccessAllowed's behaviour.
  app.get("/v1/estab/files/classifications", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const adopted = await tenantHasOperators(ctx.tenantId);
    const rank = adopted ? await clearanceRankFor(ctx.tenantId, ctx.actorId) : 4;
    const allowed = Object.entries(CLASSIFICATION_RANK)
      .filter(([, need]) => need <= Math.max(rank, 1))
      .map(([name]) => name)
      .filter((name) => roleMayAccessClassification(ctx.roles, name));
    return reply.send({ allowed, clearanceRank: rank, adopted });
  });

  // CSMOP full-text search — by subject / file number / department / note-sheet content.
  app.get("/v1/estab/files/search", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { q, limit } = fileSearchQuery.parse(req.query);
    const hits = await withinClearance(ctx, await queries.searchFiles(ctx.tenantId, q, limit));
    return reply.send({ data: hits, query: q });
  });

  // CSMOP one-subject-one-file — warn if an open file already has this subject (R9).
  app.get("/v1/estab/files/duplicate-check", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { subject, limit } = duplicateCheckQuery.parse(req.query);
    const matches = await queries.findSimilarOpenFiles(ctx.tenantId, subject, limit, !mayViewClassified(ctx));
    return reply.send({ data: matches, duplicate: matches.length > 0 });
  });

  app.get("/v1/estab/inward", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = registerListQuery.parse(req.query);
    const { rows, total } = await queries.listInwardPage(ctx.tenantId, q.limit, { q: q.q, offset: q.offset, hideClassified: !mayViewClassified(ctx) });
    return reply.send({
      data: rows,
      pagination: { hasMore: q.offset + rows.length < total, pageSize: q.limit, offset: q.offset, total },
    });
  });

  app.get("/v1/estab/dak", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = listQuerySchema.parse(req.query);
    const rows = await queries.listInward(ctx.tenantId, q.limit, { hideClassified: !mayViewClassified(ctx) });
    return reply.send({ data: rows, meta: { page: 1, pageSize: q.limit, total: rows.length } });
  });

  app.get("/v1/estab/notings", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = listQuerySchema.parse(req.query);
    const rows = await queries.listNotings(ctx.tenantId, q.limit, !mayViewClassified(ctx));
    return reply.send({ data: rows, meta: { page: 1, pageSize: q.limit, total: rows.length } });
  });

  app.get("/v1/estab/dispatch", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = registerListQuery.parse(req.query);
    const { rows, total } = await queries.listDispatchPage(ctx.tenantId, q.limit, { q: q.q, offset: q.offset });
    return reply.send({
      data: rows,
      pagination: { hasMore: q.offset + rows.length < total, pageSize: q.limit, offset: q.offset, total },
    });
  });

  app.get("/v1/estab/files/:id/movements", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "movements_denied_role");
    const movements = await queries.listFileMovements(ctx.tenantId, id);
    return reply.send({ data: movements });
  });

  // GAP-ESTAB-FILES-DETAIL-02: resolve a presigned-download handle for a file
  // attachment. Enforces the SAME classification access control as reading the
  // file itself (isAccessAllowed), audits the access (attachment.downloaded),
  // and returns the storage key the client exchanges for a short-lived
  // presigned GET at the shared uploads endpoint. We do NOT embed the raw key
  // in the file-detail payload (data minimisation) — it is only released here,
  // behind this per-attachment access + audit gate.
  app.get("/v1/estab/files/:id/attachments/:attId/download", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { id } = idParam.parse(req.params);
    const { attId } = z.object({ attId: z.string().uuid() }).parse(req.params);

    const file = await queries.getFileDetail(ctx.tenantId, id);
    if (!file) throw new HttpError(404, "NOT_FOUND", "file not found");
    await assertRoleMayAccess(ctx, file.classification, "attachment_download_denied_role", attId);
    if (!(await isAccessAllowed(ctx.tenantId, ctx.actorId, file.classification))) {
      await publishFileAccessAudit(ctx, {
        action: "attachment_download_denied_clearance",
        resourceType: "file_attachment",
        resourceId: attId,
        outcome: "denied",
        classification: file.classification,
      });
      throw new HttpError(403, "FORBIDDEN", "insufficient security clearance for this file's classification");
    }

    const att = await queries.getAttachmentForDownload(ctx.tenantId, id, attId);
    if (!att) throw new HttpError(404, "NOT_FOUND", "attachment not found");
    if (!att.storageRef) throw new HttpError(409, "NO_CONTENT_REF", "this attachment has no downloadable content");

    await publishFileAccessAudit(ctx, {
      action: "attachment_downloaded",
      resourceType: "file_attachment",
      resourceId: attId,
      outcome: "success",
      classification: file.classification,
    });

    // The client exchanges this key for a short-lived presigned GET at the
    // shared uploads endpoint (tenant-prefix-scoped there).
    return reply.send({ key: att.storageRef, fileName: att.fileName, fileType: att.fileType });
  });

  app.post("/v1/estab/files/:id/attachments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ESTAB_ROLES);
    const { id } = idParam.parse(req.params);
    await assertFileClassAccess(ctx, id, "attachment_add_denied_role");
    const body = addAttachmentBody.parse(req.body);
    await assertFileExists(ctx.tenantId, id);
    // EST-D2: a closed / archived file takes no attachments either (same 409 as noting / sign / move).
    await assertFileWritable(ctx.tenantId, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.addAttachment(ctx, id, body));
  });

  app.get("/v1/estab/files/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { id } = idParam.parse(req.params);
    const file = await queries.getFileDetail(ctx.tenantId, id);
    if (!file) throw new HttpError(404, "NOT_FOUND", "file not found");
    await assertRoleMayAccess(ctx, file.classification, "access_denied_role", id);
    // CSMOP classification-based access control: deny if the officer's clearance
    // is below the file's classification (once the tenant adopts the operator
    // model). The denial itself is audited.
    if (!(await isAccessAllowed(ctx.tenantId, ctx.actorId, file.classification))) {
      await publishFileAccessAudit(ctx, {
        action: "access_denied_clearance",
        resourceType: "file",
        resourceId: id,
        outcome: "denied",
        classification: file.classification,
      });
      throw new HttpError(403, "FORBIDDEN", "insufficient security clearance for this file's classification");
    }
    if (isTopSecret(file.classification)) {
      await publishFileAccessAudit(ctx, {
        action: "read_top_secret",
        resourceType: "file",
        resourceId: id,
        outcome: "success",
        breakGlass: true,
      });
    }
    // B23: what THIS caller may do with the draft / note, so the UI offers only allowed actions.
    const readOnly = isFileReadOnly(await queries.getFileStatus(ctx.tenantId, id));
    const holdsOpenTask = readOnly ? false : await actorHoldsOpenFileTask({ tenantId: ctx.tenantId, actorId: ctx.actorId, roles: ctx.roles, fileId: id });
    const allowedActions = computeAllowedActions({
      notings: await queries.listNotingsForActions(ctx.tenantId, id), actorId: ctx.actorId, readOnly, holdsOpenTask,
    });
    return reply.send({ ...file, allowedActions });
  });

  await app.register(noteSheetPrintRoutes);
}
