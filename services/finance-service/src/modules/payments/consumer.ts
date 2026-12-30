import { NonRetryableError, type Queue, type CommandEnvelope } from "@civitasone/queue";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { assertProvisionTx, NO_BUDGET_PROVISION } from "../budget/provision.js";
import { captureError } from "@civitasone/observability";
import { financeBillCreate } from "@civitasone/events/contracts";
import { randomUUID } from "node:crypto";
import { db } from "../../shared/db.js";
import { runWithTenant } from "@civitasone/db";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS, CONSUMED_EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as budgetRepo from "../budget/repo.js";
import { normalisePoNumber, normaliseVendorBillNo, vendorBillNoKey, vendorBillNoUniqueEnabled, assertThreeWayMatchPresent, assertThreeWayMatch, assertBillPassed, assertBillRejectable, assertBillApprovable, assertPaymentSubmittable, PAYMENT_SUBMIT_BLOCKED_LIST, assertValidPaymentMode, assertDistinctMakerChecker, assertPayerNotAnyPasser, nextStage, deviationExceedsTolerance, resolveThreeWayTolerancePct, DomainError } from "./domain.js";
import { minorString } from "@civitasone/schemas/money";
import * as ucRepo from "./uc-repo.js";
import { assertUCWithinSanction, assertUCPeriodValid } from "./uc-domain.js";
import { assertValidDdoCode, PfmsValidationError } from "../../shared/pfms.js";
import { assertBillHeadValid } from "./bill-head.js";
import { resolveCoaTemplateTx } from "../gl/coa-template.js";
import { tenantProfilesEnabled } from "@civitasone/tenant-profile";
import { billHeadCodeFor } from "../gl/system-heads.js";
import { assertCommercialChartReadyTx } from "../gl/commercial-chart.js";
import { vendorExists } from "../masters/repo.js";
import * as pfmsRepo from "../pfms/repo.js";
import { getPeriodStatusTx } from "../period-close/repo.js";
import * as allocRepo from "../budget/allocation-repo.js";
import { syncApLedger } from "../subledger/consumer.js";
import { fyFromDate, nextDocNo } from "../hoa/voucher.js";
import type { Deduction, PaymentRow } from "./schema.js";
import { enqueueSpineJournal } from "../gl/spine.js";
import { clearGrniTx } from "../gl/grni-clearing.js";
import { loadSettingsTx } from "../approvals/repo.js";
import { parseBillGst, validateBillGst, buildBillGstPosting, gstToWire, resolveItcCategory } from "../gst/itc.js";
import { assertGstEnabledTx } from "../gst/producer.js";
import { slabsEffectiveOn } from "../gst/rate-master.js";
import { postCashBook } from "../../shared/cashbook.js";
import type { JournalLine } from "../gl/schema.js";
import { todayIST } from "../../shared/ist-date.js";

const AP_CONTROL_CODE = process.env.FINANCE_AP_CONTROL_CODE ?? "2050";
const BANK_CODE = process.env.FINANCE_BANK_CODE ?? "1100";

/** Resolve a head code to its UUID within the tx; throws if the control head is missing. */
async function headIdByCode(tx: unknown, tenantId: string, code: string, label: string): Promise<string> {
  const head = await budgetRepo.findHeadByCodeTx(tx as Parameters<typeof budgetRepo.findHeadByCodeTx>[0], tenantId, code);
  if (!head) throw new Error(`MISSING_CONTROL_HEAD: ${label} head code ${code} not found for tenant`);
  return head.id;
}

/**
 * BUG FIX (period-close cross-module inconsistency): this module used to only
 * ever check `hard_close` before creating/approving a bill or initiating a
 * payment, while gl/consumer.ts's postJournal blocks `soft_close` too for any
 * journal type other than "adjustment"/"closing". Bills and payments are
 * ALWAYS posted as GL journal type "bill"/"payment" (see enqueueSpineJournal
 * calls below) — never adjustment/closing — so from this module's point of
 * view a soft-closed period is exactly as blocking as a hard-closed one: the
 * GL leg can never succeed either way.
 *
 * Before this fix, a bill could be approved (or a payment initiated) in a
 * soft-closed period: the AP subledger write would commit (bill flips to
 * passed/paid) and enqueueSpineJournal would enqueue the GL posting via the
 * outbox — but that posting is asynchronous (a separate message, consumed
 * later by the gl consumer), and postJournal would then reject it with
 * PERIOD_SOFT_CLOSED. The bill/payment was left permanently marked
 * passed/paid with no corresponding ledger entry — a silent AP/GL desync,
 * discoverable only by chasing a dead-lettered journalPost message. Failing
 * fast here, in the same transaction as the AP write, closes that gap and
 * matches the GL's own rule instead of contradicting it.
 */
function assertPeriodOpenForApPosting(periodStatus: string, period: string, action: string): void {
  if (periodStatus === "hard_close") {
    throw new Error(`PERIOD_CLOSED: cannot ${action} into hard-closed period ${period}`);
  }
  if (periodStatus === "soft_close") {
    throw new Error(
      `PERIOD_SOFT_CLOSED: cannot ${action} into soft-closed period ${period} ` +
      `(bill/payment postings are GL type "bill"/"payment", never adjustment/closing, ` +
      `so the GL would reject this posting anyway once the period is soft-closed)`,
    );
  }
}

const AUDIT_TOPIC = "audit.event.record";

/** bigint -> exact base-10 string, recursively (objects and arrays); every other value is returned as is. */
function moneyAsWireStrings(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map(moneyAsWireStrings);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moneyAsWireStrings(x)]));
  return v;
}

/** A master-data validation failure is deterministic: re-throw it as a NonRetryableError (same message). */
function asRefusal(cls: new (...a: never[]) => Error, fn: () => void): void {
  try { fn(); } catch (e) { throw e instanceof cls ? new NonRetryableError(e.message) : e; }
}
async function asRefusalAsync(cls: new (...a: never[]) => Error, fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (e) { throw e instanceof cls ? new NonRetryableError(e.message) : e; }
}

