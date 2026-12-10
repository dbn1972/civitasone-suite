import type { FastifyInstance } from "fastify";
import { sendAccepted } from "@civitasone/schemas/validate";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import * as v from "./validators.js";
import * as commands from "./commands.js";
import { getAwardById, getTenderById, countTenders, listTenders, listQuotations, tenderOrPreTenderExists, preTenderReferenceExists, getActiveTenderType, getTenderEstimate, getAwardForWork, awardExistsForWork } from "./repo.js";
import { hasFinalizedTsForWork } from "../approval/repo.js";
import { canDaoFinalizeAward, canDoFinalizeAward, canViewBidDetails, redactQuotation, isSelfApprovalAward, quotationDeviation } from "./domain.js";
import { findContractorById, findContractorByName } from "../contractor/repo.js";
import { paginationSchema } from "../masters/validators.js";

const WRITE_ROLES = ["works_admin", "works_operator", "super_admin", "dao", "do", "sdo"];
const READ_ROLES = ["works_admin", "works_operator", "works_viewer", "super_admin", "dao", "do", "sdo", "section_officer", "estimator"];

export async function tenderRoutes(app: FastifyInstance): Promise<void> {
  // Tenant-wide tender register (paginated) — the FE tenders list page.
  app.get("/v1/works/tenders", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const query = paginationSchema.parse(req.query);
    // GAP-WORKS-TENDERS-06: report the REAL tenant total (not data.length,
    // which caps at pageSize and makes the list + stat cards undercount).
    const [data, total] = await Promise.all([
      listTenders(ctx.tenantId, query.page, query.pageSize),
      countTenders(ctx.tenantId),
    ]);
    return reply.send({ data, meta: { page: query.page, pageSize: query.pageSize, total } });
  });

  // GAP-WORKS-TENDERS-DETAIL-03: single tender read by id, so the FE detail
  // page resolves a tender directly instead of scanning the capped list (a
  // tender ranked beyond the list cap was previously unreachable by URL). A
  // missing id 404s; a bogus-but-valid uuid 404s too.
  app.get("/v1/works/tenders/:tenderId", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { tenderId } = req.params as { tenderId: string };
    const id = v.idParamSchema.parse({ id: tenderId }).id;
    const tender = await getTenderById(ctx.tenantId, id);
    if (!tender) throw new HttpError(404, "NOT_FOUND", "tender not found");
    return reply.send({ data: tender });
  });

  // List quotations for a tender (bid confidentiality enforced for viewers).
  app.get("/v1/works/tenders/:tenderId/quotations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { tenderId } = req.params as { tenderId: string };
    const id = v.idParamSchema.parse({ id: tenderId }).id;
    const rows = await listQuotations(ctx.tenantId, id);
    const showDetails = canViewBidDetails(ctx.roles);
    // D4c #45: deviation % is measured against the work's estimate and, like the bid itself, is not shown to
    // viewers; the quotation the award went to is marked so the page can show the award outcome.
    const tenderInfo = await getTenderEstimate(ctx.tenantId, id);
    const estimateMinor = tenderInfo?.estimateMinor ?? null;
    const award = tenderInfo ? await getAwardForWork(ctx.tenantId, tenderInfo.workId) : null;
    const awardedTo = (q: { contractorId: string | null; contractorName: string }) =>
      !!award && (award.contractorId && q.contractorId
        ? award.contractorId === q.contractorId
        : award.contractorName.trim().toLowerCase() === q.contractorName.trim().toLowerCase());
    const data = rows.map((q) => {
      const normalized = {
        ...q,
        quotedAmountMinor: q.quotedAmountMinor ?? null,
      };
      const deviation = showDetails ? quotationDeviation(normalized, estimateMinor) : null;
      const awardId = awardedTo(q) ? award!.id : null;
      const redacted = redactQuotation(normalized, showDetails);
      return {
        ...redacted,
        quotedAmountMinor: redacted.quotedAmountMinor != null
          ? redacted.quotedAmountMinor.toString()
          : null,
        deviationPercent: deviation,
        awardId,
      };
    });
    return reply.send({ data, meta: { estimateMinor: estimateMinor === null ? null : estimateMinor.toString() } });
  });

  // D4c #45: the award of this tender's work, or {data:null} while the queued award has not arrived. The FE shows
  // "Award pending" and polls this until the result is there (the POST only returns 202).
  app.get("/v1/works/tenders/:tenderId/award", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { tenderId } = req.params as { tenderId: string };
    const id = v.idParamSchema.parse({ id: tenderId }).id;
    const tenderInfo = await getTenderEstimate(ctx.tenantId, id);
    if (!tenderInfo) throw new HttpError(404, "NOT_FOUND", "tender not found");
    const award = await getAwardForWork(ctx.tenantId, tenderInfo.workId);
    if (!award) return reply.send({ data: null });
    return reply.send({
      data: {
        id: award.id,
        workId: award.workId,
        contractorName: award.contractorName,
        agreementNumber: award.agreementNumber,
        acceptedAmountMinor: award.acceptedAmountMinor?.toString() ?? null,
        status: award.status,
      },
    });
  });

  // GAP-WORKS-TENDERS-DETAIL-02: single award read, so the FE detail page can
  // disable DO-finalize until DAO-finalize is done (the server also enforces
  // the order via canDoFinalizeAward — this is defence-in-depth + UX). Read
  // roles only; bid-detail redaction does not apply (an award is not a bid).
  app.get("/v1/works/tenders/award/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = v.idParamSchema.parse(req.params);
    const award = await getAwardById(ctx.tenantId, id);
    if (!award) throw new HttpError(404, "NOT_FOUND", "award not found");
    return reply.send({
      data: {
        id: award.id,
        workId: award.workId,
        contractorId: award.contractorId,
        contractorName: award.contractorName,
        acceptedAmountMinor: award.acceptedAmountMinor?.toString() ?? null,
        status: award.status,
        daoFinalizedAt: award.daoFinalizedAt,
        doFinalizedAt: award.doFinalizedAt,
      },
    });
  });

  // Create pre-tender
  app.post("/v1/works/tenders/pre-tender", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const body = v.createPreTenderSchema.parse(req.body);

    // GAP-WORKS-TENDERS-NEW-06: a tender needs a sanctioned work — the work
    // must carry a finalized technical sanction (which also proves it exists)
    // — and a reference number may not be reused.
    if (!(await hasFinalizedTsForWork(ctx.tenantId, body.workId))) {
      throw new HttpError(422, "TS_REQUIRED", "A pre-tender requires a finalized technical sanction (TS) for this work");
    }
    if (body.referenceNumber && (await preTenderReferenceExists(ctx.tenantId, body.referenceNumber.trim()))) {
      throw new HttpError(409, "DUPLICATE_REFERENCE", "A pre-tender with this reference number already exists");
    }
    // D4c #40: the type is saved by its master record, so it must be an active tender type of this tenant.
    if (body.tenderTypeId && !(await getActiveTenderType(ctx.tenantId, body.tenderTypeId))) {
      throw new HttpError(422, "INVALID_TENDER_TYPE", "The selected tender type does not exist or is no longer active");
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.createPreTenderCommand(ctx, body));
  });

  // Add quotation
  app.post("/v1/works/tenders/quotation", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const body = v.addQuotationSchema.parse(req.body);

    // Bug #4: tenderId must reference an actually-existing tender/pre-tender
    // — previously a quotation could cite a tenderId that never existed.
    const tenderExists = await tenderOrPreTenderExists(ctx.tenantId, body.tenderId);
    if (!tenderExists) {
      throw new HttpError(404, "NOT_FOUND", "tenderId does not reference an existing tender or pre-tender");
    }

    // GAP-WORKS-TENDERS-DETAIL-01: a supplied contractorId must be a real
    // registered contractor matching contractorName (same rule as awards).
    if (body.contractorId) {
      const contractor = await findContractorById(ctx.tenantId, body.contractorId);
      if (!contractor) throw new HttpError(404, "NOT_FOUND", "contractor not found for contractorId");
      if (contractor.name.trim().toLowerCase() !== body.contractorName.trim().toLowerCase()) {
        throw new HttpError(422, "CONTRACTOR_NAME_MISMATCH", "contractorName does not match the registered contractor record for contractorId");
      }
    }

    return sendAccepted(reply, acceptedResponseSchema, await commands.addQuotationCommand(ctx, body));
  });

  // Create award
  app.post("/v1/works/tenders/award", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const body = v.createAwardSchema.parse(req.body);

    // WRK-N1: exactly ONE award per work, refused synchronously here (not left to the async consumer, which would
    // answer 202 and then drop or fail). The consumer + the uq_awards_one_per_work index (migration 0155) back this up
    // against two requests racing past this read.
    if (await awardExistsForWork(ctx.tenantId, body.workId)) {
      throw new HttpError(409, "AWARD_ALREADY_EXISTS", "This work already has an award; a work can be awarded only once");
    }

    // Bug #4: an award must reference a real, registered contractor — the
    // structured entity created via POST /v1/works/contractors, not just a
    // free-text name disconnected from it. Prefer the structured
    // contractorId when supplied (and require it to match contractorName);
    // otherwise require contractorName to match an existing contractor
    // record by name so a caller can't award to a name that was never
    // registered.
    if (body.contractorId) {
      const contractor = await findContractorById(ctx.tenantId, body.contractorId);
      if (!contractor) throw new HttpError(404, "NOT_FOUND", "contractor not found for contractorId");
      if (contractor.name.trim().toLowerCase() !== body.contractorName.trim().toLowerCase()) {
        throw new HttpError(
          422,
          "CONTRACTOR_NAME_MISMATCH",
          "contractorName does not match the registered contractor record for contractorId",
        );
      }
    } else {
      const contractor = await findContractorByName(ctx.tenantId, body.contractorName);
      if (!contractor) {
        throw new HttpError(
          404,
          "CONTRACTOR_NOT_FOUND",
          "No registered contractor matches contractorName — register the contractor first (POST /v1/works/contractors) or pass contractorId",
        );
      }
    }

    return sendAccepted(reply, acceptedResponseSchema, await commands.createAwardCommand(ctx, body));
  });

  // DAO-finalize award (level 1 of two-level agreement finalization)
  app.post("/v1/works/tenders/award/:id/dao-finalize", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ["dao", "works_admin", "super_admin"]);
    const body = v.finalizeAwardSchema.parse({ id: v.idParamSchema.parse(req.params).id });
    const award = await getAwardById(ctx.tenantId, body.id);
    if (!award) throw new HttpError(404, "NOT_FOUND", "award not found");
    const check = canDaoFinalizeAward(award.status);
    if (!check.allowed) throw new HttpError(422, "FINALIZATION_BLOCKED", check.reason!);

    // GAP2-WORKS-TENDERS-04: maker-checker — the DAO finalizer must not be the
    // actor who created the award (a money-bearing record). Self-finalize 422.
    if (isSelfApprovalAward(ctx.actorId, { createdBy: award.createdBy })) {
      throw new HttpError(422, "SELF_APPROVAL_FORBIDDEN", "The creator of an award cannot DAO-finalize it (maker-checker rule)");
    }

    return sendAccepted(reply, acceptedResponseSchema, await commands.daoFinalizeAwardCommand(ctx, body.id));
  });

  // DO-finalize award (level 2 — requires DAO finalization first)
  app.post("/v1/works/tenders/award/:id/do-finalize", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ["do", "works_admin", "super_admin"]);
    const body = v.finalizeAwardSchema.parse({ id: v.idParamSchema.parse(req.params).id });
    const award = await getAwardById(ctx.tenantId, body.id);
    if (!award) throw new HttpError(404, "NOT_FOUND", "award not found");
    const check = canDoFinalizeAward(award.status);
    if (!check.allowed) throw new HttpError(422, "FINALIZATION_BLOCKED", check.reason!);

    // GAP2-WORKS-TENDERS-04: maker-checker — the DO finalizer must differ from
    // BOTH the award creator AND the DAO finalizer (no single actor may drive
    // the whole create→DAO→DO chain). Self-finalize 422.
    if (isSelfApprovalAward(ctx.actorId, { createdBy: award.createdBy }, award.daoFinalizedBy)) {
      throw new HttpError(422, "SELF_APPROVAL_FORBIDDEN", "The DO finalizer must differ from both the award creator and the DAO finalizer (maker-checker rule)");
    }

    return sendAccepted(reply, acceptedResponseSchema, await commands.doFinalizeAwardCommand(ctx, body.id));
  });
}
