import type { FastifyInstance } from "fastify";
import { guard } from "../../shared/guard.js";
import { HttpError } from "../../shared/context.js";
import { idParam } from "../movement/validators.js";
import { overrideBody, assignmentListQuery } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";

export async function assignmentRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/smarttransfer/assignments", async (req, reply) => {
    const ctx = await guard(req);
    const q = assignmentListQuery.parse(req.query);
    const { rows, total } = await repo.listAssignments(ctx.tenantId, q, ctx.jurisdictionUnitIds);
    return reply.send({ data: rows, meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total } });
  });
  app.get("/v1/smarttransfer/assignments/:id", async (req, reply) => {
    const ctx = await guard(req);
    const { id } = idParam.parse(req.params);
    const row = await repo.findAssignment(id, ctx.tenantId, ctx.jurisdictionUnitIds);
    if (!row) throw new HttpError(404, "ASSIGNMENT_NOT_FOUND", "assignment not found");
    return reply.send({ data: row });
  });
  app.post("/v1/smarttransfer/assignments/:id/accept", async (req, reply) => {
    const ctx = await guard(req);
    return reply.code(202).send(await commands.acceptAssignment(ctx, idParam.parse(req.params).id));
  });
  app.post("/v1/smarttransfer/assignments/:id/override", async (req, reply) => {
    const ctx = await guard(req);
    return reply.code(202).send(await commands.overrideAssignment(ctx, idParam.parse(req.params).id, overrideBody.parse(req.body)));
  });
  app.post("/v1/smarttransfer/assignments/:id/lock", async (req, reply) => {
    const ctx = await guard(req);
    return reply.code(202).send(await commands.lockAssignment(ctx, idParam.parse(req.params).id));
  });
}
