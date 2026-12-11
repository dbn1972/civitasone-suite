import { NonRetryableError, type Queue } from "@civitasone/queue";
import { randomUUID } from "node:crypto";
import { pino } from "pino";
import { financeBillCreate, financeBillRejected } from "@civitasone/events/contracts";
import { parseMinor } from "@civitasone/schemas";
import { db } from "../../shared/db.js";
import { markProcessed, enqueue } from "../../shared/outbox.js";
import { COMMANDS, EVENTS, FINANCE_HANDOFF, CONSUMED_EVENTS } from "../../topics.js";
import { measurementBooks, measurements, bills, billItems, billRecoveries, deductionRates, accountCompilations } from "./schema.js";
import { loadDeductionRateRows } from "./repo.js";
import { workProposals } from "../proposal/schema.js";
import {
  calculateNetPayable, billedQuantityExceedsBoq, canCreateBill, canRecordMeasurement, billAmountExceedsAward, billNumberLockKey,
  isTerminalBillStatus, awardBelongsToWork, mbBelongsToBill, billAmountExceedsMeasuredValue,
  computeMeasuredValueMinor, boqItemBelongsToMbWork, isSelfFinalization,
  isValidNextStep, eMbFinalizationSequence, billFinalizationSequence,
  resolveRates, computeDeductionLines, isDeductionHead, DEDUCTION_HEADS,
} from "./domain.js";
import { boqItems } from "../boq/schema.js";
import { calculateBoqAmount } from "../boq/domain.js";
import { awards } from "../tender/schema.js";
import { eq, and, inArray, isNull, sql } from "drizzle-orm";

const AUDIT_TOPIC = "audit.event.record";
const log = pino({ name: "works-billing-consumer" });

/**
 * UAT b10 F94: the finance expense head for a works RA bill, as a CODE that finance resolves in the bill tenant's own
 * chart of accounts (never a literal head id, which exists for one tenant only). Default 2202 is the head the old
 * literal id pointed at.
 */
export function worksBillHeadCode(): string | undefined {
  // B3: with no configured code, send none: finance (which owns the chart) resolves the tenant template default bill head
  // (govt 2202, commercial / nonprofit 5400), so works holds no chart logic.
  const configured = process.env.WORKS_FINANCE_BILL_HEAD_CODE?.trim();
  return configured ? configured : undefined;
}

