import type { FastifyInstance } from "fastify";
import { guard, APPEAL_AUTHORITY_ROLES } from "../../shared/guard.js";
import { HttpError } from "../../shared/context.js";
import { idParam } from "../movement/validators.js";
import { submitAppealBody, decideAppealBody, appealListQuery } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";

export async function appealRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/smarttransfer/appeals", async (req, reply) => {
    const ctx = await guard(req);
    return reply.code(202).send(await commands.submitAppeal(ctx, submitAppealBody.parse(req.body)));
  });
  // Deciding is reserved to the appeal authority (one rung above the appointing authority).
  app.post("/v1/smarttransfer/appeals/:id/decide", async (req, reply) => {
    const ctx = await guard(req, APPEAL_AUTHORITY_ROLES);
    return reply.code(202).send(await commands.decideAppeal(ctx, idParam.parse(req.params).id, decideAppealBody.parse(req.body)));
  });
  app.get("/v1/smarttransfer/appeals", async (req, reply) => {
    const ctx = await guard(req);
    const q = appealListQuery.parse(req.query);
    const { rows, total } = await repo.listAppeals(ctx.tenantId, q, ctx.jurisdictionUnitIds);
    return reply.send({ data: rows, meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total } });
  });
  app.get("/v1/smarttransfer/appeals/:id", async (req, reply) => {
    const ctx = await guard(req);
    const row = await repo.findAppeal(idParam.parse(req.params).id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!row) throw new HttpError(404, "APPEAL_NOT_FOUND", "appeal not found");
    return reply.send({ data: row });
  });
}
