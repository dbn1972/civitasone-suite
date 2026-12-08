/**
 * visitor-service: visit-request HTTP routes.
 *
 * Follows the route → zod validate → publish → 202 CQRS convention
 * (structure.md), matching `modules/blacklist/routes.ts` and
 * `modules/location/routes.ts` exactly in shape.
 *
 * Requirement 1.5: `POST /v1/visitor/visit-requests` runs the blacklist
 * screen (Redis `SISMEMBER` via `screening-store.ts#isBlacklisted`)
 * SYNCHRONOUSLY, before publishing `visitRequestCreate`. A match rejects
 * with 403 `VISITOR_BLACKLISTED` (no reason disclosed to the caller — the
 * blacklist entry's reason/existence is security-sensitive) and does NOT
 * publish anything, so a blocked visitor never even enters the approval
 * queue (Property: a blacklisted identity document never reaches the
 * `pending_approval` state).
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { RequestContext } from "@civitasone/types";
import { hasAnyRole } from "@civitasone/auth";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { db } from "../../shared/db.js";
import { identityDocHash } from "../blacklist/blind-index.js";
import { isBlacklisted } from "../blacklist/screening-store.js";
import { fuzzyScreenName } from "../blacklist/repo.js";
import { assertValidScheduledDate } from "./domain.js";
import { getPolicyNumber, MS_PER_HOUR, MS_PER_DAY } from "../config-registry/policy.js";
import { logConsent } from "../dpdp/consent.js";
import {
  createVisitRequestBody,
  rejectVisitRequestBody,
  listVisitRequestsQuery,
  idParam,
} from "./validators.js";
import * as repo from "./repo.js";
import * as commands from "./commands.js";

// Visit requests carry visitor PII and are visible to the requesting
// host/visitor as well as security/admin staff (Requirement 1.6, 3.1):
// any authenticated employee/host can create and see requests (the
// consumer/DB layer is the source of truth for "own" scoping on list —
// this route-level gate only excludes fully anonymous/unauthenticated
// callers), while security_admin/tenant_admin/super_admin have full
// visibility across the tenant per the blacklist/location module convention.
const READ_ROLES = ["employee", "security_admin", "protocol_officer", "tenant_admin", "super_admin"];
const WRITE_ROLES = ["employee", "security_admin", "protocol_officer", "tenant_admin", "super_admin"];
const APPROVAL_ROLES = ["employee", "security_admin", "protocol_officer", "tenant_admin", "super_admin"];

// SECURITY FIX (VIP privilege escalation): visitorCategory: "vip" is not an
// ordinary field — per domain.ts's DEFAULT_AUTO_APPROVE_CATEGORIES it skips
// the approval queue entirely (resolveInitialStatus -> "approved" straight
// away) and grants vip/domain.ts#resolveVipPrivileges' dedicatedParking +
// fastTrack privileges. WRITE_ROLES deliberately includes the low-privilege
// "employee" role so any host can submit an ORDINARY visit request, but
// granting VIP status is a privileged action and must be held to the same
// standard vip/routes.ts already applies to reading the VIP log
// (VIP_LOG_ALLOWED_ROLES = protocol_officer/security_admin) — extended here
// with the two admin tiers that can already approve/reject any request
// (APPROVAL_ROLES), since setting vip bypasses that exact approval step.
// Deliberately excludes plain "employee": that is precisely the role the
// audit proved could self-declare vip for instant approval.
const VIP_GRANT_ROLES = ["protocol_officer", "security_admin", "tenant_admin", "super_admin"];

// SECURITY FIX (cross-host IDOR, CWE-639): APPROVAL_ROLES/WRITE_ROLES both
// include the generic, broadly-held "employee" role — this module's own
// docstring justifies that breadth for CREATE/LIST visibility only ("any
// authenticated employee/host can create and see requests"), not for
// unscoped approve/reject/cancel of a request some OTHER employee is
// hosting. Previously none of the three handlers below (nor the consumer)
// ever compared the caller to the row's `hostEmployeeId`, so any
// "employee"-role actor in the tenant could approve/reject/cancel any other
// employee's hosted visit request — mirrors the IDOR class the security
// cluster found in the `identity` module (PR #700). The elevated tiers
// (ELEVATED_APPROVAL_ROLES) retain unscoped, tenant-wide authority — they
// already have blanket visibility via READ_ROLES and are the roles this
// module trusts to approve/reject ANY request as part of their normal
// oversight duties (same set already trusted with VIP_GRANT_ROLES above);
// restricting the base "employee" role to its own hosted requests is the
// meaningful boundary here.
const ELEVATED_APPROVAL_ROLES = ["protocol_officer", "security_admin", "tenant_admin", "super_admin"];

/**
 * Throws 403 unless `ctx` holds an elevated role or is the request's own
 * host. Called after the 404 check in approve/reject/cancel so a
 * non-existent id still 404s rather than leaking a 403 first.
 */
