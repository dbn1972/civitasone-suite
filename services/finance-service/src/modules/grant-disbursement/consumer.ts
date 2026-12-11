/**
 * PRJ-08 -- grant releases reach the General Ledger.
 *
 * finance.payment.eft.initiate (grant-service) only writes a PFMS batch; the cash leaving the treasury had no journal.
 * finance emits finance.payment.made (outcome success, carrying disbursementId) only AFTER the bank file was actually handed
 * to the PFMS gateway (V4-D-01), so that is the moment this posts -- never at initiation, when the batch is merely pending:
 *
 *   finance.payment.made (grant release) -> Dr Grants-in-Aid Disbursed (5600) / Cr Bank (1100)   journal type payment
 *
 * Payroll releases (payrollRunId) and vendor payments (paymentId, no disbursementId) are ignored here: they post elsewhere.
 *
 * FUND TAG (completes the "fund-tagged payout journal" deferred by #2719): the grant event carries fundId only when the
 * scheme has one. Fund accounting ON for the tenant => both lines are tagged with that fund (none => GENERAL, applied by the
 * GL fund seam). Fund accounting OFF (default, every govt tenant) => the fund is NOT stamped and the journal is the plain
 * untagged one, byte-identical to any other payout; a fund on the event is never forced onto a tenant that does not use funds.
 *
 * Idempotent two ways: markProcessed on the message id, and a deterministic journal id keyed on the disbursement id
 * ("grant_disbursement:<id>"), so a redelivery under a new message id hits the journal primary key and cannot double-post.
 */
import { NonRetryableError, type Queue } from "@civitasone/queue";
import { captureError } from "@civitasone/observability";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { EVENTS } from "../../topics.js";
import { enqueueSpineJournal } from "../gl/spine.js";
import { loadPostingSettingsTx } from "../approvals/posting-settings.js";
import { todayIST } from "../../shared/ist-date.js";
import { isGrantRelease, parseGrantRelease, grantReleaseLines, type GrantPaidPayload } from "./posting.js";

const AUDIT_TOPIC = "audit.event.record";

export function registerGrantDisbursementConsumers(queue: Queue): void {
  queue.subscribe(EVENTS.paymentMade, async (msg) => {
    const p = msg.payload as GrantPaidPayload;
    if (!isGrantRelease(p)) return; // not a successful grant release
    const parsed = parseGrantRelease(p);
    if (!parsed) {
      captureError(new Error("grant disbursement payment event is not postable"), {
        service: "finance-service", alert: "GL_GRANT_DISBURSEMENT_MALFORMED", tenantId: msg.tenantId, messageId: msg.messageId,
      });
      throw new NonRetryableError("MALFORMED_GRANT_DISBURSEMENT: finance.payment.made needs disbursementId and a positive amountMinor");
    }
    const narration = `Grant disbursement ${parsed.disbursementId.slice(0, 8)}`;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const settings = await loadPostingSettingsTx(tx, msg.tenantId);
      const fundId = settings.fundAccounting ? parsed.fundId : null;
      await enqueueSpineJournal(tx, {
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        sourceKey: `grant_disbursement:${parsed.disbursementId}`,
        type: "payment",
        postingDate: todayIST(),
        lines: grantReleaseLines(parsed.amount, narration, fundId),
      });
      await enqueue(tx, {
        topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          service: "finance", action: "grant_disbursement_gl_enqueue", resourceType: "grant_disbursement",
          resourceId: parsed.disbursementId, outcome: "success", amountMinor: parsed.amount.toString(),
          ...(fundId ? { fundId } : {}),
        },
      });
    });
    await cache.invalidateResource(msg.tenantId, "journals");
  });
}
