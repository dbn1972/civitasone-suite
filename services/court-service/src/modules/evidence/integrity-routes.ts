import type { FastifyInstance } from "fastify";
import type { RequestContext } from "@civitasone/types";
import { resolveContext, requireRole, HttpError, httpError } from "../../shared/context.js";
import { caseIdParam } from "./validators.js";
import * as repo from "./repo.js";
import * as irepo from "./integrity-repo.js";
import * as cmd from "./integrity-commands.js";
import * as V from "./integrity-validators.js";
import { decideAccess, verifyCustodyChain, type AccessDecision } from "./integrity-domain.js";

const STAFF = ["registrar", "court_admin", "court_clerk", "judge", "super_admin"];
const CUSTODY_WRITE = ["registrar", "court_admin", "court_clerk", "judge", "super_admin"];
const HOLD_ROLES = ["judge", "court_admin", "super_admin"];
const OBJECTION_RAISE = ["advocate", "registrar", "court_admin", "super_admin"];
const OBJECTION_DECIDE = ["judge", "court_admin", "super_admin"];
const VERSION_ROLES = ["registrar", "court_admin", "super_admin"];
const SEAL_ROLES = ["judge", "court_admin", "super_admin"];
const UNSEAL_ROLES = ["judge", "super_admin"];
const DSC_ROLES = ["judge", "court_admin", "registrar", "super_admin"];
const DISPOSE_ROLES = ["court_admin", "super_admin"];
const READ_ROLES = ["registrar", "court_admin", "advocate", "court_clerk", "judge", "super_admin"];

type Row = NonNullable<Awaited<ReturnType<typeof repo.getEvidence>>>;

export function accessFor(ctx: RequestContext, row: Pick<Row, "classification" | "submittedBy" | "redactedVersionNo">): AccessDecision {
  return decideAccess(
    { roles: ctx.roles, actorId: ctx.actorId },
    { classification: row.classification, submittedBy: row.submittedBy, hasRedactedVersion: row.redactedVersionNo != null },
  );
}

/** Public shape of an item: never exposes the raw DSC blob; for a `redacted` view the
 *  storage reference / hash are swapped for the redacted version's. */
export async function present(ctx: RequestContext, row: Row, view: "full" | "redacted") {
  const { dscSignature: _sig, ...rest } = row as Row & { dscSignature?: unknown };
  void _sig;
  if (view === "full") return { ...rest, view };
  const versions = await irepo.listVersions(ctx.tenantId, row.id);
  const red = versions.find((x) => x.versionNo === row.redactedVersionNo);
  return { ...rest, storageRef: red?.storageRef ?? null, contentHash: red?.contentHash ?? null, originalLocation: null, view };
}

