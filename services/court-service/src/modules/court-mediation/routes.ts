import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { resolveContext, requireRole, HttpError, httpError } from "../../shared/context.js";
import { decryptPii } from "../../shared/pii-crypto.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import {
  idParam, sessionParam, caseParam, referBody, assignMediatorBody, consentBody, recordSessionBody, updateSessionBody,
  addNoteBody, settleBody, failBody, versionBody,
} from "./validators.js";
import { decideNotesAccess, NOTE_READ_ROLES, NOTE_WRITE_ROLES } from "./domain.js";

// Non-confidential mediation record (status, consents, sessions, outcome): the bench needs these to manage the case.
const READ_ROLES = ["judge", "registrar", "court_admin", "court_clerk", "mediator", "super_admin"];
const REFER_ROLES = ["judge", "registrar", "court_admin", "super_admin"];
const REGISTRY_ROLES = ["registrar", "court_admin", "super_admin"];
const PROCESS_ROLES = ["mediator", "registrar", "court_admin", "court_clerk", "super_admin"];
const OUTCOME_ROLES = ["mediator", "registrar", "court_admin", "super_admin"];

/** Money is BigInt paise: serialise to a decimal string for the wire (JSON cannot carry BigInt). */
function present(m: repo.MediationRow) {
  return { ...m, settlementAmountMinor: m.settlementAmountMinor === null ? null : m.settlementAmountMinor.toString() };
}

export async function courtMediationRoutes(app: FastifyInstance): Promise<void> {
  // ── Referral ──
  app.post("/v1/court/cases/:id/mediations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REFER_ROLES);
    const { id } = caseParam.parse(req.params);
    return reply.code(202).send(await commands.referMediation(ctx, id, referBody.parse(req.body)));
  });
  app.get("/v1/court/cases/:id/mediations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = caseParam.parse(req.params);
    const items = (await repo.listMediationsByCase(ctx.tenantId, id)).map(present);
    return reply.send({ items, count: items.length });
  });

  // ── Detail (consents + sessions; NEVER notes, not even a count) ──
  app.get("/v1/court/mediations/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const m = await repo.getMediation(ctx.tenantId, id);
    if (!m) throw httpError("MEDIATION_NOT_FOUND", `Mediation not found: ${id}`);
    const [consents, sessions] = await Promise.all([repo.listConsents(ctx.tenantId, id), repo.listSessions(ctx.tenantId, id)]);
    return reply.send({ mediation: present(m), consents, sessions });
  });

  // ── Lifecycle ──
  app.post("/v1/court/mediations/:id/mediator", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REGISTRY_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.assignMediator(ctx, id, assignMediatorBody.parse(req.body)));
  });
  app.post("/v1/court/mediations/:id/consents", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PROCESS_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.recordConsent(ctx, id, consentBody.parse(req.body)));
  });
  app.post("/v1/court/mediations/:id/sessions", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PROCESS_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.recordSession(ctx, id, recordSessionBody.parse(req.body)));
  });
  app.patch("/v1/court/mediations/:id/sessions/:sessionId", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PROCESS_ROLES);
    const { id, sessionId } = sessionParam.parse(req.params);
    return reply.code(202).send(await commands.updateSession(ctx, id, sessionId, updateSessionBody.parse(req.body)));
  });
  app.post("/v1/court/mediations/:id/settle", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, OUTCOME_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.settle(ctx, id, settleBody.parse(req.body)));
  });
  app.post("/v1/court/mediations/:id/fail", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, OUTCOME_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.fail(ctx, id, failBody.parse(req.body)));
  });
  app.post("/v1/court/mediations/:id/return-to-court", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REGISTRY_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.returnToCourt(ctx, id, versionBody.parse(req.body)));
  });
  app.post("/v1/court/mediations/:id/compromise-reference", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REGISTRY_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.referCompromise(ctx, id, versionBody.parse(req.body)));
  });

  // ══ CONFIDENTIAL NOTES (mediation privilege, §29/§40) ══════════════════════════════════════════════
  // Two independent layers, both application-level (RLS still isolates tenants underneath):
  //   1. requireRole against the NARROW note role set — judge / registrar / court_clerk / court_admin /
  //      super_admin are not in it, so they get 403 before the mediation is even loaded.
  //   2. decideNotesAccess — explicit judge deny (beats a co-held `mediator` role); only the mediator
  //      ASSIGNED to THIS mediation reads all notes; a party's principal reads only shared notes.
  app.post("/v1/court/mediations/:id/notes", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, [...NOTE_WRITE_ROLES]);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.addNote(ctx, id, addNoteBody.parse(req.body)));
  });
  app.get("/v1/court/mediations/:id/notes", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, [...NOTE_READ_ROLES]);
    const { id } = idParam.parse(req.params);
    const m = await repo.getMediation(ctx.tenantId, id);
    if (!m) throw httpError("MEDIATION_NOT_FOUND", `Mediation not found: ${id}`);
    const consents = await repo.listConsents(ctx.tenantId, id);
    const access = decideNotesAccess(ctx, { mediatorActorId: m.mediatorActorId },
      consents.flatMap((c) => (c.partyActorId ? [c.partyActorId] : [])));
    if (!access.allowed) {
      throw httpError("MEDIATION_NOTES_FORBIDDEN", "mediation notes are confidential to the mediation process");
    }
    const rows = await repo.listNotes(ctx.tenantId, id, { sharedOnly: access.scope === "shared_only" });
    await commands.auditNotesRead(ctx, id, access.scope, rows.length);
    const items = rows.map((n) => ({
      id: n.id, mediationId: n.mediationId, sessionId: n.sessionId, visibility: n.visibility,
      authorActorId: n.authorActorId, body: decryptPii(n.bodyEnc), createdAt: n.createdAt,
    }));
    return reply.header("cache-control", "no-store").send({ items, count: items.length, scope: access.scope });
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_FAILED", message: "Invalid request", details: err.issues } });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    _req.log.error({ err }, "court-mediation route error");
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });
}
