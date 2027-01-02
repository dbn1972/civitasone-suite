import type { FastifyInstance } from "fastify";
import { guard } from "../../shared/guard.js";
import { HttpError } from "../../shared/context.js";
import { idParam } from "../movement/validators.js";
import { recordRelievingBody, byOrderQuery } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";

export async function relievingRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/smarttransfer/relievings", async (req, reply) => {
    const ctx = await guard(req);
    return reply.code(202).send(await commands.recordRelieving(ctx, recordRelievingBody.parse(req.body)));
  });
  app.get("/v1/smarttransfer/relievings", async (req, reply) => {
    const ctx = await guard(req);
    const q = byOrderQuery.parse(req.query);
    const { rows, total } = await repo.listRelieving(ctx.tenantId, q, ctx.jurisdictionUnitIds);
    return reply.send({ data: rows, meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total } });
  });
  app.get("/v1/smarttransfer/relievings/:id", async (req, reply) => {
    const ctx = await guard(req);
    const row = await repo.findRelieving(idParam.parse(req.params).id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!row) throw new HttpError(404, "RELIEVING_NOT_FOUND", "relieving record not found");
    return reply.send({ data: row });
  });
}
