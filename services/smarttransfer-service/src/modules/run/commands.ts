import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { publishCommand, type Accepted } from "../../shared/publish.js";
import { COMMANDS } from "../../topics.js";
import { derivedSeed } from "../preference/domain.js";
import { POLICY_PACK_HASH } from "./domain.js";
import type { CreateScenarioBody } from "./validators.js";

export async function createScenario(ctx: RequestContext, body: CreateScenarioBody): Promise<Accepted & { id: string }> {
  const id = randomUUID();
  return { ...(await publishCommand(ctx, COMMANDS.createScenario, { id, ...body })), id };
}

/**
 * Publish the frozen `smarttransfer.run.requested` command. The seed is REQUIRED by the contract and recorded on
 * the run: caller-supplied, else a pure function of (cycle, scenario) — never unseeded randomness.
 */
export async function requestRun(
  ctx: RequestContext,
  scenario: { id: string; cycleId: string },
  seed?: number,
): Promise<Accepted & { runId: string }> {
  const runId = randomUUID();
  const accepted = await publishCommand(ctx, COMMANDS.runRequested, {
    runId,
    scenarioId: scenario.id,
    cycleId: scenario.cycleId,
    snapshotId: randomUUID(),
    policyPackHash: POLICY_PACK_HASH,
    seed: seed ?? derivedSeed(scenario.cycleId, scenario.id),
  });
  return { ...accepted, runId };
}
