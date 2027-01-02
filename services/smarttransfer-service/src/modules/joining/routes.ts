import type { FastifyInstance } from "fastify";
import { guard } from "../../shared/guard.js";
import { HttpError } from "../../shared/context.js";
import { idParam } from "../movement/validators.js";
import { recordJoiningBody, byOrderQuery } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";

export async function joiningRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/smarttransfer/joinings", async (req, reply) => {
    const ctx = await guard(req);
    return reply.code(202).send(await commands.recordJoining(ctx, recordJoiningBody.parse(req.body)));
  });
  app.get("/v1/smarttransfer/joinings", async (req, reply) => {
    const ctx = await guard(req);
    const q = byOrderQuery.parse(req.query);
    const { rows, total } = await repo.listJoining(ctx.tenantId, q, ctx.jurisdictionUnitIds);
    return reply.send({ data: rows, meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total } });
  });
  app.get("/v1/smarttransfer/joinings/:id", async (req, reply) => {
    const ctx = await guard(req);
    const row = await repo.findJoining(idParam.parse(req.params).id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!row) throw new HttpError(404, "JOINING_NOT_FOUND", "joining record not found");
    return reply.send({ data: row });
  });
}
