import type { FastifyInstance } from "fastify";
import { guard } from "../../shared/guard.js";
import { HttpError } from "../../shared/context.js";
import { idParam } from "../movement/validators.js";
import { createRequestBody, requestListQuery } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";

export async function requestRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/smarttransfer/requests", async (req, reply) => {
    const ctx = await guard(req);
    const body = createRequestBody.parse(req.body);
    return reply.code(202).send(await commands.createRequest(ctx, body));
  });
  app.post("/v1/smarttransfer/requests/:id/submit", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.submitRequest(ctx, id));
  });
  app.post("/v1/smarttransfer/requests/:id/validate", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.validateRequest(ctx, id));
  });
  app.get("/v1/smarttransfer/requests", async (req, reply) => {
    const ctx = await guard(req);
    const q = requestListQuery.parse(req.query);
    const { rows, total } = await repo.listRequests(ctx.tenantId, q, ctx.jurisdictionUnitIds);
    return reply.send({ data: rows, meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total } });
  });
  app.get("/v1/smarttransfer/requests/:id", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const row = await repo.findRequest(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!row) throw new HttpError(404, "REQUEST_NOT_FOUND", "request not found");
    return reply.send({ data: row });
  });
}
