import type { FastifyInstance } from "fastify";
import { guard } from "../../shared/guard.js";
import { HttpError } from "../../shared/context.js";
import { idParam } from "../movement/validators.js";
import { createScenarioBody, createRunBody, runListQuery } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";

export async function runRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/smarttransfer/scenarios", async (req, reply) => {
    const ctx = await guard(req);
    return reply.code(202).send(await commands.createScenario(ctx, createScenarioBody.parse(req.body)));
  });
  app.get("/v1/smarttransfer/scenarios", async (req, reply) => {
    const ctx = await guard(req);
    const q = runListQuery.parse(req.query);
    const { rows, total } = await repo.listScenarios(ctx.tenantId, q, ctx.jurisdictionUnitIds);
    return reply.send({ data: rows, meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total } });
  });
  app.get("/v1/smarttransfer/scenarios/:id", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const row = await repo.findScenario(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!row) throw new HttpError(404, "SCENARIO_NOT_FOUND", "scenario not found");
    return reply.send({ data: row });
  });

  // Request an allocation run for a scenario (publishes the frozen run.requested command).
  app.post("/v1/smarttransfer/runs", async (req, reply) => {
    const ctx = await guard(req);
    const body = createRunBody.parse(req.body);
    const scenario = await repo.findScenario(body.scenarioId, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!scenario) throw new HttpError(404, "SCENARIO_NOT_FOUND", "scenario not found");
    return reply.code(202).send(await commands.requestRun(ctx, scenario, body.seed));
  });
  app.get("/v1/smarttransfer/runs", async (req, reply) => {
    const ctx = await guard(req);
    const q = runListQuery.parse(req.query);
    const { rows, total } = await repo.listRuns(ctx.tenantId, q, ctx.jurisdictionUnitIds);
    return reply.send({ data: rows, meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total } });
  });
  app.get("/v1/smarttransfer/runs/:id", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const row = await repo.findRun(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!row) throw new HttpError(404, "RUN_NOT_FOUND", "run not found");
    return reply.send({ data: row, evidence: await repo.evidenceOfRun(id) });
  });
}
