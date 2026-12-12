import { pino } from "pino";
import type { Queue } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { writeAudit } from "../../shared/audit.js";
import { cache } from "../../shared/infra.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { emitMunicipalNotification, MUNICIPAL_EVENT_TYPES } from "../../shared/cross-events.js";
import { parsePaymentConfirmed } from "@civitasone/events";
import { COMMANDS, CONSUMED_EVENTS, EVENTS, SERVICE } from "../../topics.js";
import { displayName } from "../../shared/pii-crypto.js";
import * as repo from "./repo.js";
import * as regRepo from "../registrations/repo.js";
import * as committeeRepo from "../committee/repo.js";
import { computeValidUntil, calculateLicenceFeeMinor, generateLicenceNumber, generateVerificationCode } from "./domain.js";

const log = pino({ name: "vendor.licences.consumer" });

function ctxOf(msg: { tenantId: string; actorId: string; correlationId: string }) {
  return { tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
}

export function registerLicenceConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);

  queue.subscribe(COMMANDS.issueLicence, async (msg) => {
    const p = msg.payload as {
      id: string;
      tenantId: string;
      registrationId: string;
      zone: string;
      spotNumber: string;
      validFrom?: string;
      validUntil?: string;
    };
    const verificationCode = generateVerificationCode();
    let licenceNumber = "";
    let refused = false;

    // DEF-03: the licence fee challan is raised when the registration is
    // APPROVED (committee/consumer.ts), and finance confirms payment via
    // finance.payment.confirmed (handler below), which sets
    // vendor_registrations.fee_paid. A licence may only be ISSUED once that
    // confirmed payment is on record -- the route pre-checks this too, but
    // the consumer re-checks so a command published by any other path
    // (or a race) cannot mint an unpaid licence.
    //
    // Read before the transaction, not inside it: regRepo.findById opens
    // its own scopedRead transaction, so calling it inside db.transaction
    // below would nest transactions on the same pool.
    const reg = await regRepo.findById(p.registrationId, msg.tenantId);
    // DEF-57: committee decision is binding (re-checked here for non-route publishers).
    const committee = await committeeRepo.bindingDecision(p.registrationId, msg.tenantId);

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      if (!reg || reg.status !== "approved" || !reg.feePaid) {
        log.warn(
          { registrationId: p.registrationId, found: !!reg, status: reg?.status, feePaid: reg?.feePaid },
          "issueLicence refused: registration missing, not approved, or fee payment not confirmed",
        );
        refused = true;
        return;
      }
      if (committee !== "approved") {
        log.warn({ registrationId: p.registrationId, committee }, "issueLicence refused: Town Vending Committee decision not approved");
        refused = true;
        return;
      }
      // DEF-57: expiry is always set — from the caller's dates, else the configured validity.
      const validFrom = p.validFrom ? new Date(p.validFrom) : new Date();
      const validUntil = p.validUntil ? new Date(p.validUntil) : computeValidUntil(validFrom);
      if (!(validUntil.getTime() > validFrom.getTime())) {
        log.warn({ registrationId: p.registrationId }, "issueLicence refused: validUntil is not after validFrom");
        refused = true;
        return;
      }
      // `Date.now() % 999999` (periodic on ~16.7 minutes) replaced with a
      // real Postgres SEQUENCE reserved inside this same transaction — see
      // repo.ts's nextLicenceNumber for the full rationale.
      licenceNumber = generateLicenceNumber("ULB", await repo.nextLicenceNumber(tx));
      await repo.insertLicence(tx, {
        id: p.id,
        tenantId: msg.tenantId,
        licenceNumber,
        registrationId: p.registrationId,
        status: "active",
        issuedAt: new Date(),
        validFrom,
        validUntil,
        zone: p.zone,
        spotNumber: p.spotNumber,
        verificationCode,
        ownerUserId: reg.ownerUserId,
        // Only reachable with a CONFIRMED payment (guard above).
        feePaid: true,
        feeTransactionId: reg.feeTransactionId,
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.licenceIssued,
        eventType: EVENTS.licenceIssued,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          licenceId: p.id,
          licenceNumber,
          registrationId: p.registrationId,
          zone: p.zone,
          spotNumber: p.spotNumber,
        },
      });
      await emitMunicipalNotification(tx, ctxOf(msg), {
        eventType: MUNICIPAL_EVENT_TYPES.permitIssued,
        recipient: displayName(reg.vendorName, reg.id),
        recipientId: p.id,
        variables: { licenceId: p.id, licenceNumber, zone: p.zone, spotNumber: p.spotNumber },
      });
      await writeAudit(tx, ctxOf(msg), {
        action: "licence.issue",
        resourceType: "vendor_licence",
        resourceId: p.id,
      });
    });
    if (!refused) log.info({ id: p.id, licenceNumber }, "vendor licence issued");
  });

  queue.subscribe(COMMANDS.suspendLicence, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason: string };
    // Two-hop read (licence -> registration -> vendorName), same shape as
    // building-service's permit -> application -> createdBy chain: the
    // licence row itself carries no vendor identity, only registrationId.
    // Both reads happen before the transaction for the same
    // no-nested-transaction reason noted in issueLicence above.
    const licence = await repo.findById(p.id, msg.tenantId);
    const reg = licence ? await regRepo.findById(licence.registrationId, msg.tenantId) : null;
    let applied = false;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ok = await repo.updateStatus(tx, p.id, msg.tenantId, "suspended", msg.actorId);
      if (!ok) return;
      applied = true;
      await enqueue(tx, {
        topic: EVENTS.licenceSuspended,
        eventType: EVENTS.licenceSuspended,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { licenceId: p.id, reason: p.reason },
      });
      if (reg) {
        await emitMunicipalNotification(tx, ctxOf(msg), {
          eventType: MUNICIPAL_EVENT_TYPES.statusChanged,
          recipient: displayName(reg.vendorName, reg.id),
          recipientId: p.id,
          variables: { licenceId: p.id, status: "suspended", reason: p.reason },
        });
      }
      await writeAudit(tx, ctxOf(msg), {
        action: "licence.suspend",
        resourceType: "vendor_licence",
        resourceId: p.id,
      });
    });
    // GET /v1/vendor/licences/:id (licences/routes.ts) reads through a cache
    // that only this write path can invalidate (CLAUDE.md §6).
    if (applied) await cache.invalidate(cache.makeKey(msg.tenantId, "licence", p.id));
  });

  queue.subscribe(COMMANDS.cancelLicence, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason: string };
    const licence = await repo.findById(p.id, msg.tenantId);
    const reg = licence ? await regRepo.findById(licence.registrationId, msg.tenantId) : null;
    let applied = false;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ok = await repo.updateStatus(tx, p.id, msg.tenantId, "cancelled", msg.actorId);
      if (!ok) return;
      applied = true;
      await enqueue(tx, {
        topic: EVENTS.licenceCancelled,
        eventType: EVENTS.licenceCancelled,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { licenceId: p.id, reason: p.reason },
      });
      if (reg) {
        await emitMunicipalNotification(tx, ctxOf(msg), {
          eventType: MUNICIPAL_EVENT_TYPES.statusChanged,
          recipient: displayName(reg.vendorName, reg.id),
          recipientId: p.id,
          variables: { licenceId: p.id, status: "cancelled", reason: p.reason },
        });
      }
      await writeAudit(tx, ctxOf(msg), {
        action: "licence.cancel",
        resourceType: "vendor_licence",
        resourceId: p.id,
      });
    });
    if (applied) await cache.invalidate(cache.makeKey(msg.tenantId, "licence", p.id));
  });

  // DEF-03: the ONLY path that marks a vendor fee paid. finance-service emits
  // finance.payment.confirmed (bank-recon: challan matched to a bank credit)
  // GENERICALLY for every back-linked challan, so we filter to our own
  // sourceService and fail closed on anything malformed or cross-tenant. This
  // service never accepts a caller-typed transaction id as proof of payment.
  // The challan was raised at approval with sourceService="vendor",
  // sourceRef=<registrationId>, amount=calculateLicenceFeeMinor(category).
  queue.subscribe(CONSUMED_EVENTS.paymentConfirmed, async (msg) => {
    const p = parsePaymentConfirmed(msg.payload);
    // Malformed, wrong-service or cross-tenant payloads are ignored.
    if (!p || p.sourceService !== SERVICE || p.tenantId !== msg.tenantId) return;
    // parsePaymentConfirmed defaults a missing currency to INR; fail closed
    // by requiring it to be explicitly present on the raw payload.
    const rawCurrency = (msg.payload as { currency?: unknown }).currency;
    if (rawCurrency !== "INR") {
      log.error({ sourceRef: p.sourceRef, currency: rawCurrency }, "payment.confirmed currency missing/not INR; NOT marking fee paid");
      return;
    }
    const reg = await regRepo.findById(p.sourceRef, msg.tenantId);
    if (!reg) {
      log.warn({ sourceRef: p.sourceRef }, "payment.confirmed for unknown vendor registration; ignored");
      return;
    }
    // Underpayment must not unlock a licence.
    const paid = BigInt(p.amountMinor);
    const expected = calculateLicenceFeeMinor(reg.category);
    if (paid !== expected) {
      log.error(
        { registrationId: reg.id, expected: String(expected), got: p.amountMinor },
        "payment.confirmed amount does not match the licence fee; NOT marking fee paid",
      );
      return;
    }
    const transactionId = (p.challanNo || p.challanId).slice(0, 128);
    let applied = false;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ok = await regRepo.markFeePaid(tx, reg.id, msg.tenantId, transactionId, msg.actorId);
      if (!ok) return; // already paid -> idempotent no-op
      applied = true;
      await enqueue(tx, {
        topic: EVENTS.licenceFeeRecorded,
        eventType: EVENTS.licenceFeeRecorded,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { registrationId: reg.id, transactionId, amountMinor: String(paid) },
      });
      await emitMunicipalNotification(tx, ctxOf(msg), {
        eventType: MUNICIPAL_EVENT_TYPES.statusChanged,
        recipient: displayName(reg.vendorName, reg.id),
        recipientId: reg.id,
        variables: { registrationId: reg.id, status: "fee_paid", transactionId },
      });
      await writeAudit(tx, ctxOf(msg), {
        action: "registration.fee_confirmed",
        resourceType: "vendor_registration",
        resourceId: reg.id,
      });
    });
    if (applied) await cache.invalidate(cache.makeKey(msg.tenantId, "registration", reg.id));
  });
}