export function registerPaymentsConsumers(queue: Queue): void {
  // Tenant context: every command carries tenantId in its envelope. Wrap each
  // handler in runWithTenant so the db.transaction() GUC (app.tenant_id) is set
  // and FORCE ROW LEVEL SECURITY writes/reads are scoped to the message tenant.
  const sub = <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>): void =>
    queue.subscribe<T>(topic, async (msg) => { await runWithTenant(msg.tenantId, () => handler(msg)); });
  sub(COMMANDS.billCreate, async (msg) => {
    try {
      await createBill(msg);
    } catch (err) {
      await reportBillRefusal(msg, err);
      throw err;
    }
  });

  /**
   * finance.bill.create. The payload must match the shared contract
   * (@civitasone/events/contracts financeBillCreate): a uuid vendorId from the
   * finance vendor master and the bill head as a per-tenant headCode (or a
   * legacy headId).
   */
  async function createBill(msg: CommandEnvelope<unknown>): Promise<void> {
    // The in-process (MemoryQueue) path hands over the route's bigint paise (payments/commands.ts createBill) without a
    // JSON round trip. The wire contract is a money STRING (the walker cannot describe bigint), so read a bigint as its
    // exact base-10 string before validating, as the SQS transport would have.
    const wire = moneyAsWireStrings(msg.payload);
    const contract = financeBillCreate.validate(wire);
    if (!contract.ok) {
      const fields = (contract.violation?.issues ?? []).map((i) => i.path).join(", ");
      throw new NonRetryableError(`SCHEMA_VIOLATION: finance.bill.create payload does not match the contract (${fields})`);
    }
    const rawHead = msg.payload as { headId?: unknown; headCode?: unknown };
    const isWorksBill = typeof (msg.payload as { workId?: unknown }).workId === "string";
    // B3: a works bill with no configured head code asks finance for the tenant template default (the works service holds no chart).
    if (!rawHead.headCode && !rawHead.headId && !isWorksBill) {
      throw new NonRetryableError("SCHEMA_VIOLATION: finance.bill.create needs headCode (or a legacy headId)");
    }
    // Read the normalised payload: a bigint deduction amount would otherwise crash the jsonb write (JSON.stringify).
    const p = wire as {
      id: string; tenantId: string; billNo: string; vendorId: string; headId?: string; headCode?: string;
      ddoCode?: string; paoCode?: string;
      sanctionRef?: string; grossMinor: number; currency?: string; deductions: Deduction[];
      netMinor: number; vendorBillNo?: string; poRef?: string; poNumber?: string; grnRef?: string; billDate?: string;
      poAmountMinor?: string; grnAmountMinor?: string;
    };
    // GAP-FINANCE-EXPENDITURE-BILLS-06: display snapshot of the human PO number (grn.accepted carries it).
    const poNumber = normalisePoNumber(p.poNumber);
    // B1: when the producer (e.g. grn.accepted integration handler) omits ddoCode,
    // fall back to FINANCE_DEFAULT_DDO_CODE env var, then the tenant PFMS config
    // defaultDdo, then the constant DDO000001 (prevents dead-lettering every GRN bill).
    // B3: the bill head / DDO rules follow the tenant COA template (data key). govt (or flag off) is the pre-B3 path unchanged.
    const { template: coaTemplate } = tenantProfilesEnabled() ? await db.transaction((tx) => resolveCoaTemplateTx(tx, msg.tenantId)) : { template: "govt" as const };
    const isGovt = coaTemplate === "govt";
    let resolvedDdoCode: string | null = p.ddoCode ?? null;
    if (isGovt) {
      if (!resolvedDdoCode) {
        const tenantCfg = await pfmsRepo.getTenantConfig(msg.tenantId);
        resolvedDdoCode = process.env.FINANCE_DEFAULT_DDO_CODE ?? tenantCfg?.defaultDdo ?? "DDO000001";
      }
      const ddoToCheck = resolvedDdoCode;
      asRefusal(PfmsValidationError, () => assertValidDdoCode(ddoToCheck));
    } else if (resolvedDdoCode) {
      // A DDO that IS present is format-checked whatever the template (a bad one would trip the DB CHECK as a retryable loop).
      const ddoToCheck = resolvedDdoCode;
      asRefusal(PfmsValidationError, () => assertValidDdoCode(ddoToCheck));
    }
    // POLICY (pending owner confirmation): a genuinely PO-less bill (contingent / establishment expenditure) bypasses the
    // 3-way match and goes straight to "pending". Only a PO-based bill with the GRN missing is held for the 3-way match.
    // Previously `!poRef || !grnRef` parked every non-PO bill on_hold forever (no release route exists).
    const hasMismatch = !!p.poRef && !p.grnRef;
    // C3: derive the period from the bill's OWN posting/value date, not wall-clock.
    // The bill carries an optional billDate (YYYY-MM-DD); when absent we fall back
    // to today (the create date), mirroring gl/consumer.ts which uses the document date.
    const billDate = (p.billDate && /^\d{4}-\d{2}-\d{2}$/.test(p.billDate))
      ? p.billDate
      : todayIST();
    const billPeriod = billDate.slice(0, 7);
    const netMinor = BigInt(p.netMinor);
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // UAT b10 F94: producers name the head by CODE, resolved in the bill tenant's own chart. A literal head id from
      // one tenant (the old FINANCE_DEFAULT_HEAD_ID) never resolves for another tenant.
      const headCodeToUse = p.headCode ?? (p.headId ? undefined : billHeadCodeFor(coaTemplate, process.env.WORKS_FINANCE_BILL_HEAD_CODE));
      const head = headCodeToUse
        ? await budgetRepo.findHeadByCodeTx(tx, p.tenantId, headCodeToUse)
        : await budgetRepo.findHeadByIdTx(tx, p.headId as string);
      const reader = tx as unknown as Parameters<typeof vendorExists>[2];
      // M3: a referenced head that does not resolve for this tenant is a hard error,
      // not a silently-skipped control. (A head is always referenced on a bill.)
      if (!head || head.tenantId !== p.tenantId) {
        throw headCodeToUse
          ? new NonRetryableError(`UNKNOWN_HEAD_CODE: head code ${headCodeToUse} is not in the chart of accounts for tenant`)
          : new NonRetryableError(`UNKNOWN_HEAD: ${p.headId} not found in budget head master for tenant`);
      }
      const headId = head.id;
      // MSME M1 (fail-closed by classification): a commercial tenant whose required commercial heads are absent is refused.
      if (coaTemplate === "commercial") {
        await assertCommercialChartReadyTx(tx, p.tenantId);
      }
      // B3: template-keyed head validation. govt = HoA-with-master, DDO, PAO (as before, same order); other templates = leaf expense head.
      await assertBillHeadValid({ coaTemplate, tenantId: p.tenantId, head, ddoCode: resolvedDdoCode, paoCode: p.paoCode, reader: reader as unknown as Parameters<typeof assertBillHeadValid>[0]["reader"] });
      // BUG FIX: vendorId previously only got a UUID-format check (Zod) —
      // never an existence/tenant lookup — so a bill citing a vendor that
      // doesn't exist anywhere (or belongs to a different tenant) was
      // accepted, approved and paid with no error at any point. Same
      // existence + tenant-match pattern as head/DDO/PAO/sanction above.
      if (!(await vendorExists(p.tenantId, p.vendorId, reader))) {
        throw new NonRetryableError(`UNKNOWN_VENDOR: ${p.vendorId} not found in vendor master for tenant`);
      }
      // M3: if a sanction is REFERENCED, it must resolve for this tenant. A bill
      // citing a bogus/other-tenant sanctionRef must NOT bypass the balance check.
      let sanction: Awaited<ReturnType<typeof budgetRepo.findSanctionByIdTx>> = null;
      if (p.sanctionRef) {
        sanction = await budgetRepo.findSanctionByIdTx(tx, p.sanctionRef);
        if (!sanction || sanction.tenantId !== p.tenantId) {
          throw new NonRetryableError(`UNKNOWN_SANCTION: ${p.sanctionRef} not found for tenant`);
        }
        // R11: a bill may only draw on an APPROVED sanction. A pending/draft
        // sanction (maker-checker not yet completed) cannot fund expenditure.
        if (sanction.status !== "approved") {
          throw new NonRetryableError(`SANCTION_NOT_APPROVED: ${p.sanctionRef} is '${sanction.status}', must be approved before billing`);
        }
      }
      // Period close: block bill creation into a hard- or soft-closed period
      // (bill's own date) — see assertPeriodOpenForApPosting for why soft_close
      // blocks bills exactly like hard_close does here.
      assertPeriodOpenForApPosting(await getPeriodStatusTx(tx, p.tenantId, billPeriod), billPeriod, "post bill");
      // Budget appropriation control: locate the head allocation for the bill's FY.
      const billFy = fyFromDate(billDate);
      const alloc = await allocRepo.findAllocationTx(tx, p.tenantId, headId, billFy);
      // The vendor's own invoice number (sent by POST /v1/finance/bills only). With FINANCE_VENDOR_BILL_NO_UNIQUE on, a
      // second non-rejected bill of the same vendor with the same number is refused, under a per-vendor-number lock so two
      // concurrent submissions cannot both pass. Checked before the internal number is allocated, so a refusal burns none.
      const vendorBillNo = normaliseVendorBillNo(p.vendorBillNo);
      if (vendorBillNo && vendorBillNoUniqueEnabled()) {
        const key = vendorBillNoKey(vendorBillNo);
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`vendor-bill-no:${p.tenantId}:${p.vendorId}:${key}`}))`);
        const dup = await repo.findDuplicateVendorBill(tx as unknown as Parameters<typeof repo.findDuplicateVendorBill>[0], p.tenantId, p.vendorId, key, p.id);
        if (dup) {
          throw new NonRetryableError(`DUPLICATE_VENDOR_BILL_NO: vendor bill number ${vendorBillNo} was already lodged for this vendor as ${dup.billNo}`);
        }
      }
      // P1-1: gapless, strictly-sequential bill number from the shared atomic
      // allocator (per tenant+FY+series). The caller-supplied billNo is ignored
      // as the authoritative number; a rolled-back create does not consume one.
      const { docNo: billNo } = await nextDocNo(
        tx as unknown as Parameters<typeof nextDocNo>[0], p.tenantId, billFy, "BILL",
      );
      // MSME M3a: GST input tax / reverse charge. Absent on every govt and non-GST bill (nothing below runs, nothing is stored).
      // Present: the tenant must be GST-registered on a commercial chart (refused otherwise, never silently dropped), the rate must be a
      // slab IN FORCE on the bill date (rate master), and an RCM bill must be a CA-configured category and gets a gapless self-invoice number.
      let gstCols: Partial<Parameters<typeof repo.insertBill>[1]> = {};
      const rawGst = (msg.payload as { gst?: unknown }).gst;
      if (rawGst !== undefined && rawGst !== null) {
        const g = parseBillGst(rawGst);
        await assertGstEnabledTx(tx, p.tenantId);
        const slabSet = new Set<number>();
        for (const h of new Set(g.lines.map((l) => l.hsnCode ?? null))) for (const s of await slabsEffectiveOn(tx, billDate, h)) slabSet.add(s);
        validateBillGst(g, netMinor, [...slabSet]);
        const selfInvoice = g.rcm
          ? (await nextDocNo(tx as unknown as Parameters<typeof nextDocNo>[0], p.tenantId, billFy, "RCMINV")).docNo
          : null;
        gstCols = {
          gstLines: gstToWire(g).lines as unknown as Array<Record<string, unknown>>,
          supplierGstin: g.supplierGstin ?? null, rcm: g.rcm, rcmCategory: g.rcmCategory ?? null, rcmSelfInvoiceNo: selfInvoice,
        };
      }
      // R5: resolve authoritative PO + GRN(accepted) amounts for the 3-way match
      // snapshot — prefer the values carried on the command, else fall back to
      // the AP read-model populated from procurement.grn.accepted (keyed by grnRef).
      let poAmountMinor: bigint | null = p.poAmountMinor != null ? BigInt(p.poAmountMinor) : null;
      let grnAmountMinor: bigint | null = p.grnAmountMinor != null ? BigInt(p.grnAmountMinor) : null;
      if ((poAmountMinor == null || grnAmountMinor == null) && p.grnRef) {
        const match = await repo.findGrnMatch(tx, p.tenantId, p.grnRef);
        if (match) {
          poAmountMinor = poAmountMinor ?? match.poAmountMinor;
          grnAmountMinor = grnAmountMinor ?? match.grnAmountMinor;
        }
      }
      await repo.insertBill(tx, {
        id: p.id, tenantId: p.tenantId, billNo, vendorId: p.vendorId,
        ...(vendorBillNo ? { vendorBillNo } : {}),
        headId, ...(resolvedDdoCode ? { ddoCode: resolvedDdoCode.toUpperCase() } : {}),
        ...(p.paoCode ? { paoCode: p.paoCode.toUpperCase() } : {}),
        sanctionRef: p.sanctionRef ?? null,
        grossMinor: BigInt(p.grossMinor), currency: p.currency ?? "INR",
        deductions: p.deductions, netMinor,
        poRef: p.poRef ?? null, poNumber, grnRef: p.grnRef ?? null,
        ...(poAmountMinor != null ? { poAmountMinor } : {}),
        ...(grnAmountMinor != null ? { grnAmountMinor } : {}),
        billDate,
        ...gstCols,
        stage: "section", status: hasMismatch ? "on_hold" : "pending",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      // C1: register the commitment with a single atomic guarded UPDATE. Two
      // concurrent bills can no longer both pass a stale read — the conditional
      // WHERE serialises them; the loser gets rowcount=0 and is rejected.
      if (!alloc) {
        throw new NonRetryableError(
          `NO_ALLOCATION_FOUND: no budget allocation for head ${p.headCode ?? headId} in FY ${billFy} — create an allocation before committing expenditure`
        );
      }
      const ok = await allocRepo.addCommittedGuarded(tx, alloc.id, netMinor);
      if (!ok) throw new NonRetryableError(`OVER_APPROPRIATION: bill ${netMinor} paise exceeds available allocation for head ${p.headCode ?? headId}`);
      // C2: increment sanction utilised via guarded SQL expression (no read-then-set,
      // no lost update). Loser of a concurrent race gets rowcount=0 → rejected.
      if (sanction) {
        const ok = await budgetRepo.incrementSanctionUtilisedGuarded(tx, sanction.id, netMinor, msg.actorId);
        if (!ok) {
          // Deterministic refusal -> NonRetryableError so reportBillRefusal emits finance.bill.rejected (a plain Error was
          // retried to the DLQ and the bill stayed "pending" / 404 forever).
          throw new NonRetryableError(`SANCTION_EXHAUSTED: bill ${netMinor} paise exceeds sanction balance for ${p.sanctionRef}`);
        }
      }
      if (hasMismatch) {
        await enqueue(tx, {
          topic: EVENTS.billMismatch, eventType: EVENTS.billMismatch,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { billId: p.id, billNo, reason: "missing grn_ref for the referenced po_ref" },
        });
      }
      await audit(tx, msg, "create", "bill", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "bill", p.id));
  }

  /**
   * UAT b10 F93/F94: a refused bill used to vanish into the DLQ (a plain Error was retried five times; nothing told
   * the producer). Now a deterministic refusal (any NonRetryableError) raises an alertable error log and emits
   * finance.bill.rejected with a stable code, so the producer can show "not accepted by finance, and why".
   * The rejection is written in its OWN transaction and does NOT mark the message processed, so re-driving the
   * DLQ copy after the master data is fixed still creates the bill (the bill id and messageId are fixed in the
   * message, so a re-drive cannot create a second bill).
   */
  async function reportBillRefusal(msg: CommandEnvelope<unknown>, err: unknown): Promise<void> {
    if (!(err instanceof NonRetryableError)) return; // transient: keep normal retry
    const message = String(err.message);
    const code = /^\[?(?:finance\/payments\]\s*billCreate\s*)?([A-Z][A-Z_]+)\]?[:\s]/.exec(message)?.[1] ?? "BILL_REFUSED";
    const p = (msg.payload ?? {}) as { id?: unknown; poRef?: unknown; grnRef?: unknown; worksBillId?: unknown };
    const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
    const billId = str(p.id) ?? msg.messageId;
    captureError(err, {
      service: "finance-service", alert: "FINANCE_BILL_REJECTED", topic: COMMANDS.billCreate,
      billId, code, tenantId: msg.tenantId,
    });
    try {
      await db.transaction(async (tx) => {
        await enqueue(tx, {
          topic: EVENTS.billRejected, eventType: EVENTS.billRejected,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            billId, code, reason: message,
            ...(str(p.poRef) ? { poRef: str(p.poRef) } : {}),
            ...(str(p.grnRef) ? { grnRef: str(p.grnRef) } : {}),
            ...(str(p.worksBillId) ? { worksBillId: str(p.worksBillId) } : {}),
          },
        });
      });
    } catch (feedbackErr) {
      // The refusal itself is already logged above and the message still dead-letters; never mask it.
      captureError(feedbackErr, { service: "finance-service", alert: "FINANCE_BILL_REJECTED_FEEDBACK_FAILED", billId, tenantId: msg.tenantId });
    }
  }

  sub(COMMANDS.billApprove, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; notes?: string; expectedStage?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const bill = await repo.findBillByIdTx(tx, p.id);
      if (!bill) throw new Error(`bill ${p.id} not found`);
      // C4 FIX: Maker-checker on bill approval — the approver must differ from
      // the bill creator. Self-approval of a bill is a segregation-of-duties violation.
      assertDistinctMakerChecker(bill.createdBy, msg.actorId);
      // NEW-001 (FF-06, D-66): status/stage guard. A rejected/passed/paid/
      // on_hold/under_review bill, or one already at the final 'pay' stage, is
      // not approvable. A DomainError here is a PERMANENT business rejection
      // (retrying can never make a rejected bill approvable again), so it is
      // re-thrown as NonRetryableError — exactly as billReject does for
      // assertBillRejectable — instead of a bare DomainError the queue would
      // retry as transient (probe P4's retry storm). This is the P3 fix.
      const currentStage = bill.stage ?? "section";
      try {
        assertBillApprovable(bill.status, currentStage);
      } catch (err) {
        if (err instanceof DomainError) throw new NonRetryableError(`[finance/payments] ${err.message}`, err);
        throw err;
      }
      // NEW-001: the approver acted on a specific stage. If the bill has since
      // advanced past the stage the command named, the intent is stale — refuse
      // it (STAGE_CHANGED) rather than silently applying stage-2 logic to a
      // stage-1 click. A v1.0 message carries no expectedStage ("stage as
      // found"): the status/stage guard above and the guarded UPDATE below
      // still fully apply. legacyUnstaged flags that case in the audit trail.
      const legacyUnstaged = p.expectedStage == null;
      if (p.expectedStage != null && p.expectedStage !== currentStage) {
        throw new NonRetryableError(
          `[finance/payments] STAGE_CHANGED: approval expected stage '${p.expectedStage}' but bill ${p.id} is at '${currentStage}'`,
        );
      }
      // 3-way match must be valid before passing. When the bill carries the
      // authoritative PO + GRN(accepted) amounts (snapshotted at create or
      // resolved from the AP read-model), enforce the real tri-leg
      // reconciliation: the invoice may not exceed GRN/PO beyond tolerance.
      // Otherwise fall back to the presence check (manual bills with no
      // resolvable procurement amounts).
      let poAmt = bill.poAmountMinor;
      let grnAmt = bill.grnAmountMinor;
      if ((poAmt == null || grnAmt == null) && bill.grnRef) {
        const match = await repo.findGrnMatch(tx, p.tenantId, bill.grnRef);
        if (match) {
          poAmt = poAmt ?? match.poAmountMinor;
          grnAmt = grnAmt ?? match.grnAmountMinor;
        }
      }
      if (!bill.poRef) {
        // Non-PO bill (see hasMismatch policy note in billCreate): no 3-way match to enforce.
      } else if (poAmt != null && grnAmt != null) {
        const tol = resolveThreeWayTolerancePct();
        assertThreeWayMatch(bill.poRef, bill.grnRef, {
          poAmountMinor: poAmt, grnAmountMinor: grnAmt, invoiceMinor: bill.grossMinor,
        }, tol);
      } else {
        assertThreeWayMatchPresent(bill.poRef, bill.grnRef);
      }
      const newStage = nextStage(currentStage);
      const isPassed = newStage === "pay";
      if (isPassed) {
        // BUG FIX: this is the point a bill actually posts to the GL (type
        // "bill", never adjustment/closing) — gate it on the period status of
        // the bill's own date here, in the SAME transaction as the AP stage
        // transition, instead of letting a closed period only surface later
        // when the async GL posting is rejected (see assertPeriodOpenForApPosting).
        const billDateForClose = bill.billDate ?? todayIST(new Date(bill.createdAt));
        const billPeriodForClose = billDateForClose.slice(0, 7);
        assertPeriodOpenForApPosting(
          await getPeriodStatusTx(tx, p.tenantId, billPeriodForClose), billPeriodForClose, "approve bill",
        );
        // UAT T-PERIOD D-03 (GFR): no bill is passed against an expenditure head with no budget provision for the FY of
        // the bill -- in the same transaction as the stage change, so a refused bill stays pending (nothing half-done).
        try {
          await assertProvisionTx(tx, p.tenantId, [bill.headId], billDateForClose, "bill");
        } catch (err) {
          if (err instanceof Error && (err as { code?: string }).code === NO_BUDGET_PROVISION) throw new NonRetryableError(`[finance/payments] ${err.message}`, err);
          throw err;
        }
      }
      // NEW-001 (house rule: "the database is the guard"). ONE guarded UPDATE
      // advances the stage only while stage == currentStage AND status ==
      // 'pending' AND version == the loaded version. Zero rows means a
      // concurrent approval already advanced it (two officers, same stage, same
      // instant) — refuse with a NonRetryableError that rolls back the WHOLE
      // transaction, including markProcessed, so a corrected retry with the
      // same (stage-exact) id is not blocked by the inbox.
      const advanced = await repo.advanceBillStage(tx, {
        id: p.id, tenantId: p.tenantId, fromStage: currentStage,
        toStage: newStage, toStatus: isPassed ? "passed" : "pending",
        version: bill.version ?? 1, updatedBy: msg.actorId,
      });
      if (advanced === 0) {
        throw new NonRetryableError(
          `[finance/payments] STAGE_CHANGED: bill ${p.id} was not at stage '${currentStage}'/pending/v${bill.version ?? 1} when the guarded advance ran (concurrent approval or status change)`,
        );
      }
      if (isPassed) {
        const billDateForClose = bill.billDate ?? todayIST(new Date(bill.createdAt));
        await enqueue(tx, {
          topic: EVENTS.billPassed, eventType: EVENTS.billPassed,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { billId: p.id, vendorId: bill.vendorId, netMinor: bill.netMinor.toString() },
        });
        // GL spine: bill passed -> Dr expense head / Cr Accounts-Payable control.
        const apHeadId = await headIdByCode(tx, p.tenantId, AP_CONTROL_CODE, "accounts_payable");
        const billDate = billDateForClose;
        let lines: JournalLine[] = [
          { accountCode: bill.headId,  debitMinor: bill.netMinor, creditMinor: 0n },
          { accountCode: apHeadId,     debitMinor: 0n,            creditMinor: bill.netMinor },
        ];
        // MSME M3a: a bill that carries GST input-tax lines posts the input-tax / RCM legs and tells the GL consumer to emit the GST rows in
        // the posting tx. Re-gated here on the STORED settings: if the tenant stopped being GST-registered since the bill was lodged,
        // the approval is refused (nothing half-posted). A bill without gst_lines takes the unchanged two-line path.
        let gstMeta: Record<string, unknown> | undefined;
        if (Array.isArray(bill.gstLines) && bill.gstLines.length > 0) {
          await assertGstEnabledTx(tx, p.tenantId);
          const g = parseBillGst({ supplierGstin: bill.supplierGstin ?? undefined, rcm: bill.rcm === true, rcmCategory: bill.rcmCategory ?? undefined, lines: bill.gstLines });
          const built = buildBillGstPosting({
            expenseAccount: bill.headId, apAccount: apHeadId, netMinor: bill.netMinor, rcm: g.rcm,
            lines: g.lines.map((l) => ({ ...l, itcCategory: resolveItcCategory(l) })),
          });
          lines = built.lines;
          gstMeta = { gst: { sourceDocType: "bill", sourceDocId: p.id, invoiceNo: bill.vendorBillNo ?? bill.billNo, invoiceDate: billDate, partyGstin: bill.supplierGstin ?? null, entries: built.entries } };
        }
        await enqueueSpineJournal(tx, {
          tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          sourceKey: `bill:${p.id}`, type: "bill", postingDate: billDate, lines,
          ...(gstMeta ? { extra: gstMeta } : {}),
        });
        // AP sub-ledger: one open row per passed bill (idempotent), cleared on payment release below.
        await syncApLedger(tx as unknown as Parameters<typeof syncApLedger>[0], p.tenantId, {
          event: "billed", billId: p.id, vendorId: bill.vendorId, netMinor: bill.netMinor, billDate,
        });
        // UAT L2-N6 review: on the ACCRUAL basis a bill drafted from an accepted GRN also clears the GRNI its stock
        // receipt credited (Dr GRNI / Cr this bill head, for the stocked value) -- see gl/grni-clearing.ts. Cash basis
        // (the default): nothing; the bill alone books the expenditure against the budget head.
        const grnId = bill.grnRef?.startsWith("procurement_grn:") ? bill.grnRef.slice("procurement_grn:".length) : null;
        if (grnId && (await loadSettingsTx(tx as unknown as Parameters<typeof loadSettingsTx>[0], p.tenantId)).accountingBasis === "accrual") {
          await clearGrniTx(tx, { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId }, grnId);
        }
      }
      // C6 FIX (NEW-001): the audit trail now names WHICH stage was approved and
      // what it advanced to (a CAG audit asks "who passed which stage, when").
      // legacyUnstaged marks a v1.0 command processed as "stage as found".
      await audit(tx, msg, "approve", "bill", p.id, "success", {
        stage: currentStage, nextStage: newStage, ...(legacyUnstaged ? { legacyUnstaged: true } : {}),
      });
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "bill", p.id));
  });

  sub(COMMANDS.billReject, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const bill = await repo.findBillByIdTx(tx, p.id);
      if (!bill || bill.tenantId !== p.tenantId)
        throw new NonRetryableError(`[finance/payments] BILL_NOT_FOUND_FOR_REJECT: id=${p.id}`);
      assertDistinctMakerChecker(bill.createdBy, msg.actorId);
      // BUG FIX (H2): reject had no status guard — see assertBillRejectable's
      // doc comment in domain.ts. A DomainError here is a permanent business
      // rejection (retrying can never turn a passed/paid bill back into a
      // rejectable one), so it's re-thrown as NonRetryableError — exactly
      // like the not-found check just above — instead of the bare DomainError
      // billApprove throws, which the queue would retry as transient.
      try {
        assertBillRejectable(bill.status);
      } catch (err) {
        if (err instanceof DomainError) {
          throw new NonRetryableError(`[finance/payments] ${err.message}`, err);
        }
        throw err;
      }
      await repo.updateBill(tx, p.id, { status: "rejected", updatedBy: msg.actorId });
      // Release the commitments billCreate registered (C1 allocation committed_minor, C2 sanction utilised_minor), in this
      // SAME tx. Double-release is impossible: markProcessed above filters redelivery and assertBillRejectable refuses a
      // bill that is already rejected (and one that is passed/paid, whose commitment has been settled).
      const relDate = bill.billDate ?? todayIST(new Date(bill.createdAt));
      const relAlloc = await allocRepo.findAllocationTx(tx, p.tenantId, bill.headId, fyFromDate(relDate));
      if (relAlloc) await allocRepo.releaseCommittedGuarded(tx, relAlloc.id, bill.netMinor);
      if (bill.sanctionRef) await budgetRepo.releaseSanctionUtilisedGuarded(tx, bill.sanctionRef, bill.netMinor, msg.actorId);
      await audit(tx, msg, "reject", "bill", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "bill", p.id));
  });

  sub(COMMANDS.paymentInitiate, async (msg) => {
    // B3: DDO is a govt-template concept. govt (or flag off / no settings row) keeps the DDO mandatory and validated exactly as
    // before; commercial / nonprofit may omit it (stored null). Keyed on coa_template only.
    const { template: payTemplate } = tenantProfilesEnabled() ? await db.transaction((tx) => resolveCoaTemplateTx(tx, msg.tenantId)) : { template: "govt" as const };
    const payIsGovt = payTemplate === "govt";
    {
      const schema = z.object({
        id: z.string().uuid(),
        tenantId: z.string().uuid(),
        billId: z.string().uuid(),
        ddoCode: payIsGovt ? z.string().min(1) : z.string().min(1).nullish(),
        mode: z.string().min(1),
        // BUG FIX: initiateEftBody now validates amountMinor via the file's
        // bigint-safe moneyMinorField (see validators.ts) instead of a raw
        // z.number() with no safe-integer bound -- accept the resulting bigint
        // payload here too, matching billCreate's schema just above.
        amountMinor: z.union([z.string(), z.number(), z.bigint()]),
      });
      const _v = schema.safeParse(msg.payload);
      if (!_v.success) throw new NonRetryableError(`[finance/payments] paymentInitiate SCHEMA_VIOLATION: ${_v.error.message}`);
    }
    const p = msg.payload as {
      id: string; tenantId: string; billId: string; ddoCode?: string | null; mode: string;
      amountMinor: number | string | bigint; currency?: string; eftRef?: string; bankAccountId?: string;
      // Optional here (a command queued before `reason` became mandatory at the
      // route must still process); the route enforces it for every new request.
      reason?: string;
    };
    const payDdo: string | null = payIsGovt ? p.ddoCode as string : (p.ddoCode ?? null);
    if (payIsGovt) assertValidDdoCode(p.ddoCode as string);
    else if (payDdo) asRefusal(PfmsValidationError, () => assertValidDdoCode(payDdo));
    const paymentAmount = BigInt(p.amountMinor);
    // BUG FIX (cache poisoning): captured from inside the tx and used to prime
    // the cache with the FULL row after commit — see cache.put below.
    let insertedPayment: PaymentRow | undefined;
    try {
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // A bank account that is not an active one of this tenant can never become valid by retrying: fail once,
      // straight to the DLQ, instead of an FK violation retried to exhaustion.
      if (p.bankAccountId && !(await repo.isActiveBankAccountTx(tx, p.tenantId, p.bankAccountId))) {
        throw new NonRetryableError(`BANK_ACCOUNT_NOT_FOUND: bankAccountId ${p.bankAccountId} is not an active bank account of tenant ${p.tenantId}`);
      }
      const bill = await repo.findBillByIdTx(tx, p.billId);
      if (!bill) throw new Error(`bill ${p.billId} not found`);
      if (payDdo && bill.ddoCode && bill.ddoCode !== payDdo.toUpperCase()) {
        throw new Error(`DDO code mismatch: bill has ${bill.ddoCode}, payment has ${payDdo}`);
      }
      assertBillPassed(bill.status ?? "pending");
      assertValidPaymentMode(p.mode);
      // C4 FIX: Maker-checker on payment initiation — the payer must differ
      // from the bill creator. Prevents one actor from creating AND paying a bill.
      assertDistinctMakerChecker(bill.createdBy, msg.actorId);
      // The passer (last approver, recorded in updatedBy while status=passed)
      // must differ from the payer.
      // D-F3: ANY stage's passer (section or accounts) -- the per-stage columns, falling back to updated_by for older bills.
      assertPayerNotAnyPasser({ ...bill, status: bill.status ?? "pending" }, msg.actorId);
      // C3 FIX: Payment amount conservation invariant.
      // The payment amount MUST equal the bill's net amount (full payment).
      // Part-payments are not yet supported — reject mismatches to prevent
      // amount divergence between AP settlement, GL posting, and cash book.
      const billNet = BigInt(bill.netMinor);
      if (paymentAmount !== billNet) {
        throw new NonRetryableError(
          `PAYMENT_AMOUNT_MISMATCH: payment ${paymentAmount} paise does not equal bill net ${billNet} paise. ` +
          `Full payment required (part-payment not yet supported).`,
        );
      }
      // C3: derive the period from the underlying bill's own value/posting date,
      // not wall-clock. Falls back to the bill's create date if no billDate set.
      const payDate = (bill.billDate ?? todayIST(new Date(bill.createdAt)));
      const payPeriod = payDate.slice(0, 7);
      // Period close: block payment initiation into a hard- or soft-closed
      // period — see assertPeriodOpenForApPosting for why soft_close blocks
      // payments exactly like hard_close does here.
      assertPeriodOpenForApPosting(await getPeriodStatusTx(tx, p.tenantId, payPeriod), payPeriod, "post payment");
      insertedPayment = await repo.insertPayment(tx, {
        id: p.id, tenantId: p.tenantId, billId: p.billId,
        ddoCode: payDdo ? payDdo.toUpperCase() : null,
        eftRef: p.eftRef ?? null, mode: p.mode,
        amountMinor: BigInt(p.amountMinor), currency: p.currency ?? "INR",
        ...(p.bankAccountId ? { bankAccountId: p.bankAccountId } : {}),
        status: "initiated", createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      // D-F3: the releaser is recorded permanently (updated_by would be overwritten by any later touch).
      await repo.updateBill(tx, p.billId, { status: "paid", updatedBy: msg.actorId, releasedBy: msg.actorId, releasedAt: new Date() });
      // M2: on payment release, settle the bill's committed appropriation into
      // actual. C1 registered the commitment as the bill's netMinor for the
      // bill's FY allocation; here we drain exactly that amount from committed
      // into actual via an atomic guarded UPDATE (committed_minor >= amount).
      // available = allocated-(committed+actual) is invariant across the move,
      // and the guard makes a redelivered payment a no-op (no double-move).
      const settleFy = fyFromDate(payDate);
      const settleAlloc = await allocRepo.findAllocationTx(tx, p.tenantId, bill.headId, settleFy);
      if (settleAlloc) {
        await allocRepo.settleCommittedToActualGuarded(tx, settleAlloc.id, bill.netMinor);
      }
      await enqueue(tx, {
        topic: EVENTS.paymentMade, eventType: EVENTS.paymentMade,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { paymentId: p.id, billId: p.billId, amountMinor: minorString(p.amountMinor), mode: p.mode },
      });
      // GL spine: payment released -> Dr Accounts-Payable / Cr Bank.
      const payApHeadId = await headIdByCode(tx, p.tenantId, AP_CONTROL_CODE, "accounts_payable");
      const bankHeadId = await headIdByCode(tx, p.tenantId, BANK_CODE, "bank");
      const payAmount = BigInt(p.amountMinor);
      const payLines: JournalLine[] = [
        { accountCode: payApHeadId, debitMinor: payAmount, creditMinor: 0n },
        { accountCode: bankHeadId,  debitMinor: 0n,        creditMinor: payAmount },
      ];
      await enqueueSpineJournal(tx, {
        tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        sourceKey: `payment:${p.id}`, type: "payment", postingDate: payDate, lines: payLines,
      });
      await syncApLedger(tx as unknown as Parameters<typeof syncApLedger>[0], p.tenantId, {
        event: "paid", billId: p.billId, vendorId: bill.vendorId, netMinor: bill.netMinor, billDate: payDate,
      });
      // P1-2: cash book (IGFRS cash basis) — payment release is cash OUT of bank.
      // Idempotent on (tenant, reference); redelivery is a no-op.
      await postCashBook(tx as unknown as Parameters<typeof postCashBook>[0], {
        tenantId: p.tenantId, entryDate: payDate, voucherType: "payment",
        voucherNo: bill.billNo, particulars: `Payment against bill ${bill.billNo}`,
        receiptMinor: 0n, paymentMinor: payAmount, bankOrCash: "bank",
        reference: `payment:${p.id}`, actorId: msg.actorId,
      });
      // GAP-FINANCE-PAYMENTS-01: the audit event carries what was authorised (the exact
      // paise amount, mode, bill, DDO) and why (the officer's reason); the actor is on
      // the envelope. Paise are a decimal string (bigint-safe, no JSON number).
      await audit(tx, msg, "initiate", "payment", p.id, "success", {
        billId: p.billId, ddoCode: payDdo ? payDdo.toUpperCase() : null, mode: p.mode,
        amountMinor: paymentAmount.toString(), currency: p.currency ?? "INR",
        ...(p.reason ? { reason: p.reason } : {}),
      });
    });
    } catch (err) {
      // D-F8: a business refusal (bill no longer 'passed', payer is the passer, ...) can never succeed on retry, and the
      // losing side of a concurrent double release hits uq_finance_payments_tenant_bill (0054; partial since 0195: one LIVE payment per bill). Dead-letter both once instead of
      // retrying to exhaustion. The throw rolls back the WHOLE transaction (inbox row, payment, bill update), so the loser
      // leaves the bill exactly as the winner left it.
      if (err instanceof DomainError) throw new NonRetryableError(`[finance/payments] ${err.message}`, err);
      const pg = err as { code?: string; constraint_name?: string; constraint?: string; cause?: { code?: string; constraint_name?: string; constraint?: string } };
      const code = pg.code ?? pg.cause?.code;
      const constraint = pg.constraint_name ?? pg.constraint ?? pg.cause?.constraint_name ?? pg.cause?.constraint ?? "";
      if (code === "23505" && /uq_finance_payments_tenant_bill/.test(constraint)) {
        throw new NonRetryableError(`[finance/payments] PAYMENT_ALREADY_EXISTS: a payment already exists for bill ${p.billId}`, err);
      }
      throw err;
    }
    // BUG FIX (cache poisoning): previously cached a PARTIAL placeholder
    // ({id, status}) with no tenantId field. getPayment()'s tenant-isolation
    // guard (`row.tenantId !== tenantId`) then always saw `undefined !==
    // realTenantId` on the very next read and returned null -> 404, for the
    // full cache TTL (~60s) — plus any caller reading a field beyond
    // id/status (e.g. GET /v1/finance/payments/:id reads amountMinor,
    // billId, mode, currency, createdBy, createdAt) would have hit a
    // TypeError on the partial object once the false-404 was fixed in
    // isolation. Cache the FULL row (fetched via RETURNING in
    // repo.insertPayment) instead — skip entirely on the idempotent-redelivery
    // no-op path, where insertedPayment stays undefined and there is nothing
    // new to cache.
    if (insertedPayment) {
      // New row: cached register list pages predate it — drop them before warming the detail key.
      await cache.invalidateResource(msg.tenantId, "payment");
      await cache.put(cache.makeKey(msg.tenantId, "payment", p.id), insertedPayment);
    }
  });

  sub(COMMANDS.gemInvoiceMatch, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; poRef: string; invoiceRef: string; amountMinor: number };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // Record in outbox — downstream bill creation handles the actual 3-way match
      await enqueue(tx, {
        topic: "finance.gem.invoice.matched", eventType: "finance.gem.invoice.matched",
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { poRef: p.poRef, invoiceRef: p.invoiceRef, amountMinor: minorString(p.amountMinor) },
      });
      await audit(tx, msg, "gem_match", "gem_invoice", p.id);
    });
  });

  sub(COMMANDS.advanceCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; advanceNo: string; purpose: string; payee?: string; payeeId?: string;
      type?: string; amountMinor: number; currency?: string; dueDate?: string;
      sanctionAuthority?: string; reason?: string; recoveryMode?: string;
    };
    const today = todayIST();
    // payee is required by createAdvanceBody; a legacy queued message without
    // one is rejected rather than back-filled from the (possibly PII) purpose.
    const beneficiary = p.payee?.trim();
    if (!beneficiary) throw new NonRetryableError("[finance/payments] advanceCreate SCHEMA_VIOLATION: payee is required");
    try {
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        await repo.insertAdvance(tx, {
          id: p.id, tenantId: p.tenantId, advanceNo: p.advanceNo,
          beneficiary,
          payeeId: p.payeeId ?? null,
          type: p.type ?? "employee",
          amountMinor: BigInt(p.amountMinor), currency: p.currency ?? "INR",
          disbursedDate: today,
          ...(p.dueDate ? { dueDate: p.dueDate } : {}),
          purpose: p.purpose,
          sanctionAuthority: p.sanctionAuthority ?? null, reason: p.reason ?? null,
          recoveryMode: p.recoveryMode ?? null,
          status: "active", createdBy: msg.actorId, updatedBy: msg.actorId,
        });
        await audit(tx, msg, "create", "advance", p.id);
      });
    } catch (err) {
      // UNIQUE (tenant_id, advance_no) -- tenant-wide, not per fiscal year. The
      // route pre-check narrows this, but two concurrent creates can still
      // collide. The aborted transaction rolled everything back (including the
      // inbox marker), so record the rejection in a fresh one: an audit event
      // with outcome "failure" instead of a silent drop, then stop retrying.
      if (isUniqueViolation(err)) {
        await db.transaction(async (tx) => {
          if (!(await markProcessed(tx, msg.messageId))) return;
          await audit(tx, msg, "create_rejected_duplicate_advance_no", "advance", p.id, "failure");
        });
        return;
      }
      throw err;
    }
    await cache.invalidateResource(msg.tenantId, "advances");
  });

  sub(COMMANDS.ucCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; ucNo: string; purpose: string; scheme?: string; schemeCode?: string; grantee?: string;
      grantRef?: string; amountMinor: number | string; currency?: string; periodFrom?: string; periodTo?: string;
      declaration?: boolean;
    };
    const today = todayIST();
    // A certificate is a signed statement: refuse one with no accepted declaration or grantee.
    if (p.declaration !== true) throw new NonRetryableError("[finance/payments] ucCreate SCHEMA_VIOLATION: declaration must be accepted");
    const grantee = (p.grantee ?? "").trim();
    if (!grantee) throw new NonRetryableError("[finance/payments] ucCreate SCHEMA_VIOLATION: grantee is required");
    const grantRef = p.grantRef ?? p.scheme ?? null;
    // The scheme is linked by its Scheme Tracking code, independent of the grant reference (which used to carry it and
    // lost it whenever a grant reference was typed as well).
    const schemeCode = p.schemeCode?.trim() || null;
    const amountMinor = BigInt(p.amountMinor);
    assertUCPeriodValid(p.periodFrom, p.periodTo);
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      if (schemeCode && !(await ucRepo.findSchemeByCode(tx, p.tenantId, schemeCode))) {
        throw new NonRetryableError(`[finance/payments] ucCreate UNKNOWN_SCHEME: ${schemeCode} is not a scheme of this tenant`);
      }
      // Over-claim guard (race-safe): when the grant reference is an approved
      // sanction's number, lock that sanction row so concurrent UCs for it are
      // serialised, then require sum(other claiming UCs) + this <= sanctioned.
      if (grantRef) {
        const sanction = await ucRepo.findApprovedSanctionByNo(tx, p.tenantId, grantRef, true);
        if (sanction) {
          assertUCWithinSanction(sanction.amountMinor, await ucRepo.sumClaimedForGrantRef(tx, p.tenantId, grantRef), amountMinor);
        }
      }
      await repo.insertUC(tx, {
        id: p.id, tenantId: p.tenantId, ucNo: p.ucNo,
        grantRef,
        schemeCode,
        grantee,
        amountMinor, currency: p.currency ?? "INR",
        periodFrom: p.periodFrom ?? today,
        periodTo: p.periodTo ?? today,
        submittedDate: today,
        purpose: p.purpose,
        declarationAccepted: true, declaredBy: msg.actorId, declaredAt: new Date(),
        status: "submitted", createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "create", "utilization_certificate", p.id);
    });
    await cache.invalidateResource(msg.tenantId, "uc");
  });

  sub(COMMANDS.advanceAdjust, async (msg) => {
    {
      const schema = z.object({
        id: z.string().uuid(),
        tenantId: z.string().uuid(),
        // BUG FIX: adjustAdvanceBody now validates adjustedMinor via the
        // route's bigint-safe moneyMinorField (see validators.ts) instead of a
        // raw z.number() with no safe-integer bound -- accept the resulting
        // bigint payload here too, matching billCreate/paymentInitiate's
        // schema unions above. This exact fix (extend the union with
        // z.bigint()) was applied to billCreate/paymentInitiate but missed
        // here, so every advanceAdjust command dead-lettered with
        // SCHEMA_VIOLATION: the route always sends a real bigint and neither
        // z.string() nor z.number() accepts one.
        adjustedMinor: z.union([z.string(), z.number(), z.bigint()]),
        reason: z.string().min(1),
      });
      const _v = schema.safeParse(msg.payload);
      if (!_v.success) throw new NonRetryableError(`[finance/payments] advanceAdjust SCHEMA_VIOLATION: ${_v.error.message}`);
    }
    const p = msg.payload as { id: string; tenantId: string; adjustedMinor: number | string | bigint; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const advance = await repo.findAdvanceByIdForUpdateTx(tx, p.id);
      if (!advance || advance.tenantId !== p.tenantId)
        throw new NonRetryableError(`[finance/payments] ADVANCE_NOT_FOUND: id=${p.id} tenant=${p.tenantId}`);
      const newAdjusted = BigInt(advance.adjustedMinor) + BigInt(p.adjustedMinor);
      if (newAdjusted > BigInt(advance.amountMinor)) {
        throw new NonRetryableError(
          `ADVANCE_OVERDRAW: adjustedMinor ${newAdjusted} exceeds amountMinor ${advance.amountMinor} for advance ${p.id}`
        );
      }
      const balance = BigInt(advance.amountMinor) - newAdjusted;
      const newStatus = balance <= 0n ? "adjusted" : advance.status;
      await repo.updateAdvance(tx, p.id, {
        adjustedMinor: newAdjusted,
        status: newStatus,
        updatedBy: msg.actorId,
      });
      await audit(tx, msg, "adjust", "advance", p.id);
    });
    await cache.invalidateResource(msg.tenantId, "advances");
  });

  sub(COMMANDS.paymentSubmitApproval, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const payment = await repo.findPaymentByIdTx(tx, p.id);
      if (!payment || payment.tenantId !== p.tenantId)
        throw new NonRetryableError(`[finance/payments] PAYMENT_NOT_FOUND: id=${p.id} tenant=${p.tenantId}`);
      // GAP-FINANCE-PAYMENTS-DETAIL-03: never overwrite a terminal / already-submitted status.
      // The guard is the conditional UPDATE itself (race-safe: a release committing after the
      // SELECT above is still not overwritten); the early assert only gives a clearer message.
      try {
        assertPaymentSubmittable(payment.status);
      } catch (err) {
        if (err instanceof DomainError) throw new NonRetryableError(`[finance/payments] ${err.code}: id=${p.id} status=${payment.status}`);
        throw err;
      }
      const updated = await repo.updatePaymentUnlessStatusIn(tx, p.id, p.tenantId, PAYMENT_SUBMIT_BLOCKED_LIST, {
        status: "pending_approval", updatedBy: msg.actorId,
      });
      if (updated === 0) {
        throw new NonRetryableError(`[finance/payments] PAYMENT_NOT_SUBMITTABLE: id=${p.id} changed status concurrently`);
      }
      await audit(tx, msg, "submit_for_eoffice_approval", "payment", p.id);
    });
    // The register LIST is cached per (limit, offset); a bare single-key invalidate left it
    // showing the pre-write status (every row "Queued") while the uncached summary counted
    // pending-approval — drop the whole payment resource (lists + this row).
    await cache.invalidateResource(msg.tenantId, "payment");
  });
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

async function audit(tx: any, msg: any, action: string, resourceType: string, resourceId: string, outcome: "success" | "failure" = "success", detail?: Record<string, unknown>): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "finance", action, resourceType, resourceId, outcome, ...(detail ?? {}) },
  });
}