export function registerBillingConsumers(q: Queue): void {
  q.subscribe(COMMANDS.mbIssue, async (msg) => {
    await db.transaction(async (tx) => {
      const ok = await markProcessed(tx, msg.messageId);
      if (!ok) return;

      const p = msg.payload as Record<string, unknown>;
      const workId = p.workId as string;
      const awardId = p.awardId as string;

      // Same family as the bug #2 award/work check on bill create: an MB
      // must be issued against an award that actually belongs to the work,
      // otherwise a later bill could (via mbBelongsToBill) launder a
      // different work's measured value through this MB.
      const awardRows = await tx.select().from(awards)
        .where(and(eq(awards.tenantId, msg.tenantId), eq(awards.id, awardId)))
        .limit(1);
      const award = awardRows[0];
      if (!award) throw new NonRetryableError("AWARD_NOT_FOUND: award record not found for MB issue");
      if (!awardBelongsToWork(award, workId)) {
        throw new NonRetryableError("AWARD_WORK_MISMATCH: cited award does not belong to this work");
      }

      // GAP-WORKS-BILLING-NEW-MB-03: MB number unique per work, re-checked in
      // the same transaction as the insert (the route pre-check can race).
      const dup = await tx.select({ id: measurementBooks.id }).from(measurementBooks)
        .where(and(
          eq(measurementBooks.tenantId, msg.tenantId),
          eq(measurementBooks.workId, workId),
          eq(measurementBooks.mbNumber, (p.mbNumber as string).trim()),
        ))
        .limit(1);
      if (dup.length > 0) throw new NonRetryableError("DUPLICATE_MB_NUMBER: MB number already used for this work");

      await tx.insert(measurementBooks).values({
        id: p.id as string,
        tenantId: msg.tenantId,
        workId,
        awardId,
        mbNumber: p.mbNumber as string,
        issuedBy: msg.actorId,
        status: "draft",
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      });

      await enqueue(tx, {
        topic: EVENTS.mbIssued,
        eventType: EVENTS.mbIssued,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { id: p.id, workId: p.workId },
      });
      await enqueue(tx, { topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { service: "works-service", action: "process", resourceType: "billing", resourceId: p.id, outcome: "success" } });
    });
  });

  q.subscribe(COMMANDS.mbFinalize, async (msg) => {
    await db.transaction(async (tx) => {
      const ok = await markProcessed(tx, msg.messageId);
      if (!ok) return;

      const { id, nextStatus } = msg.payload as { id: string; nextStatus: string };
      // GAP-WORKS-BILLING-WORKID-03: maker-checker re-enforced in the consumer
      // (the route pre-check can race / be bypassed by a replayed command).
      // GAP-WORKS-BILLING-WORKID-07: the row is locked for the rest of this transaction, so two finalize commands for
      // the same MB (a double click publishes two, each with its own messageId) are serialised and the second one
      // sees the first one's result instead of both applying and both emitting events.
      const mbRows = await tx.select().from(measurementBooks)
        .where(and(eq(measurementBooks.tenantId, msg.tenantId), eq(measurementBooks.id, id)))
        .for("update")
        .limit(1);
      const mbRow = mbRows[0];
      if (!mbRow) throw new NonRetryableError("MB_NOT_FOUND: measurement book not found for finalization");
      if (isSelfFinalization(msg.actorId, { createdBy: mbRow.createdBy, issuedBy: mbRow.issuedBy })) {
        throw new NonRetryableError("SELF_APPROVAL_FORBIDDEN: The issuer of a measurement book cannot finalize it (maker-checker rule)");
      }
      // Already at the requested step: an idempotent replay. Applied once, so no second status write, event or audit row.
      if (mbRow.status === nextStatus) return;
      if (!isValidNextStep(mbRow.status, nextStatus, eMbFinalizationSequence())) {
        throw new NonRetryableError(`INVALID_STEP: Cannot transition from '${mbRow.status}' to '${nextStatus}'`);
      }
      await tx.update(measurementBooks)
        .set({ status: nextStatus })
        .where(and(eq(measurementBooks.tenantId, msg.tenantId), eq(measurementBooks.id, id)));

      await enqueue(tx, {
        topic: EVENTS.mbFinalized,
        eventType: EVENTS.mbFinalized,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { id, status: nextStatus },
      });
      await enqueue(tx, { topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { service: "works-service", action: "finalize", resourceType: "mb", resourceId: id, outcome: "success" } });
    });
  });

  q.subscribe(COMMANDS.billCreate, async (msg) => {
    await db.transaction(async (tx) => {
      const ok = await markProcessed(tx, msg.messageId);
      if (!ok) return;

      const p = msg.payload as Record<string, unknown>;
      const workId = p.workId as string;
      const awardId = p.awardId as string;
      const mbId = p.mbId as string | undefined;

      // The route validates the amounts (shared/validators.ts); re-checked here so a directly published command cannot
      // book a zero or negative gross, or a negative deduction, as a bill.
      const gross = parseMinor(p.grossAmountMinor as string | number | bigint);
      // D4c #37: when the maker sent statutory deduction lines they ARE the bill's deductions (a deductionsMinor that
      // disagrees is refused rather than silently preferring one); without lines the bill keeps its plain figure.
      let lines = (p.recoveries as Array<{ recoveryType: string; amountMinor: string | number | bigint; remarks?: string }> | undefined) ?? [];
      const explicitDeductions = p.deductionsMinor === undefined || p.deductionsMinor === null ? null : parseMinor(p.deductionsMinor as string | number | bigint);
      // The division-else-tenant-else-built-in rates for this work (read once; shared by the defaulting below and the
      // computed-vs-charged column further down).
      let ratesCache: ReturnType<typeof resolveRates> | null = null;
      const billRates = async () => {
        if (ratesCache) return ratesCache;
        const proposalRows = await tx.select({ divisionId: workProposals.executingDivisionId }).from(workProposals)
          .where(and(eq(workProposals.tenantId, msg.tenantId), eq(workProposals.id, workId))).limit(1);
        const divisionId = proposalRows[0]?.divisionId ?? null;
        ratesCache = resolveRates(await loadDeductionRateRows(tx, msg.tenantId, divisionId), divisionId);
        return ratesCache;
      };
      // WRK-N5: a bill that carries neither deduction lines nor an explicit deductionsMinor gets the default
      // statutory deductions (SD, TDS, cess, retention at the division / tenant / built-in rate) applied server-side,
      // so the committed bill matches what the preview showed. A caller that sends lines, or an explicit figure
      // (including "0"), keeps full control.
      if (lines.length === 0 && explicitDeductions === null && gross > 0n) {
        lines = computeDeductionLines(gross, await billRates()).map((l) => ({
          recoveryType: l.head, amountMinor: l.amountMinor, remarks: "Default statutory rate applied by the server",
        }));
      }
      const lineAmounts = lines.map((l) => {
        if (!isDeductionHead(l.recoveryType)) throw new NonRetryableError(`INVALID_DEDUCTION_HEAD: '${l.recoveryType}' is not a statutory deduction head`);
        const amount = parseMinor(l.amountMinor);
        if (amount < 0n) throw new NonRetryableError("INVALID_AMOUNT: a deduction line cannot be negative");
        return amount;
      });
      if (new Set(lines.map((l) => l.recoveryType)).size !== lines.length) {
        throw new NonRetryableError("DUPLICATE_DEDUCTION_HEAD: each deduction head may appear only once on a bill");
      }
      const linesTotal = lineAmounts.reduce((a, b) => a + b, 0n);
      if (lines.length > 0 && explicitDeductions !== null && explicitDeductions !== linesTotal) {
        throw new NonRetryableError("DEDUCTIONS_MISMATCH: deductionsMinor does not equal the sum of the deduction lines");
      }
      const deductions = lines.length > 0 ? linesTotal : (explicitDeductions ?? 0n);
      if (lines.length > 0 && linesTotal > gross) {
        throw new NonRetryableError("DEDUCTIONS_EXCEED_GROSS: the deduction lines add up to more than the bill gross amount");
      }
      if (gross <= 0n) throw new NonRetryableError("INVALID_AMOUNT: bill gross amount must be greater than zero");
      if (deductions < 0n) throw new NonRetryableError("INVALID_AMOUNT: bill deductions cannot be negative");

      // A bill number is unique within a work. Serialise bill creation per (tenant, work) for the rest of this
      // transaction (released at commit/rollback) so two concurrent creates cannot both pass the duplicate check below,
      // including when they cite different MBs (the MB row lock further down only serialises bills on the SAME MB).
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${billNumberLockKey(msg.tenantId, workId)}, 0))`);

      // FR-BIL-012 + bug #2 (defense-in-depth — also enforced pre-enqueue in
      // billing/routes.ts): the cited award must exist AND actually belong
      // to the work being billed.
      const awardRows = await tx.select().from(awards)
        .where(and(eq(awards.tenantId, msg.tenantId), eq(awards.id, awardId)))
        .limit(1);
      const award = awardRows[0];
      if (!award) throw new NonRetryableError("AWARD_NOT_FOUND: award record not found for bill create");
      if (!awardBelongsToWork(award, workId)) {
        throw new NonRetryableError("AWARD_WORK_MISMATCH: cited award does not belong to this work");
      }

      // No-3-way-match gate (bug #1, defense-in-depth): a bill must reference
      // a real, finalized MB that belongs to this same work/award, and its
      // gross amount must not exceed the value of work actually measured
      // against that MB.
      if (!mbId) {
        throw new NonRetryableError("MB_REQUIRED: bill creation requires a valid mbId");
      }
      // Code-review fix (double-billing gap): lock the MB row for the rest
      // of this transaction. Without this, two concurrent billCreate
      // transactions citing the same mbId can each read "0 prior bills
      // against this MB", both pass the measured-value check below, and
      // both commit — double-billing the same measured work. FOR UPDATE
      // serializes them: the second transaction blocks here until the
      // first commits (or rolls back), then re-reads and sees the first
      // transaction's already-inserted bill, so its own prior-bills-by-mb
      // sum is correct and the check below closes the race. (This also
      // naturally serializes against a concurrent mbFinalize on the same
      // row, which takes an equivalent implicit lock via UPDATE.)
      const mbRows = await tx.select().from(measurementBooks)
        .where(and(eq(measurementBooks.tenantId, msg.tenantId), eq(measurementBooks.id, mbId)))
        .for("update")
        .limit(1);
      const mb = mbRows[0];
      if (!mb || !canCreateBill(mb.status)) {
        throw new NonRetryableError("MB_INVALID_STATUS: measurement book missing or not in allowed status for bill creation");
      }
      if (!mbBelongsToBill(mb, workId, awardId)) {
        throw new NonRetryableError("MB_WORK_MISMATCH: referenced measurement book does not belong to this work/award");
      }

      const mbMeasurements = await tx.select().from(measurements)
        .where(and(eq(measurements.tenantId, msg.tenantId), eq(measurements.mbId, mbId)));
      const boqItemIds = [...new Set(mbMeasurements.map((m) => m.boqItemId))];
      const boqRows = boqItemIds.length > 0
        ? await tx.select().from(boqItems)
            .where(and(eq(boqItems.tenantId, msg.tenantId), inArray(boqItems.id, boqItemIds)))
        : [];
      const rateByBoqItem = new Map(boqRows.map((b) => [b.id, b.rate]));
      const measuredValueMinor = computeMeasuredValueMinor(mbMeasurements, rateByBoqItem);

      const netPayable = calculateNetPayable(gross, deductions);

      // Code-review fix (double-billing gap): cumulative gross ALREADY
      // billed against this SAME mbId (prior bills) + this bill must not
      // exceed the MB's measured value — otherwise a second bill citing an
      // already-fully-billed MB recomputes the identical measured value and
      // passes independently. Read happens after the FOR UPDATE lock above,
      // so this sees every previously-committed bill against this MB.
      const priorBillsAgainstMb = await tx.select().from(bills)
        .where(and(eq(bills.tenantId, msg.tenantId), eq(bills.mbId, mbId)));
      const priorBilledAgainstMb = priorBillsAgainstMb.reduce(
        (sum, row) => sum + (row.grossAmountMinor ?? 0n),
        0n,
      );
      if (billAmountExceedsMeasuredValue(priorBilledAgainstMb, gross, measuredValueMinor)) {
        throw new NonRetryableError("MEASURED_VALUE_EXCEEDED: bill gross amount plus amount already billed against this MB exceeds the value of work measured against it");
      }

      // FR-BIL-012: cumulative gross billed amount must not exceed award ceiling.
      const priorBillRows = await tx.select().from(bills)
        .where(and(eq(bills.tenantId, msg.tenantId), eq(bills.workId, workId)));
      const wantedNumber = String(p.billNumber ?? "").trim().toLowerCase();
      if (priorBillRows.some((row) => String(row.billNumber ?? "").trim().toLowerCase() === wantedNumber)) {
        throw new NonRetryableError("DUPLICATE_BILL_NUMBER: bill number already used for this work");
      }
      const priorBilledGross = priorBillRows.reduce(
        (sum, row) => sum + (row.grossAmountMinor ?? 0n),
        0n,
      );
      if (billAmountExceedsAward(priorBilledGross, gross, award.acceptedAmountMinor)) {
        throw new NonRetryableError("AWARD_CEILING_EXCEEDED: cumulative billed amount exceeds award ceiling");
      }

      const billId = p.id as string;
      await tx.insert(bills).values({
        id: billId,
        tenantId: msg.tenantId,
        workId,
        awardId,
        mbId,
        billMode: p.billMode as string,
        billNumber: p.billNumber as string,
        grossAmountMinor: gross,
        deductionsMinor: deductions,
        netPayableMinor: netPayable,
        status: "draft",
        createdBy: msg.actorId,
      });

      // No-3-way-match fix: populate bill_items from the MB's measurements —
      // a real, queryable link from bill → BoQ item → measured quantity,
      // not just a ceiling check.
      // D4c #37: one bill_recoveries row per supplied head. The rate and amount the server computes from the
      // division's (else tenant, else built-in) rate sit beside the maker's amount, so the checker sees any adjustment.
      if (lines.length > 0) {
        const rates = await billRates();
        const computed = new Map(computeDeductionLines(gross, rates).map((l) => [l.head, l]));
        for (const [i, l] of lines.entries()) {
          const c = computed.get(l.recoveryType as (typeof DEDUCTION_HEADS)[number])!;
          await tx.insert(billRecoveries).values({
            id: randomUUID(),
            tenantId: msg.tenantId,
            billId,
            recoveryType: l.recoveryType,
            amountMinor: lineAmounts[i]!,
            remarks: l.remarks ?? null,
            rateBps: c.rateBps,
            computedAmountMinor: c.amountMinor,
            createdBy: msg.actorId,
            updatedBy: msg.actorId,
          });
        }
      }

      for (const m of mbMeasurements) {
        const rate = rateByBoqItem.get(m.boqItemId);
        if (rate === undefined) continue;
        const quantity = Number(m.quantity);
        await tx.insert(billItems).values({
          id: randomUUID(),
          tenantId: msg.tenantId,
          billId,
          boqItemId: m.boqItemId,
          quantity: String(quantity),
          rate,
          amountMinor: calculateBoqAmount(rate, quantity),
          createdBy: msg.actorId,
          updatedBy: msg.actorId,
        });
      }

      await enqueue(tx, {
        topic: EVENTS.billCreated,
        eventType: EVENTS.billCreated,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { id: p.id, workId: p.workId, netPayableMinor: netPayable.toString() },
      });
      await enqueue(tx, { topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { service: "works-service", action: "create", resourceType: "bill", resourceId: p.id, outcome: "success" } });
    });
  });

  // D4c #37: set the default statutory deduction rates of one executing division (or the tenant-wide default). The
  // markProcessed marker, the guarded upsert and the audit row share one transaction; a replay changes nothing.
  q.subscribe(COMMANDS.deductionRateSet, async (msg) => {
    await db.transaction(async (tx) => {
      const ok = await markProcessed(tx, msg.messageId);
      if (!ok) return;

      const p = msg.payload as { divisionId?: string | null; rates: Array<{ head: string; rateBps: number }> };
      const divisionId = p.divisionId ?? null;
      if (!Array.isArray(p.rates) || p.rates.length === 0) throw new NonRetryableError("INVALID_RATES: at least one rate is required");
      for (const r of p.rates) {
        if (!isDeductionHead(r.head)) throw new NonRetryableError(`INVALID_DEDUCTION_HEAD: '${r.head}' is not a statutory deduction head`);
        if (!Number.isInteger(r.rateBps) || r.rateBps < 0 || r.rateBps > 10000) throw new NonRetryableError("INVALID_RATE: a rate must be 0 to 10000 basis points");
      }
      // Serialise writers of the same scope so the select-then-write below cannot race into a duplicate row.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`deduction-rates:${msg.tenantId}:${divisionId ?? "default"}`}, 0))`);
      for (const r of p.rates) {
        const existing = await tx.select({ id: deductionRates.id }).from(deductionRates)
          .where(and(
            eq(deductionRates.tenantId, msg.tenantId),
            divisionId ? eq(deductionRates.divisionId, divisionId) : isNull(deductionRates.divisionId),
            eq(deductionRates.head, r.head),
          )).limit(1);
        if (existing[0]) {
          await tx.update(deductionRates)
            .set({ rateBps: r.rateBps, updatedBy: msg.actorId, updatedAt: new Date(), version: sql`${deductionRates.version} + 1` })
            .where(and(eq(deductionRates.tenantId, msg.tenantId), eq(deductionRates.id, existing[0].id)));
        } else {
          await tx.insert(deductionRates).values({
            tenantId: msg.tenantId, divisionId, head: r.head, rateBps: r.rateBps, createdBy: msg.actorId, updatedBy: msg.actorId,
          });
        }
      }
      await enqueue(tx, { topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { service: "works-service", action: "update", resourceType: "deduction_rates", resourceId: divisionId ?? "tenant-default", outcome: "success" } });
    });
  });

  // billFinalize involves DB write, tax calculation, PDF/invoice generation;
  // 300s timeout prevents redelivery while the first handler is still running.
  q.subscribe(COMMANDS.billFinalize, async (msg) => {
    await db.transaction(async (tx) => {
      const ok = await markProcessed(tx, msg.messageId);
      if (!ok) return;

      const { id, nextStatus } = msg.payload as { id: string; nextStatus: string };

      // GAP-WORKS-BILLING-WORKID-07: lock the bill row, then re-check its CURRENT step. Two finalize commands for the
      // same step (each carries its own messageId, so markProcessed cannot dedupe them) are serialised; the second is
      // a no-op replay, so a double DO-finalize cannot raise a second finance hand-off with a fresh financeBillId.
      const billRows = await tx.select().from(bills)
        .where(and(eq(bills.tenantId, msg.tenantId), eq(bills.id, id)))
        .for("update")
        .limit(1);
      const bill = billRows[0];
      if (!bill) throw new NonRetryableError("BILL_NOT_FOUND: bill record not found for finalization");
      if (isSelfFinalization(msg.actorId, { createdBy: bill.createdBy })) {
        throw new NonRetryableError("SELF_APPROVAL_FORBIDDEN: The creator of a bill cannot finalize it (maker-checker rule)");
      }
      if (bill.status === nextStatus) return;
      if (!isValidNextStep(bill.status, nextStatus, billFinalizationSequence())) {
        throw new NonRetryableError(`INVALID_STEP: Cannot transition from '${bill.status}' to '${nextStatus}'`);
      }

      await tx.update(bills)
        .set({ status: nextStatus, ...(isTerminalBillStatus(nextStatus) ? { financeStatus: "sent", financeRejectionCode: null, financeRejectionReason: null, financeRejectedAt: null } : {}) })
        .where(and(eq(bills.tenantId, msg.tenantId), eq(bills.id, id)));

      await enqueue(tx, {
        topic: EVENTS.billFinalized,
        eventType: EVENTS.billFinalized,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { id, status: nextStatus },
      });
      await enqueue(tx, { topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { service: "works-service", action: "finalize", resourceType: "bill", resourceId: id, outcome: "success" } });

      // Finance hand-off: DO-finalized RA bill → draft vendor bill in finance-service.
      if (isTerminalBillStatus(nextStatus)) {
        const awardRows = await tx.select().from(awards)
          .where(and(eq(awards.tenantId, msg.tenantId), eq(awards.id, bill.awardId)))
          .limit(1);
        const award = awardRows[0];
        // UAT b10 F93: the payee is the award's contractor (a uuid), never the namespaced "works_award:<id>" string
        // that finance's vendor-uuid contract rejected, so no works bill ever reached finance. An award with no
        // contractor link cannot be paid: refuse the DO-finalization loudly instead of raising a bill finance must drop.
        if (!award?.contractorId) {
          log.error({ tenantId: msg.tenantId, billId: bill.id, awardId: bill.awardId, code: "AWARD_NO_CONTRACTOR" },
            "works bill DO-finalization refused: the award has no contractor, so finance has no payee");
          throw new NonRetryableError(`AWARD_NO_CONTRACTOR: award ${bill.awardId} has no contractor; link one before the DO finalizes the bill`);
        }
        const financeBillId = randomUUID();

        await enqueue(tx, {
          topic: FINANCE_HANDOFF.billCreate,
          eventType: FINANCE_HANDOFF.billCreate,
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          // Built through the shared contract (@civitasone/events/contracts) that finance validates against.
          payload: financeBillCreate.build({
            id: financeBillId,
            tenantId: msg.tenantId,
            billNo: bill.billNumber,
            vendorId: award.contractorId,
            ...(worksBillHeadCode() ? { headCode: worksBillHeadCode() as string } : {}),
            grossMinor: bill.grossAmountMinor.toString(),
            netMinor: bill.netPayableMinor.toString(),
            currency: "INR",
            deductions: [],
            poRef: `works_award:${bill.awardId}`,
            grnRef: `works_bill:${bill.id}`,
            billDate: new Date().toISOString().slice(0, 10),
            contractorName: award.contractorName ?? null,
            workId: bill.workId,
            worksBillId: bill.id,
          }),
        });
      }
    });
  }, { visibilityTimeout: 300 });

  // UAT b10 F93: finance refused the bill this service raised. Record it on the works bill's audit trail and raise an
  // error log, so a DO-finalized bill that never became a finance bill is visible instead of silently missing.
  q.subscribe(CONSUMED_EVENTS.financeBillRejected, async (msg) => {
    const checked = financeBillRejected.validate(msg.payload);
    if (!checked.ok) throw new NonRetryableError("SCHEMA_VIOLATION: finance.bill.rejected payload does not match the contract");
    const p = financeBillRejected.payload(msg);
    if (!p.worksBillId) return; // a bill some other producer raised (e.g. a GRN bill), not ours
    log.error({ tenantId: msg.tenantId, worksBillId: p.worksBillId, financeBillId: p.billId, code: p.code },
      "finance rejected the bill raised for a DO-finalized works bill");
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // Visible on the bill itself (bill API + web bill page), not only in the audit trail.
      await tx.update(bills)
        .set({ financeStatus: "rejected", financeRejectionCode: p.code.slice(0, 64), financeRejectionReason: p.reason, financeRejectedAt: new Date() })
        .where(and(eq(bills.tenantId, msg.tenantId), eq(bills.id, p.worksBillId!)));
      await enqueue(tx, {
        topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          service: "works-service", action: "finance_handoff_rejected", resourceType: "bill", resourceId: p.worksBillId,
          outcome: "failure", reason: p.code, metadata: { financeBillId: p.billId, code: p.code },
        },
      });
    });
  });

  // ORPHAN FIX: record a measurement line against an MB. Enforces
  // FR-BIL-011 — billed quantity may not exceed the approved BoQ quantity.
  q.subscribe(COMMANDS.measurementRecord, async (msg) => {
    await db.transaction(async (tx) => {
      const ok = await markProcessed(tx, msg.messageId);
      if (!ok) return;

      const p = msg.payload as Record<string, unknown>;
      const mbId = p.mbId as string;
      const boqItemId = p.boqItemId as string;
      const quantity = Number(p.quantity as number);

      // Lock the MB row so a concurrent finalize cannot move it past draft between this check and the insert below.
      const mbRows = await tx.select().from(measurementBooks)
        .where(and(eq(measurementBooks.tenantId, msg.tenantId), eq(measurementBooks.id, mbId)))
        .for("update")
        .limit(1);
      const mb = mbRows[0];
      if (!mb) {
        throw new NonRetryableError("MB_NOT_FOUND: measurement references non-existent measurement book");
      }
      if (!canRecordMeasurement(mb.status)) {
        throw new NonRetryableError(`MB_NOT_OPEN: measurement book status is '${mb.status}'; measurements can only be recorded while it is 'draft'`);
      }

      const boqRows = await tx.select().from(boqItems)
        .where(and(eq(boqItems.tenantId, msg.tenantId), eq(boqItems.id, boqItemId)))
        .limit(1);
      const boq = boqRows[0];
      if (!boq) {
        throw new NonRetryableError("INVALID_BOQ_REF: measurement references non-existent BoQ item");
      }

      // Bug fix (works-cross-entity-integrity #1, CRITICAL, defense-in-depth
      // — also enforced pre-enqueue in billing/routes.ts): the cited BoQ
      // item must belong to the same work as the MB it's being recorded
      // against. Without this, a caller can cite an unrelated work's BoQ
      // item (with its own rate) while recording against THIS work's MB,
      // laundering that borrowed rate into this MB's measured-value ceiling
      // — which bills against this work are later checked against.
      if (!boqItemBelongsToMbWork(boq, mb)) {
        throw new NonRetryableError("BOQ_WORK_MISMATCH: cited BoQ item does not belong to this MB's work");
      }

      // FR-BIL-011: enforce the CUMULATIVE billing ceiling. Sum every prior
      // measurement recorded against this BoQ item, add the current quantity,
      // and reject if the running total exceeds the approved BoQ quantity.
      const priorMeasurements = await tx.select().from(measurements)
        .where(and(eq(measurements.tenantId, msg.tenantId), eq(measurements.boqItemId, boqItemId)));
      const priorBilled = priorMeasurements.reduce((sum, r) => sum + Number(r.quantity ?? 0), 0);
      const cumulative = priorBilled + quantity;
      if (billedQuantityExceedsBoq(cumulative, Number(boq.quantity))) {
        throw new NonRetryableError("BOQ_QUANTITY_EXCEEDED: cumulative measurement exceeds approved BoQ quantity");
      }

      await tx.insert(measurements).values({
        id: p.id as string,
        tenantId: msg.tenantId,
        mbId: p.mbId as string,
        boqItemId,
        quantity: String(quantity),
        numberVal: p.numberVal !== undefined ? String(p.numberVal) : null,
        lengthVal: p.lengthVal !== undefined ? String(p.lengthVal) : null,
        breadthVal: p.breadthVal !== undefined ? String(p.breadthVal) : null,
        depthVal: p.depthVal !== undefined ? String(p.depthVal) : null,
        remarks: (p.remarks as string) ?? null,
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      });

      await enqueue(tx, {
        topic: EVENTS.measurementRecorded,
        eventType: EVENTS.measurementRecorded,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { id: p.id, mbId: p.mbId, boqItemId },
      });
      await enqueue(tx, { topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { service: "works-service", action: "process", resourceType: "billing", resourceId: p.id, outcome: "success" } });
    });
  });

  // ORPHAN FIX: compile a monthly account for submission to DAG.
  q.subscribe(COMMANDS.accountCompile, async (msg) => {
    await db.transaction(async (tx) => {
      const ok = await markProcessed(tx, msg.messageId);
      if (!ok) return;

      const p = msg.payload as Record<string, unknown>;
      await tx.insert(accountCompilations).values({
        id: p.id as string,
        tenantId: msg.tenantId,
        month: p.month as number,
        year: p.year as number,
        status: "compiled",
        submittedTo: (p.submittedTo as string) ?? null,
      });

      await enqueue(tx, {
        topic: EVENTS.accountCompiled,
        eventType: EVENTS.accountCompiled,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { id: p.id, month: p.month, year: p.year },
      });
      await enqueue(tx, { topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { service: "works-service", action: "process", resourceType: "billing", resourceId: p.id, outcome: "success" } });
    });
  });
}
