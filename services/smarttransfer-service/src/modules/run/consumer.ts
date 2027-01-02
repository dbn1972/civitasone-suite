import { and, eq, inArray } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";
import { registerCommand, refuse } from "../../shared/handler.js";
import { mustGet, transition } from "../../shared/rows.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import {
  cycles, scenarios, runs, requests, preferences, preferenceItems, draws, assignments, evidence,
  type CycleRow, type ScenarioRow, type RunRow,
} from "../movement/schema.js";
import { createScenarioPayload, runRequestedPayload, solveRequestedPayload } from "./validators.js";
import { POLICY_PACK_HASH, SOLVER_VERSION, snapshotHash, solve, type SolveEntry } from "./domain.js";

export function registerRunConsumers(queue: Queue): void {
  registerCommand(queue, COMMANDS.createScenario, {
    schema: createScenarioPayload,
    resourceType: "scenario",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const cycle = await mustGet<CycleRow>(h.tx, cycles, p.cycleId, h.tenantId, "CYCLE_NOT_FOUND");
      await h.tx.insert(scenarios).values({
        id: p.id,
        tenantId: h.tenantId,
        jurisdictionUnitId: cycle.jurisdictionUnitId,
        status: "active",
        cycleId: p.cycleId,
        name: p.name,
        params: { capacity: p.capacity },
        createdBy: h.actorId,
        updatedBy: h.actorId,
      });
      await h.emit(EVENTS.scenarioCreated, { scenarioId: p.id, cycleId: p.cycleId, name: p.name, weightsRef: p.id });
      await h.audit({ action: "scenario.create", resourceType: "scenario", resourceId: p.id, details: { name: p.name } });
    },
  });

  // Run coordinator (frozen command `smarttransfer.run.requested`): records the run and hands the solve off
  // through the transactional outbox as the frozen `smarttransfer.solve.requested` command.
  registerCommand(queue, COMMANDS.runRequested, {
    schema: runRequestedPayload,
    resourceType: "run",
    resourceId: (p) => p.runId,
    handle: async (h, p) => {
      const scenario = await mustGet<ScenarioRow>(h.tx, scenarios, p.scenarioId, h.tenantId, "SCENARIO_NOT_FOUND");
      if (scenario.cycleId !== p.cycleId) throw refuse("SCENARIO_CYCLE_MISMATCH", { scenarioId: p.scenarioId });
      await h.tx.insert(runs).values({
        id: p.runId,
        tenantId: h.tenantId,
        jurisdictionUnitId: scenario.jurisdictionUnitId,
        status: "solving",
        cycleId: p.cycleId,
        scenarioId: p.scenarioId,
        snapshotId: p.snapshotId,
        seed: p.seed,
        createdBy: h.actorId,
        updatedBy: h.actorId,
      });
      await h.emit(COMMANDS.solveRequested, {
        runId: p.runId,
        snapshotRef: p.snapshotId,
        arcsRef: p.runId,
        weightsRef: p.scenarioId,
        seed: p.seed,
      });
      await h.audit({ action: "run.request", resourceType: "run", resourceId: p.runId, details: { scenarioId: p.scenarioId, seed: p.seed } });
    },
  });

  // Solve (frozen `smarttransfer.solve.requested`; in-process reference solver stands in for allocation-solver).
  registerCommand(queue, COMMANDS.solveRequested, {
    schema: solveRequestedPayload,
    resourceType: "run",
    resourceId: (p) => p.runId,
    handle: async (h, p) => {
      const run = await mustGet<RunRow>(h.tx, runs, p.runId, h.tenantId, "RUN_NOT_FOUND");
      if (run.status !== "solving") throw refuse("INVALID_STATE", { id: p.runId, expected: ["solving"] });
      const scenario = await mustGet<ScenarioRow>(h.tx, scenarios, p.weightsRef, h.tenantId, "SCENARIO_NOT_FOUND");

      const reqRows = await h.tx
        .select({ id: requests.id, employeeId: requests.employeeId })
        .from(requests)
        .where(and(eq(requests.cycleId, run.cycleId), eq(requests.status, "eligible")));
      const prefRows = await h.tx
        .select({ employeeId: preferences.employeeId, postId: preferenceItems.postId, rank: preferenceItems.rank })
        .from(preferenceItems)
        .innerJoin(preferences, eq(preferences.id, preferenceItems.preferenceId))
        .where(and(eq(preferences.cycleId, run.cycleId), inArray(preferences.status, ["submitted", "counselled"])));
      const drawRows = await h.tx.select().from(draws).where(eq(draws.cycleId, run.cycleId));

      const reqOf = new Map(reqRows.map((r) => [r.employeeId, r.id]));
      const rankings = new Map<string, Array<{ postId: string; rank: number }>>();
      for (const r of prefRows) {
        if (!reqOf.has(r.employeeId)) continue;
        rankings.set(r.employeeId, [...(rankings.get(r.employeeId) ?? []), { postId: r.postId, rank: r.rank }]);
      }
      const entries: SolveEntry[] = [...rankings].map(([employeeId, ranking]) => ({
        employeeId,
        requestId: reqOf.get(employeeId) as string,
        ranking,
      }));
      const input = { seed: p.seed, capacity: scenario.params.capacity, entries, draws: drawRows.map((d) => ({ postId: d.postId, winners: d.winners })) };

      if (entries.length === 0) {
        await transition<RunRow>(h.tx, runs, p.runId, h.tenantId, h.actorId, ["solving"], { status: "failed", errorCode: "NO_ELIGIBLE_REQUESTS" });
        await h.emit(EVENTS.runFailed, { runId: p.runId, cycleId: run.cycleId, reasonCode: "NO_ELIGIBLE_REQUESTS" });
        await h.audit({ action: "run.fail", resourceType: "run", resourceId: p.runId, details: { reasonCode: "NO_ELIGIBLE_REQUESTS" } });
        return;
      }

      const out = solve(input);
      const snapHash = snapshotHash(input);
      for (const a of out.assignments) {
        const [row] = await h.tx
          .insert(assignments)
          .values({
            tenantId: h.tenantId,
            jurisdictionUnitId: run.jurisdictionUnitId,
            status: "proposed",
            runId: p.runId,
            employeeId: a.employeeId,
            postId: a.postId,
            requestId: a.requestId,
            rank: a.rank,
            source: a.source,
            createdBy: h.actorId,
            updatedBy: h.actorId,
          })
          .returning({ id: assignments.id });
        await h.emit(EVENTS.assignmentProposed, {
          assignmentId: (row as { id: string }).id,
          runId: p.runId,
          employeeId: a.employeeId,
          postId: a.postId,
          justificationRef: (row as { id: string }).id,
        });
      }
      const result = { outputHash: out.outputHash, score: out.score, assigned: out.assignments.length, unassigned: out.unassigned.length, solver: SOLVER_VERSION };
      await transition<RunRow>(h.tx, runs, p.runId, h.tenantId, h.actorId, ["solving"], { status: "completed", result });
      const [ev] = await h.tx
        .insert(evidence)
        .values({
          tenantId: h.tenantId,
          jurisdictionUnitId: run.jurisdictionUnitId,
          status: "recorded",
          runId: p.runId,
          snapshotHash: snapHash,
          policyPackHash: POLICY_PACK_HASH,
          details: { solverVersion: SOLVER_VERSION, seed: p.seed, outputHash: out.outputHash, drawCount: drawRows.length },
          createdBy: h.actorId,
          updatedBy: h.actorId,
        })
        .returning({ id: evidence.id });
      await h.emit(EVENTS.evidenceRecorded, {
        evidenceId: (ev as { id: string }).id,
        runId: p.runId,
        snapshotHash: snapHash,
        policyPackHash: POLICY_PACK_HASH,
        solverVersion: SOLVER_VERSION,
        seed: p.seed,
      });
      await h.emit(EVENTS.runCompleted, {
        runId: p.runId,
        cycleId: run.cycleId,
        outputHash: out.outputHash,
        score: out.score,
        assigned: result.assigned,
        unassigned: result.unassigned,
      });
      await h.audit({ action: "run.complete", resourceType: "run", resourceId: p.runId, details: result });
    },
  });
}
