import { z } from "zod";

const int32 = z.number().int().min(-2147483648).max(2147483647);

export const createScenarioBody = z.object({
  cycleId: z.string().uuid(),
  name: z.string().min(1).max(200),
  /** Vacancies per post id (OWNER DECISION: vacancy source). */
  capacity: z.record(z.string().uuid(), z.number().int().min(0).max(1000)).refine((c) => Object.keys(c).length > 0, { message: "capacity must name at least one post" }),
});
export type CreateScenarioBody = z.infer<typeof createScenarioBody>;
export const createScenarioPayload = createScenarioBody.extend({ id: z.string().uuid() });

export const createRunBody = z.object({ scenarioId: z.string().uuid(), seed: int32.optional() });
export type CreateRunBody = z.infer<typeof createRunBody>;

/** Frozen `smarttransfer.run.requested` contract payload (C0 pack). */
export const runRequestedPayload = z.object({
  runId: z.string().uuid(),
  scenarioId: z.string().uuid(),
  cycleId: z.string().uuid(),
  snapshotId: z.string().uuid(),
  policyPackHash: z.string().min(1),
  seed: int32,
});

/** Frozen `smarttransfer.solve.requested` contract payload (C0 pack). */
export const solveRequestedPayload = z.object({
  runId: z.string().uuid(),
  snapshotRef: z.string().min(1),
  arcsRef: z.string().min(1),
  weightsRef: z.string().min(1),
  seed: int32,
});

export const runListQuery = z.object({
  cycleId: z.string().uuid().optional(),
  status: z.string().max(32).optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});
