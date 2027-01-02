import { and, eq, inArray } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";
import { registerCommand, refuse } from "../../shared/handler.js";
import { mustGet, transition } from "../../shared/rows.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { preferences, preferenceItems, requests, draws, cycles, type RequestRow, type PreferenceRow, type CycleRow } from "../movement/schema.js";
import { submitPreferencePayload, counselPayload, drawPayload } from "./validators.js";
import { DRAW_ALGORITHM, derivedSeed, runDraw } from "./domain.js";

export function registerPreferenceConsumers(queue: Queue): void {
  // Ranked station preferences — only an ELIGIBLE request may rank posts; one preference set per employee per cycle.
  registerCommand(queue, COMMANDS.submitPreference, {
    schema: submitPreferencePayload,
    resourceType: "preference",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const req = await mustGet<RequestRow>(h.tx, requests, p.requestId, h.tenantId, "REQUEST_NOT_FOUND");
      if (req.status !== "eligible") throw refuse("REQUEST_NOT_ELIGIBLE", { requestId: p.requestId, status: req.status });
      const existing = await h.tx
        .select({ id: preferences.id })
        .from(preferences)
        .where(and(eq(preferences.cycleId, req.cycleId), eq(preferences.employeeId, req.employeeId)))
        .limit(1);
      if (existing.length > 0) throw refuse("PREFERENCE_ALREADY_SUBMITTED", { employeeId: req.employeeId });
      const audit = { createdBy: h.actorId, updatedBy: h.actorId };
      await h.tx.insert(preferences).values({
        id: p.id,
        tenantId: h.tenantId,
        jurisdictionUnitId: req.jurisdictionUnitId,
        status: "submitted",
        cycleId: req.cycleId,
        employeeId: req.employeeId,
        ...audit,
      });
      await h.tx.insert(preferenceItems).values(
        p.items.map((i) => ({
          tenantId: h.tenantId,
          jurisdictionUnitId: req.jurisdictionUnitId,
          status: "active",
          preferenceId: p.id,
          postId: i.postId,
          rank: i.rank,
          ...audit,
        })),
      );
      await h.emit(EVENTS.preferenceSubmitted, {
        preferenceId: p.id,
        cycleId: req.cycleId,
        employeeId: req.employeeId,
        itemCount: p.items.length,
      });
      await h.audit({ action: "preference.submit", resourceType: "preference", resourceId: p.id, details: { itemCount: p.items.length } });
    },
  });

  // Counselling session record (submitted -> counselled); a 'revised' outcome may replace the ranking.
  registerCommand(queue, COMMANDS.counselPreference, {
    schema: counselPayload,
    resourceType: "preference",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      if (p.outcome === "revised" && !p.revisedItems) throw refuse("REVISED_ITEMS_REQUIRED");
      const pref = await transition<PreferenceRow>(h.tx, preferences, p.id, h.tenantId, h.actorId, ["submitted"], {
        status: "counselled",
        counselling: {
          sessionOn: p.sessionOn,
          counsellorId: h.actorId,
          outcome: p.outcome,
          ...(p.notes ? { notes: p.notes } : {}),
        },
      });
      if (p.outcome === "revised" && p.revisedItems) {
        await h.tx.delete(preferenceItems).where(and(eq(preferenceItems.preferenceId, p.id), eq(preferenceItems.tenantId, h.tenantId)));
        await h.tx.insert(preferenceItems).values(
          p.revisedItems.map((i) => ({
            tenantId: h.tenantId,
            jurisdictionUnitId: pref.jurisdictionUnitId,
            status: "active",
            preferenceId: p.id,
            postId: i.postId,
            rank: i.rank,
            createdBy: h.actorId,
            updatedBy: h.actorId,
          })),
        );
      }
      await h.audit({ action: "preference.counsel", resourceType: "preference", resourceId: p.id, details: { outcome: p.outcome } });
    },
  });

  // Deterministic, auditable draw for a contested post. Candidates = employees whose preference set ranks the post
  // AND whose request is eligible. The seed, candidate list and winners are stored; a re-draw is refused.
  registerCommand(queue, COMMANDS.executeDraw, {
    schema: drawPayload,
    resourceType: "draw",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const cycle = await mustGet<CycleRow>(h.tx, cycles, p.cycleId, h.tenantId, "CYCLE_NOT_FOUND");
      const prior = await h.tx
        .select({ id: draws.id })
        .from(draws)
        .where(and(eq(draws.cycleId, p.cycleId), eq(draws.postId, p.postId)))
        .limit(1);
      if (prior.length > 0) throw refuse("DRAW_ALREADY_EXECUTED", { postId: p.postId });
      const eligible = await h.tx
        .select({ employeeId: requests.employeeId })
        .from(requests)
        .where(and(eq(requests.cycleId, p.cycleId), eq(requests.status, "eligible")));
      const eligibleIds = eligible.map((e) => e.employeeId);
      let candidates: string[] = [];
      if (eligibleIds.length > 0) {
        const rows = await h.tx
          .select({ employeeId: preferences.employeeId })
          .from(preferenceItems)
          .innerJoin(preferences, eq(preferences.id, preferenceItems.preferenceId))
          .where(
            and(
              eq(preferences.cycleId, p.cycleId),
              inArray(preferences.status, ["submitted", "counselled"]),
              eq(preferenceItems.postId, p.postId),
              inArray(preferences.employeeId, eligibleIds),
            ),
          );
        candidates = rows.map((r) => r.employeeId);
      }
      if (candidates.length === 0) throw refuse("NO_DRAW_CANDIDATES", { postId: p.postId });
      // DEFAULT is the pure derivedSeed(cycle, post) so no one can pick a favourable seed. An explicit override is kept and
      // audited as such. OWNER DECISION: make a witnessed/published seed mandatory (and who may supply it).
      const seed = p.seed ?? derivedSeed(p.cycleId, p.postId);
      const result = runDraw(seed, p.postId, candidates, p.vacancies);
      await h.tx.insert(draws).values({
        id: p.id,
        tenantId: h.tenantId,
        jurisdictionUnitId: cycle.jurisdictionUnitId,
        status: "completed",
        cycleId: p.cycleId,
        postId: p.postId,
        vacancies: p.vacancies,
        seed,
        algorithm: DRAW_ALGORITHM,
        candidates: result.candidates,
        winners: result.winners,
        resultHash: result.resultHash,
        createdBy: h.actorId,
        updatedBy: h.actorId,
      });
      await h.audit({
        action: "draw.execute",
        resourceType: "draw",
        resourceId: p.id,
        details: { postId: p.postId, seed, seedSource: p.seed === undefined ? "derived" : "supplied", algorithm: DRAW_ALGORITHM, winners: result.winners.length, resultHash: result.resultHash },
      });
    },
  });
}
