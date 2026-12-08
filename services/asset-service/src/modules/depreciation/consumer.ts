import { randomUUID } from "node:crypto";
import type { Queue } from "@civitasone/queue";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed, CommandRefusal } from "../../shared/outbox.js";
import { subscribeRecorded, recordSuccess } from "../../shared/command-results.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as registerRepo from "../register/repo.js";
import { computeMonthlyDep, generatePeriods, applyDepreciationPosting } from "./domain.js";
import { uuidV5 } from "../../shared/ids.js";

const AUDIT_TOPIC = "audit.event.record";
const GL_TOPIC    = "finance.gl.post";

export function registerDepreciationConsumers(rawQueue: Queue): void {
  // #146 regression fix: run every handler inside the message tenant context so
  // NOBYPASSRLS + FORCE RLS accepts consumer writes (telephony PR #152 pattern).
  const queue = tenantScoped(rawQueue);
  subscribeRecorded(queue, COMMANDS.depSchedule, async (msg) => {
    const p = msg.payload as {
      id: string; assetId: string; tenantId: string; method: string; startDate: string;
      depBook?: string;
    };
    const depBook = p.depBook ?? "company";
    const method = p.method as "SLM" | "WDV";
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) {
        await recordSuccess(tx, msg, COMMANDS.depSchedule, "dep_schedule", p.id);
        return;
      }
      const asset = await registerRepo.findAssetByIdTx(tx, p.assetId, p.tenantId);
      if (!asset) {
        // DEF-30 (was REL-026 log-only): a missing asset used to be captureError()'d and
        // the whole dual-book schedule silently dropped after the 202. Refuse it
        // instead: non-retryable (a retry cannot make the asset appear), dead-lettered,
        // and recorded as a 'rejected' command result the caller can read.
        throw new CommandRefusal(
          "ASSET_NOT_FOUND",
          { assetId: p.assetId, depBook },
          "ASSET_NOT_FOUND: asset_dep_schedule: assetId not found for dual-book schedule create",
        );
      }
      const usefulLifeYears = asset.usefulLifeYears;
      const ratePercent = depBook === "statutory" ? 25 : Number(asset.depRate);
      const startDate = p.startDate;
      const endDate = new Date(
        new Date(startDate).getFullYear() + usefulLifeYears,
        new Date(startDate).getMonth(),
        1
      ).toISOString().slice(0, 10);

      await repo.insertSchedule(tx, {
        id: p.id, tenantId: p.tenantId, assetId: p.assetId,
        method, rate: String(ratePercent), depBook,
        usefulLifeYears, startDate, endDate,
        originalCostMinor: asset.acquisitionCost,
        salvageMinor: asset.salvageValue,
        currency: asset.currency ?? "INR",
        status: "active",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });

      // P1-2 rounding true-up: bigint truncating division means sum(monthly dep)
      // drifts below (cost - salvage) over the asset's life (SLM), and WDV's
      // geometric decay never reaches salvage exactly. We carry the running book
      // value and, on the FINAL period, post a plug = (bookValue - salvage) so the
      // schedule reconciles exactly: sum(amountMinor) === cost - salvage, and the
      // last bookValueAfterMinor === salvage. Per-period amounts are clamped so we
      // never depreciate below salvage before the end.
      //
      // NOTE: this per-entry `bookValueAfterMinor` is a SCHEDULE PROJECTION only
      // (what book value would be if every period posts in order, with no gaps).
      // It must never be copied onto the asset's own headline `bookValue` — see
      // applyDepreciationPosting() in domain.ts for why, and the depRun handler
      // below for the fix.
      const periods = generatePeriods(startDate, endDate);
      const salvage = asset.salvageValue;
      let bookValue = asset.acquisitionCost;
      for (let i = 0; i < periods.length; i++) {
        const period = periods[i]!;
        const isLast = i === periods.length - 1;
        let amount: bigint;
        if (isLast) {
          // final-period plug: depreciate whatever remains down to salvage
          amount = bookValue - salvage;
          if (amount < 0n) amount = 0n;
        } else {
          amount = computeMonthlyDep(
            method,
            asset.acquisitionCost, salvage,
            bookValue, usefulLifeYears, ratePercent
          );
          // never let a mid-schedule period push book value below salvage
          const maxAmount = bookValue - salvage;
          if (amount > maxAmount) amount = maxAmount > 0n ? maxAmount : 0n;
        }
        bookValue = bookValue - amount;
        if (bookValue < salvage) bookValue = salvage;
        await repo.upsertEntry(tx, {
          id: randomUUID(), tenantId: p.tenantId, assetId: p.assetId,
          scheduleId: p.id, period, depBook,
          amountMinor: amount, currency: asset.currency ?? "INR",
          bookValueAfterMinor: bookValue,
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
      }
      await audit(tx, msg, "create", "dep_schedule", p.id);
      await recordSuccess(tx, msg, COMMANDS.depSchedule, "dep_schedule", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "dep_schedule", p.assetId));
  });

  subscribeRecorded(queue, COMMANDS.depRun, async (msg) => {
    const p = msg.payload as { tenantId: string; period: string; depBook?: string };
    const dueEntries = await repo.findDueEntries(p.tenantId, p.period, p.depBook);
    // DEF-30: an entry that cannot be applied (missing asset) is refused -- its own
    // transaction rolls back, nothing half-posted -- but must not block the other
    // entries of the run, so refusals are collected and the run fails visibly after
    // every other entry has been attempted. Transient errors still throw at once.
    const refused: string[] = [];
    for (const entry of dueEntries) {
      try {
      await db.transaction(async (tx) => {
        // Per-entry idempotency key must be a UUID (the _inbox.processed.message_id
        // column is typed uuid). Derive a deterministic UUIDv5 from the outer
        // messageId + entry id so redeliveries dedupe without a malformed cast.
        if (!(await markProcessed(tx, uuidV5(`${msg.messageId}:${entry.id}`)))) return;
        const glRef = `dep:${entry.depBook}:${entry.assetId}:${entry.period}`;
        // Already posted by a concurrent run: nothing to do (no second GL post).
        if (!(await repo.markEntryPosted(tx, entry.id, p.tenantId, glRef, msg.actorId))) return;
        if (entry.depBook === "company") {
          const asset = await registerRepo.findAssetByIdTx(tx, entry.assetId, p.tenantId);
          if (asset) {
            // Derive both figures from the asset's OWN current accumulatedDep,
            // never from the schedule entry's pre-baked `bookValueAfterMinor`
            // projection (see the long comment on applyDepreciationPosting in
            // domain.ts) — this keeps bookValue and accumulatedDep mutually
            // consistent (bookValue === acquisitionCost - accumulatedDep,
            // clamped to salvage) no matter what order periods actually post in.
            const { bookValueMinor, accumulatedDepMinor } = applyDepreciationPosting(
              {
                acquisitionCostMinor: asset.acquisitionCost,
                salvageValueMinor: asset.salvageValue,
                accumulatedDepMinor: asset.accumulatedDep ?? 0n,
              },
              entry.amountMinor,
            );
            await registerRepo.updateAssetBookValue(
              tx, entry.assetId, p.tenantId,
              bookValueMinor,
              accumulatedDepMinor,
              msg.actorId
            );
          } else {
            // DEF-30 (was REL-026 log-only): the company book value could never advance for
            // this entry while the GL post below still fired -- silent divergence. Refuse
            // it: the entry tx rolls back (entry stays unposted, no GL post).
            throw new CommandRefusal(
              "ASSET_NOT_FOUND",
              { assetId: entry.assetId, period: entry.period },
              "ASSET_NOT_FOUND: asset_dep_run: assetId not found for company book-value update",
            );
          }
        }
        await enqueue(tx, {
          topic: GL_TOPIC, eventType: GL_TOPIC,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            assetId: entry.assetId, period: entry.period,
            depAmountMinor: entry.amountMinor.toString(),
            currency: entry.currency, type: "depreciation",
            depBook: entry.depBook,
          },
        });
        await enqueue(tx, {
          topic: EVENTS.depPosted, eventType: EVENTS.depPosted,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { assetId: entry.assetId, period: entry.period, amount: entry.amountMinor.toString(), depBook: entry.depBook },
        });
        await audit(tx, msg, "dep_post", "dep_entry", entry.id);
      });
      } catch (err) {
        if (!(err instanceof CommandRefusal)) throw err;
        refused.push(entry.id);
        continue;
      }
      // Cache invalidation here must cover every key depreciation/queries.ts's
      // read side actually serves for this asset -- GET .../depreciation
      // (queries.getDepSchedule + queries.getDepEntries) kept returning the
      // pre-run cached copy (postedAt: null on every entry) for up to the
      // cache's TTL after markEntryPosted() had already committed, because
      // only "asset" was invalidated below. dep_schedule/dep_entry are built
      // here with the EXACT same key shape their read side uses (makeKey for
      // the single schedule doc, listKey for the entries list) so a cache hit
      // on either now actually matches what just got invalidated. Self-heals
      // after the TTL either way (04-T5), but there is no reason to accept
      // that window when the write path already knows exactly which asset
      // just posted.
      await cache.invalidate(cache.makeKey(msg.tenantId, "asset", entry.assetId));
      await cache.invalidate(cache.makeKey(msg.tenantId, "dep_schedule", entry.assetId));
      await cache.invalidate(cache.listKey(msg.tenantId, "dep_entry", entry.assetId));
    }
    if (refused.length > 0) {
      throw new CommandRefusal(
        "DEP_RUN_ENTRIES_REFUSED",
        { refusedEntries: refused.length, totalEntries: dueEntries.length },
        `DEP_RUN_ENTRIES_REFUSED: ${refused.length} of ${dueEntries.length} depreciation entries could not be applied (asset missing): ${refused.join(",")}`,
      );
    }
  });
}

async function audit(tx: Parameters<typeof enqueue>[0], msg: { tenantId: string; actorId: string; correlationId: string }, action: string, resourceType: string, resourceId: string): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "asset", action, resourceType, resourceId, outcome: "success" },
  });
}
