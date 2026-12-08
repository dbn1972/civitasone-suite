import { randomUUID } from "node:crypto";
import { SANCTION_REQUIRED_ABOVE_MINOR } from "../../shared/sanction-threshold.js";
import { NonRetryableError, type Queue } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import { assertBudgetSufficient, assertCanDispatch, assertTransitionAllowed, assertDistinctMakerChecker, assertDispatcherDistinctFromCreator, assertPoRejectable, DomainError, PO_APPROVAL_DEFINITION_CODE } from "./domain.js";
import * as vendorRepo from "../vendor/repo.js";
import { isEmpanelmentLapsed, assertNonEmpanelledOrderBasis, DomainError as VendorDomainError } from "../vendor/domain.js";
import * as tenderRepo from "../tender/repo.js";
import * as blacklistRepo from "../vendor-blacklist/repo.js";
import * as indentRepo from "../indent/repo.js";
import { assertIndentApproved, DomainError as IndentDomainError } from "../indent/domain.js";
import { allocateDocNo } from "../../shared/numbering.js";
import { closeWorkflowForRef } from "../../shared/workflow-close.js";
import { notifyMakerOfRefusal } from "../../shared/refusal-notify.js";
import { resolveApprovalMode } from "../po-approval/mode.js";
import { loadMatrixTx } from "../po-approval/repo.js";
import { approvalDecision } from "../po-approval/matrix.js";
import { evaluateLegalGateTx, hasLegalModule } from "../clearance/gate.js";

import { LICENCE_MODULE } from "@civitasone/module-licence";
import { licence } from "../../shared/licence.js";

const AUDIT_TOPIC = "audit.event.record";
const WORKFLOW_CREATE = "workflow.instance.create";
const PO_WORKFLOW_NAME = "Procurement PO Approval";
const FINANCE_URL = process.env.FINANCE_SERVICE_URL ?? "http://localhost:3007";
// Internal service-to-service secret. finance-service's resolveServiceContext
// rejects an x-internal call (401 UNAUTHENTICATED) unless x-service-secret
// matches this AND x-tenant-id is present. Injected via ecosystem env.
const INTERNAL_SERVICE_SECRET = process.env.INTERNAL_SERVICE_SECRET ?? "";

/** Finance service unreachable / errored — distinct from a budget shortfall. */
class FinanceUnavailableError extends Error {
  constructor(message: string) { super(message); this.name = "FinanceUnavailableError"; }
}

/** finance-service has no such sanction for this tenant (404): a permanent answer, not an outage. */
class SanctionNotFoundError extends Error {
  constructor(message: string) { super(message); this.name = "SanctionNotFoundError"; }
}

// PO value above this (Rs 1,000 in paise) must carry a sanctionRef (#14).