export async function integrityRoutes(app: FastifyInstance): Promise<void> {
  // Not 403: a caller who may not view a restricted/sealed exhibit must not learn it exists.
  const denied = (d: AccessDecision) => { void d; return httpError("EVIDENCE_NOT_FOUND", "Evidence not found"); };

  // ── item detail (audited, classification-aware) ──
  app.get("/v1/court/evidence/:id", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const { id } = V.idParam.parse(req.params);
    const row = await repo.getEvidence(ctx.tenantId, id);
    if (!row) throw httpError("EVIDENCE_NOT_FOUND", `Evidence not found: ${id}`);
    const d = accessFor(ctx, row);
    if (!d.allowed) throw denied(d);
    await cmd.recordAccess(ctx, "detail", [id], row.caseId);
    return reply.send(await present(ctx, row, d.view));
  });

  // ── download reference (audited; the bytes themselves are served from storage_ref) ──
  app.get("/v1/court/evidence/:id/download", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const { id } = V.idParam.parse(req.params);
    const row = await repo.getEvidence(ctx.tenantId, id);
    if (!row) throw httpError("EVIDENCE_NOT_FOUND", `Evidence not found: ${id}`);
    const d = accessFor(ctx, row);
    if (!d.allowed) throw denied(d);
    await cmd.recordAccess(ctx, "download", [id], row.caseId);
    const p = await present(ctx, row, d.view);
    return reply.send({ evidenceId: id, storageRef: p.storageRef, contentHash: p.contentHash, view: d.view, versionNo: d.view === "redacted" ? row.redactedVersionNo : row.currentVersionNo });
  });

  // ── case export (audited) ──
  app.get("/v1/court/cases/:id/evidence/export", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, STAFF);
    const { id } = caseIdParam.parse(req.params);
    const rows = await repo.listByCase(ctx.tenantId, id);
    const items: unknown[] = [];
    const ids: string[] = [];
    for (const r of rows) {
      const d = accessFor(ctx, r);
      if (!d.allowed || r.disposedAt) continue;
      ids.push(r.id);
      const p = await present(ctx, r, d.view);
      items.push({ id: r.id, exhibitNumber: r.exhibitNumber, title: r.title, status: r.status, classification: r.classification, storageRef: p.storageRef, contentHash: p.contentHash, view: d.view });
    }
    await cmd.recordAccess(ctx, "export", ids, id);
    return reply.send({ items, count: items.length });
  });

  // ── custody ──
  app.get("/v1/court/evidence/:id/custody", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, STAFF);
    const { id } = V.idParam.parse(req.params);
    const row = await repo.getEvidence(ctx.tenantId, id);
    if (!row) throw httpError("EVIDENCE_NOT_FOUND", `Evidence not found: ${id}`);
    const d = accessFor(ctx, row);
    if (!d.allowed) throw denied(d);
    const items = await irepo.listCustody(ctx.tenantId, id);
    return reply.send({ items, count: items.length });
  });
  app.get("/v1/court/evidence/:id/custody/verify", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, STAFF);
    const { id } = V.idParam.parse(req.params);
    const row = await repo.getEvidence(ctx.tenantId, id);
    if (!row) throw httpError("EVIDENCE_NOT_FOUND", `Evidence not found: ${id}`);
    const d = accessFor(ctx, row);
    if (!d.allowed) throw denied(d);
    const entries = (await irepo.listCustody(ctx.tenantId, id)).map(irepo.toEntry);
    return reply.send({ evidenceId: id, ...verifyCustodyChain(entries) });
  });
  app.post("/v1/court/evidence/:id/custody", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, CUSTODY_WRITE);
    const { id } = V.idParam.parse(req.params);
    return reply.code(202).send(await cmd.recordCustody(ctx, id, V.recordCustodyBody.parse(req.body)));
  });
  app.post("/v1/court/evidence/:id/custody/transfer", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, CUSTODY_WRITE);
    const { id } = V.idParam.parse(req.params);
    return reply.code(202).send(await cmd.transferCustody(ctx, id, V.transferCustodyBody.parse(req.body)));
  });

  // ── legal hold ──
  app.post("/v1/court/evidence/:id/legal-hold", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, HOLD_ROLES);
    const { id } = V.idParam.parse(req.params);
    return reply.code(202).send(await cmd.placeHold(ctx, { evidenceId: id }, V.placeHoldBody.parse(req.body)));
  });
  app.post("/v1/court/cases/:id/evidence-legal-hold", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, HOLD_ROLES);
    const { id } = caseIdParam.parse(req.params);
    return reply.code(202).send(await cmd.placeHold(ctx, { caseId: id }, V.placeHoldBody.parse(req.body)));
  });
  app.get("/v1/court/cases/:id/evidence-legal-holds", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, STAFF);
    const { id } = caseIdParam.parse(req.params);
    const items = await irepo.listHoldsForCase(ctx.tenantId, id);
    return reply.send({ items, count: items.length });
  });
  app.post("/v1/court/evidence-legal-holds/:id/release", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, HOLD_ROLES);
    const { id } = V.holdIdParam.parse(req.params);
    return reply.code(202).send(await cmd.releaseHold(ctx, id, V.releaseHoldBody.parse(req.body)));
  });

  // ── objections ──
  app.post("/v1/court/evidence/:id/objections", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, OBJECTION_RAISE);
    const { id } = V.idParam.parse(req.params);
    return reply.code(202).send(await cmd.raiseObjection(ctx, id, V.raiseObjectionBody.parse(req.body)));
  });
  app.get("/v1/court/evidence/:id/objections", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const { id } = V.idParam.parse(req.params);
    const row = await repo.getEvidence(ctx.tenantId, id);
    if (!row) throw httpError("EVIDENCE_NOT_FOUND", `Evidence not found: ${id}`);
    const d = accessFor(ctx, row);
    if (!d.allowed) throw denied(d);
    const items = await irepo.listObjections(ctx.tenantId, id);
    return reply.send({ items, count: items.length });
  });
  app.patch("/v1/court/evidence-objections/:id/decide", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, OBJECTION_DECIDE);
    const { id } = V.objectionIdParam.parse(req.params);
    return reply.code(202).send(await cmd.decideObjection(ctx, id, V.decideObjectionBody.parse(req.body)));
  });

  // ── versions / redaction ──
  app.post("/v1/court/evidence/:id/versions", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, VERSION_ROLES);
    const { id } = V.idParam.parse(req.params);
    return reply.code(202).send(await cmd.addVersion(ctx, id, V.addVersionBody.parse(req.body)));
  });
  app.get("/v1/court/evidence/:id/versions", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, STAFF);
    const { id } = V.idParam.parse(req.params);
    const row = await repo.getEvidence(ctx.tenantId, id);
    if (!row) throw httpError("EVIDENCE_NOT_FOUND", `Evidence not found: ${id}`);
    const d = accessFor(ctx, row);
    if (!d.allowed || d.view !== "full") throw denied(d.allowed ? { allowed: false, view: "none", reason: "REDACTED_ONLY" } : d);
    const items = await irepo.listVersions(ctx.tenantId, id);
    return reply.send({ items, count: items.length });
  });

  // ── confidentiality ──
  app.post("/v1/court/evidence/:id/seal", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, SEAL_ROLES);
    const { id } = V.idParam.parse(req.params);
    return reply.code(202).send(await cmd.seal(ctx, id, V.sealBody.parse(req.body)));
  });
  app.post("/v1/court/evidence/:id/unseal", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, UNSEAL_ROLES);
    const { id } = V.idParam.parse(req.params);
    return reply.code(202).send(await cmd.unseal(ctx, id, V.sealBody.parse(req.body)));
  });
  app.patch("/v1/court/evidence/:id/classification", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, SEAL_ROLES);
    const { id } = V.idParam.parse(req.params);
    return reply.code(202).send(await cmd.classify(ctx, id, V.classifyBody.parse(req.body)));
  });

  // ── DSC + disposal ──
  app.post("/v1/court/evidence/:id/dsc", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, DSC_ROLES);
    const { id } = V.idParam.parse(req.params);
    return reply.code(202).send(await cmd.signDsc(ctx, id, V.dscBody.parse(req.body)));
  });
  app.post("/v1/court/evidence/:id/dispose", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, DISPOSE_ROLES);
    const { id } = V.idParam.parse(req.params);
    return reply.code(202).send(await cmd.dispose(ctx, id, V.disposeBody.parse(req.body)));
  });
}