function assertOwnsRequest(ctx: RequestContext, row: { hostEmployeeId: string }): void {
  if (hasAnyRole(ctx, ELEVATED_APPROVAL_ROLES)) return;
  if (ctx.actorId !== row.hostEmployeeId) {
    throw new HttpError(
      403,
      "FORBIDDEN",
      "only the visit request's own host (or an elevated role) may perform this action",
    );
  }
}

export async function visitRequestRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/visitor/visit-requests", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const body = createVisitRequestBody.parse(req.body);

    // SECURITY FIX: only an authorized role may set visitorCategory: "vip" on
    // creation — see VIP_GRANT_ROLES above. Any other WRITE_ROLES caller
    // (e.g. plain "employee") is rejected outright rather than silently
    // downgraded, matching this module's existing requireRole/HttpError(403)
    // convention (consistent, auditable behavior instead of a surprising
    // silent field override).
    if (body.visitorCategory === "vip" && !hasAnyRole(ctx, VIP_GRANT_ROLES)) {
      throw new HttpError(
        403,
        "FORBIDDEN",
        `visitorCategory 'vip' requires one of: ${VIP_GRANT_ROLES.join(", ")}`,
      );
    }

    // Fix 6: config-driven schedule-window validation. The lead-time bounds are
    // read from the tenant's `visitor_policy` config (visit_request.min_lead_hours
    // / max_lead_days) on a GUC-scoped tx; unconfigured tenants get the module
    // defaults (1h / 30d), so behavior is unchanged unless a tenant tunes them.
    const scheduledAt = new Date(body.scheduledAt);
    const scheduleBounds = await db.transaction(async (tx) => ({
      minLeadMs: (await getPolicyNumber(tx, ctx.tenantId, "visit_request.min_lead_hours")) * MS_PER_HOUR,
      maxLeadMs: (await getPolicyNumber(tx, ctx.tenantId, "visit_request.max_lead_days")) * MS_PER_DAY,
    }));
    try {
      assertValidScheduledDate(scheduledAt, new Date(), scheduleBounds);
    } catch {
      throw new HttpError(422, "INVALID_SCHEDULED_DATE", "scheduledAt is outside the allowed lead-time window");
    }

    // Requirement 1.5: synchronous blacklist screen BEFORE publish. Only an
    // identity document actually submitted can be screened — no doc ref
    // means nothing to screen against, so it falls through to normal
    // approval routing (screening cannot be bypassed by supplying a doc
    // ref, only by omitting it entirely, same as the DB-level screen).
    if (body.identityDocRef) {
      const hash = identityDocHash(body.identityDocRef, body.identityDocType);
      const blocked = await isBlacklisted(ctx.tenantId, hash);
      if (blocked) {
        // No reason disclosed — do not reveal blacklist details to the caller.
        throw new HttpError(403, "VISITOR_BLACKLISTED", "this visit request cannot be processed");
      }
    }

    // Fix 3: SECOND, non-blocking fuzzy/alias screening layer alongside the exact
    // hard-block above. A near-miss name/alias against an active blacklist/watchlist
    // entry raises a REVIEW flag (never an auto-deny) surfaced to the guard — an
    // exact identity-document match already hard-blocked above. RLS-scoped read.
    let screeningReview = false;
    let screeningReviewNote: string | null = null;
    const fuzzyMatches = await fuzzyScreenName(ctx.tenantId, body.visitorName);
    if (fuzzyMatches.length > 0) {
      const top = fuzzyMatches[0]!;
      screeningReview = true;
      screeningReviewNote = `possible ${top.list} alias match (similarity ${top.similarity.toFixed(2)})`;
    }

    // Requirement 18.1: capture explicit consent before any PII write.
    // The visitor implicitly consents by submitting the form; we log which
    // data fields are collected and the stated purposes.
    // DEF-13: visitor_ref is an OPAQUE reference (the visit-request id minted here and passed to the
    // create command), never the visitor phone — consent_log is append-only and must hold no PII.
    const visitRequestId = randomUUID();
    await db.transaction((tx) => logConsent(
      tx,
      ctx.tenantId,
      visitRequestId,
      "visit_management,security,emergency_contact",
      ["name", "phone", "email", "identity_doc"].filter((f) => {
        if (f === "email") return body.visitorEmail !== undefined;
        if (f === "identity_doc") return body.identityDocRef !== undefined;
        return true;
      }),
    ));

    // zod's `.nullable().optional()` fields carry an explicit `| undefined`
    // arm (exactOptionalPropertyTypes-incompatible with commands.ts's plain
    // optional fields) — rebuild the object omitting any undefined-valued
    // optional keys, matching the convention used in modules/blacklist/routes.ts.
    const accepted = await commands.visitRequestCreate(ctx, {
      id: visitRequestId,
      locationId: body.locationId,
      visitorName: body.visitorName,
      visitorPhone: body.visitorPhone,
      purpose: body.purpose,
      hostEmployeeId: body.hostEmployeeId,
      scheduledAt: body.scheduledAt,
      ...(body.visitorEmail !== undefined ? { visitorEmail: body.visitorEmail } : {}),
      ...(body.passType !== undefined ? { passType: body.passType } : {}),
      ...(body.identityDocType !== undefined ? { identityDocType: body.identityDocType } : {}),
      ...(body.identityDocRef !== undefined ? { identityDocRef: body.identityDocRef } : {}),
      ...(body.visitorCategory !== undefined ? { visitorCategory: body.visitorCategory } : {}),
      ...(body.source !== undefined ? { source: body.source } : {}),
      ...(body.permittedAreas !== undefined ? { permittedAreas: body.permittedAreas } : {}),
      screeningReview,
      ...(screeningReviewNote !== null ? { screeningReviewNote } : {}),
    });
    // Surface the REVIEW flag to the caller/guard console alongside the ack.
    return reply.code(202).send({ data: { ...accepted, screeningReview, screeningReviewNote } });
  });

  app.get("/v1/visitor/visit-requests", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const query = listVisitRequestsQuery.parse(req.query);
    // SECURITY FIX (GAP2-VISITOR-VISIT-REQUESTS-01, PII over-exposure on list):
    // READ_ROLES includes the broadly-held base "employee" role so any host can
    // see the requests they host, but the LIST read was previously unscoped —
    // a plain employee could enumerate every visitor's name + phone + email for
    // every host in the tenant. Mirror assertOwnsRequest's elevated-role check:
    // callers lacking ELEVATED_APPROVAL_ROLES are forced to their own hosted
    // requests (filter.hostEmployeeId = ctx.actorId), and the list projection
    // (repo.listVisitRequests) returns a reduced view WITHOUT raw
    // visitorPhone/visitorEmail. Full contact detail is only returned by the
    // owner/elevated detail read (GET …/:id), which already logs PII access.
    const scopedFilter = hasAnyRole(ctx, ELEVATED_APPROVAL_ROLES)
      ? query
      : { ...query, hostEmployeeId: ctx.actorId };
    const { rows, hasMore } = await repo.listVisitRequests(ctx.tenantId, scopedFilter, { actorId: ctx.actorId, correlationId: ctx.correlationId });
    return reply.send({ data: rows, meta: { limit: query.limit, offset: query.offset, hasMore } });
  });

  app.get("/v1/visitor/visit-requests/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const row = await repo.getVisitRequestById(ctx.tenantId, id, { actorId: ctx.actorId, correlationId: ctx.correlationId });
    if (!row) throw new HttpError(404, "NOT_FOUND", "visit request not found");
    return reply.send({ data: row });
  });

  app.post("/v1/visitor/visit-requests/:id/approve", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, APPROVAL_ROLES);
    const { id } = idParam.parse(req.params);
    const row = await repo.getVisitRequestById(ctx.tenantId, id);
    if (!row) throw new HttpError(404, "NOT_FOUND", "visit request not found");
    assertOwnsRequest(ctx, row);
    const accepted = await commands.visitRequestApprove(ctx, { requestId: id });
    return reply.code(202).send({ data: accepted });
  });

  app.post("/v1/visitor/visit-requests/:id/reject", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, APPROVAL_ROLES);
    const { id } = idParam.parse(req.params);
    const row = await repo.getVisitRequestById(ctx.tenantId, id);
    if (!row) throw new HttpError(404, "NOT_FOUND", "visit request not found");
    assertOwnsRequest(ctx, row);
    const body = rejectVisitRequestBody.parse(req.body);
    const accepted = await commands.visitRequestReject(ctx, { requestId: id, reason: body.reason });
    return reply.code(202).send({ data: accepted });
  });

  // DELETE = soft-delete/cancel via command (CivitasOne convention — never
  // hard-delete), not a synchronous hard-delete of the row.
  app.delete("/v1/visitor/visit-requests/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    const row = await repo.getVisitRequestById(ctx.tenantId, id);
    if (!row) throw new HttpError(404, "NOT_FOUND", "visit request not found");
    assertOwnsRequest(ctx, row);
    const accepted = await commands.visitRequestCancel(ctx, { requestId: id });
    return reply.code(202).send({ data: accepted });
  });


  // GET /v1/visitor/hosts — list of employee IDs who have hosted visits (P1-3)
  // Backs the host-lookup autocomplete on the visitor pre-registration form.
  // Returns opaque UUIDs only — the caller resolves names from the employee
  // directory service (no PII stored in the visitor DB for host profiles).
  app.get("/v1/visitor/hosts", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const hostIds = await repo.listDistinctHosts(ctx.tenantId);
    return reply.send({ data: hostIds.map((hostEmployeeId) => ({ hostEmployeeId })) });
  });

}