async function checkSanctionAvailable(sanctionRef: string, required: bigint, tenantId: string): Promise<void> {
  const sanctionId = sanctionRef.replace(/^.*:/, "");
  // M5: do not call a finance module this tenant did not buy. Not licensed is permanent (DLQ once, like finance's
  // own 4xx); an unverifiable licence is retryable. No-op unless MODULE_LICENCE_CHECK=on and the tenant is in enforce.
  const gate = await licence.check(tenantId, LICENCE_MODULE.finance, "http", "GET finance/sanctions/:id/available");
  if (gate.outcome === "deny") {
    throw new NonRetryableError(`[procurement/po] FINANCE_NOT_LICENSED: finance module is not licensed for this tenant (${gate.reason})`);
  }
  if (gate.outcome === "unavailable") throw new FinanceUnavailableError(`finance licence could not be verified: ${gate.reason}`);
  let res: Response;
  try {
    res = await fetch(`${FINANCE_URL}/v1/finance/sanctions/${sanctionId}/available`, {
      // finance-call header fix: an internal call MUST carry x-internal +
      // x-service-secret + x-tenant-id or finance returns 401 (and never posts
      // under the wrong tenant). x-tenant-id scopes the sanction lookup.
      headers: {
        "x-internal": "1",
        "x-service-secret": INTERNAL_SERVICE_SECRET,
        "x-tenant-id": tenantId,
      },
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    // Network error / timeout → retryable finance-unavailable, NOT budget-exceeded.
    throw new FinanceUnavailableError(`finance-service unreachable: ${String(err)}`);
  }
  if (!res.ok) {
    // UAT b24: a 4xx is finance's final answer about THIS request; retrying the same request cannot change it.
    // 404 = the sanction does not exist for the tenant (the maker is told, like every other rejection); any other
    // 4xx (bad id, 401/403 service credentials) is permanent too and goes to the DLQ once, not five times.
    // 408/429 and 5xx stay retryable.
    if (res.status === 404) throw new SanctionNotFoundError(`sanction ${sanctionId} not found for tenant`);
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
      throw new NonRetryableError(`[procurement/po] FINANCE_REFUSED: finance-service sanctions check answered ${res.status} for sanction ${sanctionId}`);
    }
    throw new FinanceUnavailableError(`finance-service sanctions check failed: ${res.status}`);
  }
  const data = await res.json() as { available: string };
  // Throws DomainError("BUDGET_EXCEEDED") only when funds are genuinely insufficient.
  assertBudgetSufficient(BigInt(data.available), required);
}

const REF_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * CRITICAL FIX: a purchase order (poCreate) or GeM award (gemOrderCreate) was
 * previously written with NO check against the indent it references at
 * all — indentRef was a completely unvalidated opaque string, with no
 * lookup, no check against the indent's approved total_minor, and no
 * tracking of how much of an indent had already been consumed by prior
 * POs. Confirmed live: a Rs 900 PO succeeded against a Rs 500 *approved*
 * indent, and two simultaneous PO-creation requests against one fresh
 * Rs 900 indent both succeeded (Rs 1,800 committed against a Rs 900
 * ceiling).
 *
 * This reserves budget atomically via indentRepo.addIndentCommittedGuarded
 * (a single guarded UPDATE — see its doc comment in indent/repo.ts for why
 * that alone closes the concurrent-double-spend race with no separate
 * SELECT ... FOR UPDATE step) and MUST be called from inside the same
 * db.transaction() that will insert the PO row, so the reservation and the
 * PO write commit or roll back together. Zero-tolerance hard block: this
 * platform's GFR library (gfr/mode-bands.ts) governs procurement-MODE
 * selection by value band only and has no documented overrun-percentage
 * exception for a PO against its indent, so headroom is enforced at exactly
 * 100% — mirroring finance-service's own removal of a soft "enforce" bypass
 * on its analogous chk_allocation_no_overcommit guard.
 *
 * Returns null on success (budget reserved). On failure, returns the
 * {code, reason} to emit on EVENTS.poBudgetExceeded. The guarded UPDATE
 * above is the sole atomic gate; the lookup below only determines *why* it
 * failed (not found / not approved / insufficient headroom) for a clear,
 * specific error — it cannot itself be raced into a false "success" because
 * the reservation has already definitively failed by the time it runs.
 */
async function reserveIndentBudget(
  tx: any,
  indentRef: string,
  tenantId: string,
  requiredMinor: bigint,
): Promise<{ code: string; reason: string } | null> {
  const indentId = indentRef.replace(/^.*:/, "");
  const validId = REF_UUID_RE.test(indentId);
  const reserved = validId && (await indentRepo.addIndentCommittedGuarded(tx, indentId, tenantId, requiredMinor));
  if (reserved) return null;

  const indent = validId ? await indentRepo.findIndentByIdTx(tx, indentId) : null;
  if (!indent || indent.tenantId !== tenantId) {
    return { code: "INDENT_NOT_FOUND", reason: `indent referenced by '${indentRef}' was not found for this tenant` };
  }
  try {
    assertIndentApproved(indent.status ?? "draft");
  } catch (err) {
    if (err instanceof IndentDomainError) return { code: err.code, reason: err.message };
    throw err;
  }
  // Status is approved but the guard still failed -> insufficient headroom.
  const remaining = indent.totalMinor - indent.committedMinor;
  return {
    code: "INDENT_BUDGET_EXCEEDED",
    reason: `PO value ${requiredMinor} paise exceeds indent ${indent.indentNo}'s remaining approved amount ${remaining} paise (total=${indent.totalMinor}, already committed=${indent.committedMinor})`,
  };
}

export function registerPoConsumers(queue: Queue): void {
  queue.subscribe(COMMANDS.poCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; poNo: string; vendorId: string; indentRef: string;
      sanctionRef?: string; rateContractRef?: string; legalReviewId?: string; deliveryDate?: string;
      tenderId?: string; gemOrderRef?: string;
      items: Array<{ itemCode: string; description: string; quantity: number; unit: string; unitPriceMinor: string | number; itemType?: string; gstRateBp?: number; hsnSac?: string }>;
    };
    const totalMinor = p.items.reduce((s, i) => s + BigInt(i.unitPriceMinor) * BigInt(i.quantity), 0n);
    // M10: a tenant without Finance (local approval mode) is not asked for a sanction and finance-service is never called.
    const localApproval = (await resolveApprovalMode(p.tenantId)) === "local";

    // #14: non-trivial PO value MUST carry a sanctionRef. Missing → reject (not a
    // budget shortfall) and do not write a PO.
    if (!p.sanctionRef && totalMinor > SANCTION_REQUIRED_ABOVE_MINOR && !localApproval) {
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        await enqueue(tx, {
          topic: EVENTS.poBudgetExceeded, eventType: EVENTS.poBudgetExceeded,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { poId: p.id, poNo: p.poNo, totalMinor: totalMinor.toString(), reason: "SANCTION_REF_REQUIRED", code: "SANCTION_REF_REQUIRED" },
        });
        await audit(tx, msg, "rejected_no_sanction", "po", p.id);
      });
      return;
    }

    // Budget check: call finance-service BEFORE any DB write (no DB call inside txn)
    if (p.sanctionRef && !localApproval) {
      try {
        await checkSanctionAvailable(p.sanctionRef, totalMinor, p.tenantId);
      } catch (err) {
        if (err instanceof FinanceUnavailableError) {
          // #14: finance unreachable is RETRYABLE — rethrow so the queue redelivers.
          // Do NOT misreport this as a budget shortfall and do NOT write a PO.
          throw err;
        }
        if (err instanceof NonRetryableError) throw err;
        const notFound = err instanceof SanctionNotFoundError;
        // Genuine budget shortfall (DomainError BUDGET_EXCEEDED), or an unknown sanction → emit + drop PO.
        await db.transaction(async (tx) => {
          if (!(await markProcessed(tx, msg.messageId))) return;
          await enqueue(tx, {
            topic: EVENTS.poBudgetExceeded, eventType: EVENTS.poBudgetExceeded,
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: { poId: p.id, poNo: p.poNo, sanctionRef: p.sanctionRef, totalMinor: totalMinor.toString(), reason: String(err), code: notFound ? "SANCTION_NOT_FOUND" : "BUDGET_EXCEEDED" },
          });
          await audit(tx, msg, notFound ? "rejected_sanction_not_found" : "rejected_budget_exceeded", "po", p.id);
        });
        return;
      }
    }

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // Blacklist gate re-checked INSIDE the txn against the persisted store
      // (tenant-scoped). Reject the PO for a blacklisted vendor — no PO written.
      const vendorTx = await vendorRepo.findVendorByIdTx(tx, p.vendorId, p.tenantId);
      const blacklisted =
        (await blacklistRepo.isBlacklistedTx(tx, p.tenantId, p.vendorId)) ||
        // R17: a CVC/government-wide debarment of this firm's PAN blocks it in
        // every tenant, not only the one that recorded it.
        (await blacklistRepo.isCentrallyDebarredTx(tx, vendorTx?.pan)) ||
        (vendorTx?.vendorType === "blacklisted");
      if (blacklisted) {
        await enqueue(tx, {
          topic: EVENTS.poVendorBlacklisted, eventType: EVENTS.poVendorBlacklisted,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            poId: p.id, poNo: p.poNo, vendorId: p.vendorId,
            reason: vendorTx?.blacklistReason ?? "vendor is blacklisted (CVC order)",
          },
        });
        await audit(tx, msg, "rejected_blacklisted", "po", p.id);
        return;
      }

      // GAP-PROCUREMENT-EMPANELMENT-05 - lapsed empanelment re-checked in-txn
      // (the route pre-check is not atomic with this write).
      const empRows = await vendorRepo.findEmpanelmentsByVendorTx(tx, p.vendorId, p.tenantId);
      if (isEmpanelmentLapsed(empRows, new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10))) {
        await audit(tx, msg, "rejected_empanelment_expired", "po", p.id);
        return;
      }
      // D4c #28: no empanelment record -> only with an awarded-tender / GeM basis.
      try {
        assertNonEmpanelledOrderBasis(empRows, {
          tenderAwardedToVendor: empRows.length === 0 && p.tenderId
            ? await tenderRepo.isTenderAwardedToVendorTx(tx, p.tenantId, p.tenderId, p.vendorId)
            : false,
          gemOrderRef: p.gemOrderRef,
        });
      } catch (err) {
        if (err instanceof VendorDomainError) {
          await audit(tx, msg, "rejected_vendor_not_empanelled", "po", p.id);
          return;
        }
        throw err;
      }

      // CRITICAL FIX: reserve indent budget atomically BEFORE allocating a PO
      // number or writing the PO row — see reserveIndentBudget's doc comment.
      // A PO rejected for indent-budget reasons never consumes a PO number,
      // mirroring the blacklist gate's own guarantee above.
      const indentRejection = await reserveIndentBudget(tx, p.indentRef, p.tenantId, totalMinor);
      if (indentRejection) {
        await enqueue(tx, {
          topic: EVENTS.poBudgetExceeded, eventType: EVENTS.poBudgetExceeded,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            poId: p.id, poNo: p.poNo, indentRef: p.indentRef, totalMinor: totalMinor.toString(),
            reason: indentRejection.reason, code: indentRejection.code,
          },
        });
        await audit(tx, msg, "rejected_indent_budget_exceeded", "po", p.id);
        return;
      }

      // Gapless server-generated PO number (#12) — allocated only after the
      // blacklist and indent-budget gates pass, so a rejected PO never
      // consumes a number.
      const poNo = await allocateDocNo(tx, p.tenantId, "po");
      await repo.insertPo(tx, {
        id: p.id, tenantId: p.tenantId, poNo, vendorId: p.vendorId,
        indentRef: p.indentRef, sanctionRef: p.sanctionRef ?? null,
        rateContractRef: p.rateContractRef ?? null, legalReviewId: p.legalReviewId ?? null, gemOrderNo: null,
        tenderId: p.tenderId ?? null, gemOrderRef: p.gemOrderRef?.trim() || null,
        orderType: (p as { orderType?: string }).orderType ?? "supply",
        totalMinor, currency: "INR", status: "draft",
        deliveryDate: p.deliveryDate ?? null, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      const itemRows = p.items.map((i) => ({
        id: randomUUID(), poId: p.id, tenantId: p.tenantId,
        itemCode: i.itemCode, description: i.description, quantity: i.quantity,
        unit: i.unit, unitPriceMinor: BigInt(i.unitPriceMinor), currency: "INR" as const,
        itemType: i.itemType ?? "consumable",
        gstRateBp: i.gstRateBp ?? null, hsnSac: i.hsnSac ?? null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      }));
      await repo.insertPoItems(tx, itemRows);
      // M10: local approval mode has no workflow task: the PO waits in draft for PATCH /pos/:id/approve under the matrix.
      if (!localApproval) {
      const wfId = randomUUID();
      await enqueue(tx, {
        topic: WORKFLOW_CREATE, eventType: WORKFLOW_CREATE,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          id: wfId,
          tenantId: msg.tenantId,
          name: `${PO_WORKFLOW_NAME} — ${poNo}`,
          status: "active",
          definitionCode: PO_APPROVAL_DEFINITION_CODE,
          initialTaskName: "Procurement Head Approval",
          version: 1,
          refType: "procurement_po",
          refId: p.id,
        },
      });
      }
      await audit(tx, msg, "create", "po", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "po", p.id));
  });

  queue.subscribe(COMMANDS.poApprove, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; localApproval?: { reason?: string; approverRoles: string[] } };
    // M10: a local approval (PATCH /pos/:id/approve, tenant without Finance) is re-checked here: the mode, and the
    // threshold matrix for the PO's value. An approval from the workflow task carries no such marker: unchanged.
    const local = p.localApproval;
    const approvalMode = await resolveApprovalMode(p.tenantId);
    const tenantHasLegal = await hasLegalModule(p.tenantId); // DEF-32: asked outside the transaction (may call admin-service)
    if (local && approvalMode !== "local") {
      throw new NonRetryableError("LOCAL_APPROVAL_NOT_ENABLED: this tenant approves purchase orders through the finance-sanction workflow");
    }
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const po = await repo.findPoByIdTx(tx, p.id, p.tenantId);
      if (!po) throw new Error(`po ${p.id} not found`);
      // M10: in a local-approval tenant the threshold matrix is the ONLY approval path. An approval without the local marker
      // (a workflow task raised before the switch, or any other publisher of this topic) carries no roles to check against
      // the matrix, so it is refused: the maker is told, and the PO is approved through PATCH /pos/:id/approve instead.
      if (!local && approvalMode === "local") {
        await enqueue(tx, {
          topic: EVENTS.poApprovalRejected, eventType: EVENTS.poApprovalRejected,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { poId: p.id, poNo: po.poNo, reason: "this tenant approves purchase orders under the approval limits; approve it from the purchase order page", code: "LOCAL_APPROVAL_REQUIRED" },
        });
        await audit(tx, msg, "approval_rejected_local_mode", "po", p.id);
        return;
      }
      // SoD (#9): the approver must differ from the PO creator. Self-approval is
      // rejected — emit a rejection event instead of approving.
      try {
        assertDistinctMakerChecker(po.createdBy, msg.actorId);
      } catch (err) {
        if (err instanceof DomainError && err.code === "SOD_VIOLATION") {
          await enqueue(tx, {
            topic: EVENTS.poApprovalRejected, eventType: EVENTS.poApprovalRejected,
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: { poId: p.id, poNo: po.poNo, reason: err.message, code: err.code },
          });
          await audit(tx, msg, "approval_rejected_sod", "po", p.id);
          return;
        }
        throw err;
      }
      if (local) {
        const matrix = await loadMatrixTx(tx, p.tenantId);
        const decision = approvalDecision(BigInt(po.totalMinor), local.approverRoles ?? [], matrix.bands);
        if (!decision.ok) {
          await enqueue(tx, {
            topic: EVENTS.poApprovalRejected, eventType: EVENTS.poApprovalRejected,
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: { poId: p.id, poNo: po.poNo, reason: `a purchase order of this value must be approved by: ${decision.requiredRoles.join(", ")}`, code: "APPROVAL_LEVEL_INSUFFICIENT" },
          });
          await audit(tx, msg, "approval_rejected_matrix", "po", p.id, { requiredRoles: decision.requiredRoles, totalMinor: String(po.totalMinor) });
          return;
        }
      }
      // DEF-32: a high-value PO is approved only with a cleared legal contract review (see clearance/gate.ts).
      const legalGate = await evaluateLegalGateTx(tx, p.tenantId, tenantHasLegal, { totalMinor: po.totalMinor, legalReviewId: po.legalReviewId });
      if (!legalGate.ok) {
        await enqueue(tx, {
          topic: EVENTS.poApprovalRejected, eventType: EVENTS.poApprovalRejected,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { poId: p.id, poNo: po.poNo, reason: legalGate.reason, code: legalGate.code },
        });
        await audit(tx, msg, "approval_rejected_legal_clearance", "po", p.id, { totalMinor: String(po.totalMinor), legalReviewId: po.legalReviewId ?? null });
        return;
      }
      assertTransitionAllowed(po.status ?? "draft", "approved");
      await repo.updatePoVersioned(tx, p.id, po.version ?? 1, { status: "approved", updatedBy: msg.actorId });
      await enqueue(tx, {
        topic: EVENTS.poApproved, eventType: EVENTS.poApproved,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { poId: p.id, poNo: po.poNo, vendorId: po.vendorId, totalMinor: String(po.totalMinor) },
      });
      if (local) {
        const matrix = await loadMatrixTx(tx, p.tenantId);
        const band = approvalDecision(BigInt(po.totalMinor), local.approverRoles ?? [], matrix.bands).band;
        await audit(tx, msg, "approve", "po", p.id, {
          path: "local", ...(local.reason ? { reason: local.reason } : {}), approverRoles: local.approverRoles,
          band: { upToMinor: band.upToMinor === null ? null : band.upToMinor.toString(), approverRoles: band.approverRoles }, totalMinor: String(po.totalMinor),
        });
      } else {
        await audit(tx, msg, "approve", "po", p.id);
      }
      // F102: a direct approve closes the still-open inbox task.
      await closeWorkflowForRef(tx, msg, "procurement_po", p.id, "approve");
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "po", p.id));
  });

  // F102: reject a PO awaiting approval -> rejected (UAT bundle 22 W2; was cancelled). Reached from the workflow
  // inbox reject (payload { id, tenantId, rejectedBy, reason }) and from
  // PATCH /v1/procurement/pos/:id/reject.
  queue.subscribe(COMMANDS.poReject, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const po = await repo.findPoByIdTx(tx, p.id, p.tenantId);
      if (!po) throw new Error(`po ${p.id} not found`);
      assertPoRejectable(po.status ?? "draft");
      assertTransitionAllowed(po.status ?? "draft", "rejected");
      // Version-locked: a concurrent / duplicate reject conflicts and rolls back,
      // so the release below runs at most once per PO. UAT bundle 22 (W2): "rejected", with the reason.
      await repo.updatePoVersioned(tx, p.id, po.version ?? 1, { status: "rejected", rejectionReason: p.reason ?? null, updatedBy: msg.actorId });
      // F102 review: give the PO's reservation back to its indent (reserved at
      // create by reserveIndentBudget, same transaction, tenant-scoped).
      const indentId = po.indentRef.replace(/^.*:/, "");
      const released = REF_UUID_RE.test(indentId) && BigInt(po.totalMinor) > 0n
        ? await indentRepo.releaseIndentCommittedGuarded(tx, indentId, p.tenantId, BigInt(po.totalMinor))
        : false;
      // No new domain event: nothing consumes one yet (event contract); the
      // audit row and workflow close_by_ref carry the decision.
      await enqueue(tx, {
        topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          service: "procurement", action: "reject", resourceType: "po", resourceId: p.id, outcome: "success",
          metadata: { indentRef: po.indentRef, releasedMinor: released ? String(po.totalMinor) : "0" },
        },
      });
      await closeWorkflowForRef(tx, msg, "procurement_po", p.id, "reject", p.reason);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "po", p.id));
  });

  queue.subscribe(COMMANDS.poDispatch, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; mode?: string; expectedDelivery?: string; notes?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const po = await repo.findPoByIdTx(tx, p.id, p.tenantId);
      if (!po) throw new Error(`po ${p.id} not found`);
      // SoD (GAP-PROCUREMENT-ORDERS-DETAIL-03): dispatch is an irreversible
      // vendor-facing commitment, so the dispatcher must differ from the PO's
      // creator. Self-dispatch is rejected — emit a rejection event and do NOT
      // transition the PO.
      try {
        assertDispatcherDistinctFromCreator(po.createdBy, msg.actorId);
      } catch (err) {
        if (err instanceof DomainError && err.code === "SOD_VIOLATION") {
          await enqueue(tx, {
            topic: EVENTS.poDispatchRejected, eventType: EVENTS.poDispatchRejected,
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: { poId: p.id, poNo: po.poNo, reason: err.message, code: err.code },
          });
          await audit(tx, msg, "dispatch_rejected_sod", "po", p.id);
          return;
        }
        throw err;
      }
      assertCanDispatch(po.status ?? "draft");
      // Record the expected delivery date on the PO when the officer supplied
      // one; it is a bare YYYY-MM-DD calendar date (date column).
      const patch: Record<string, unknown> = { status: "dispatched", updatedBy: msg.actorId };
      if (p.expectedDelivery) patch.deliveryDate = p.expectedDelivery;
      await repo.updatePoVersioned(tx, p.id, po.version ?? 1, patch);
      // UI-collected dispatch metadata (how the PO was sent, the officer's note,
      // the expected delivery) is part of the audit record.
      await audit(tx, msg, "dispatch", "po", p.id, {
        mode: p.mode ?? null, notes: p.notes ?? null, expectedDelivery: p.expectedDelivery ?? null,
      });
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "po", p.id));
  });

  // Submit a PO to eOffice for administrative approval — moves it to the
  // pending state while the eFile is under approval. The decision returns on
  // procurement.po.file_decided (see eoffice-consumer) and moves it to
  // approved/cancelled.
  queue.subscribe(COMMANDS.poSubmitApproval, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const po = await repo.findPoByIdTx(tx, p.id, p.tenantId);
      if (!po || po.tenantId !== p.tenantId) return;
      assertTransitionAllowed(po.status ?? "draft", "pending");
      await repo.updatePoVersioned(tx, p.id, po.version ?? 1, { status: "pending", updatedBy: msg.actorId });
      await audit(tx, msg, "submit_for_eoffice_approval", "po", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "po", p.id));
  });

  queue.subscribe(COMMANDS.gemOrderCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; poNo: string; vendorId: string; indentRef: string;
      sanctionRef?: string; gemOrderNo: string; deliveryDate?: string;
      items: Array<{ itemCode: string; description: string; quantity: number; unit: string; unitPriceMinor: string | number; itemType?: string; gstRateBp?: number; hsnSac?: string }>;
    };
    const totalMinor = p.items.reduce((s, i) => s + BigInt(i.unitPriceMinor) * BigInt(i.quantity), 0n);
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // Blacklist gate (#3/#4/#5): reject GeM award for a blacklisted vendor.
      const vendorTx = await vendorRepo.findVendorByIdTx(tx, p.vendorId, p.tenantId);
      const blacklisted =
        (await blacklistRepo.isBlacklistedTx(tx, p.tenantId, p.vendorId)) ||
        // R17: federated CVC debarment by PAN blocks across all tenants.
        (await blacklistRepo.isCentrallyDebarredTx(tx, vendorTx?.pan)) ||
        (vendorTx?.vendorType === "blacklisted");
      if (blacklisted) {
        await enqueue(tx, {
          topic: EVENTS.poVendorBlacklisted, eventType: EVENTS.poVendorBlacklisted,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            poId: p.id, poNo: p.poNo, vendorId: p.vendorId,
            reason: vendorTx?.blacklistReason ?? "vendor is blacklisted (CVC order)",
          },
        });
        await audit(tx, msg, "rejected_blacklisted", "po", p.id);
        return;
      }

      // CRITICAL FIX: GeM awards write into the same procurement_pos table as
      // poCreate and were the identical unguarded bypass — same atomic
      // indent-budget reservation, same reasoning as poCreate above.
      const indentRejection = await reserveIndentBudget(tx, p.indentRef, p.tenantId, totalMinor);
      if (indentRejection) {
        await enqueue(tx, {
          topic: EVENTS.poBudgetExceeded, eventType: EVENTS.poBudgetExceeded,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            poId: p.id, poNo: p.poNo, indentRef: p.indentRef, totalMinor: totalMinor.toString(),
            reason: indentRejection.reason, code: indentRejection.code,
          },
        });
        await audit(tx, msg, "rejected_indent_budget_exceeded", "po", p.id);
        return;
      }

      const poNo = await allocateDocNo(tx, p.tenantId, "po");
      await repo.insertPo(tx, {
        id: p.id, tenantId: p.tenantId, poNo, vendorId: p.vendorId,
        indentRef: p.indentRef, sanctionRef: p.sanctionRef ?? null, rateContractRef: null,
        gemOrderNo: p.gemOrderNo, totalMinor, currency: "INR", status: "gem_placed",
        deliveryDate: p.deliveryDate ?? null, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      const itemRows = p.items.map((i) => ({
        id: randomUUID(), poId: p.id, tenantId: p.tenantId,
        itemCode: i.itemCode, description: i.description, quantity: i.quantity,
        unit: i.unit, unitPriceMinor: BigInt(i.unitPriceMinor), currency: "INR" as const,
        itemType: i.itemType ?? "consumable",
        gstRateBp: i.gstRateBp ?? null, hsnSac: i.hsnSac ?? null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      }));
      await repo.insertPoItems(tx, itemRows);
      await audit(tx, msg, "gem_order", "po", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "po", p.id));
  });
}

async function audit(
  tx: any, msg: any, action: string, resourceType: string, resourceId: string,
  extra?: Record<string, unknown>,
): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "procurement", action, resourceType, resourceId, outcome: "success", ...(extra ? { details: extra } : {}) },
  });
  // UAT T-EDGE TE-04: every worker-side refusal of a PO (rejected_*) is also told to the
  // maker, who was answered 202 and would otherwise never learn it was not saved.
  if (action.startsWith("rejected_")) {
    await notifyMakerOfRefusal(tx, msg, { resourceType, resourceId, action, link: "/procurement/purchase-orders" });
  }
}
