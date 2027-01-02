import type { FastifyInstance } from "fastify";
import { guard, requireAuthority } from "../../shared/guard.js";
import { HttpError } from "../../shared/context.js";
import { idParam } from "../movement/validators.js";
import { generateOrderBody, reasonBody, orderListQuery } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";

export async function orderRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/smarttransfer/orders", async (req, reply) => {
    const ctx = await guard(req);
    return reply.code(202).send(await commands.generateOrder(ctx, generateOrderBody.parse(req.body)));
  });
  app.get("/v1/smarttransfer/orders", async (req, reply) => {
    const ctx = await guard(req);
    const q = orderListQuery.parse(req.query);
    const { rows, total } = await repo.listOrders(ctx.tenantId, q, ctx.jurisdictionUnitIds);
    return reply.send({ data: rows, meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total } });
  });
  app.get("/v1/smarttransfer/orders/:id", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const row = await repo.findOrder(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!row) throw new HttpError(404, "ORDER_NOT_FOUND", "order not found");
    return reply.send({ data: row });
  });

  // Approve / reject: the caller must hold the approving-authority level THIS movement requires (inter-cadre and
  // deputation need a higher authority than inter-district). Maker-checker (approver != maker/requester/employee)
  // is enforced authoritatively in the consumer, where the ids are read from the rows.
  app.post("/v1/smarttransfer/orders/:id/approve", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const o = await repo.findOrder(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!o) throw new HttpError(404, "ORDER_NOT_FOUND", "order not found");
    requireAuthority(ctx, o.requiredAuthority);
    return reply.code(202).send(await commands.approveOrder(ctx, id));
  });
  app.post("/v1/smarttransfer/orders/:id/reject", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const o = await repo.findOrder(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!o) throw new HttpError(404, "ORDER_NOT_FOUND", "order not found");
    requireAuthority(ctx, o.requiredAuthority);
    return reply.code(202).send(await commands.rejectOrder(ctx, id, reasonBody.parse(req.body).reasonCode));
  });
  app.post("/v1/smarttransfer/orders/:id/publish", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const o = await repo.findOrder(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!o) throw new HttpError(404, "ORDER_NOT_FOUND", "order not found");
    requireAuthority(ctx, o.requiredAuthority);
    return reply.code(202).send(await commands.publishOrder(ctx, id));
  });
  app.post("/v1/smarttransfer/orders/:id/cancel", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const o = await repo.findOrder(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!o) throw new HttpError(404, "ORDER_NOT_FOUND", "order not found");
    requireAuthority(ctx, o.requiredAuthority);
    return reply.code(202).send(await commands.cancelOrder(ctx, id, reasonBody.parse(req.body).reasonCode));
  });
}
