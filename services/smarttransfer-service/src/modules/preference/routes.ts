import type { FastifyInstance } from "fastify";
import { guard } from "../../shared/guard.js";
import { HttpError } from "../../shared/context.js";
import { idParam } from "../movement/validators.js";
import { submitPreferenceBody, counselBody, drawBody, prefListQuery } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";

export async function preferenceRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/smarttransfer/preferences", async (req, reply) => {
    const ctx = await guard(req);
    return reply.code(202).send(await commands.submitPreference(ctx, submitPreferenceBody.parse(req.body)));
  });
  app.post("/v1/smarttransfer/preferences/:id/counsel", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.counselPreference(ctx, id, counselBody.parse(req.body)));
  });
  app.get("/v1/smarttransfer/preferences", async (req, reply) => {
    const ctx = await guard(req);
    const q = prefListQuery.parse(req.query);
    const { rows, total } = await repo.listPreferences(ctx.tenantId, q, ctx.jurisdictionUnitIds);
    return reply.send({ data: rows, meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total } });
  });
  app.get("/v1/smarttransfer/preferences/:id", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const row = await repo.findPreference(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!row) throw new HttpError(404, "PREFERENCE_NOT_FOUND", "preference not found");
    return reply.send({ data: { ...row, items: await repo.preferenceItemsOf(id) } });
  });

  app.post("/v1/smarttransfer/draws", async (req, reply) => {
    const ctx = await guard(req);
    return reply.code(202).send(await commands.executeDraw(ctx, drawBody.parse(req.body)));
  });
  app.get("/v1/smarttransfer/draws", async (req, reply) => {
    const ctx = await guard(req);
    const q = prefListQuery.parse(req.query);
    const { rows, total } = await repo.listDraws(ctx.tenantId, q, ctx.jurisdictionUnitIds);
    return reply.send({ data: rows, meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total } });
  });
  app.get("/v1/smarttransfer/draws/:id", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const row = await repo.findDraw(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!row) throw new HttpError(404, "DRAW_NOT_FOUND", "draw not found");
    return reply.send({ data: row });
  });
}
