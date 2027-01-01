import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { resolveContext, requireRole, HttpError, httpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import {
  idParam, blackoutParam, createRoomBody, updateRoomBody, versionBody, listRoomsQuery, createBlackoutBody,
  listBlackoutsQuery, availabilityQuery,
} from "./validators.js";

const READ_ROLES = ["registrar", "court_admin", "judge", "court_clerk", "super_admin"];
const WRITE_ROLES = ["court_admin", "super_admin"];

export async function courtRoomRoutes(app: FastifyInstance): Promise<void> {
  // ── Room master ──
  app.post("/v1/court/rooms", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    return reply.code(202).send(await commands.createRoom(ctx, createRoomBody.parse(req.body)));
  });
  app.get("/v1/court/rooms", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const items = await repo.listRooms(ctx.tenantId, listRoomsQuery.parse(req.query));
    return reply.send({ items, count: items.length });
  });
  app.get("/v1/court/rooms/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const room = await repo.getRoom(ctx.tenantId, id);
    if (!room) throw httpError("ROOM_NOT_FOUND", `Room not found: ${id}`);
    return reply.send(room);
  });
  app.patch("/v1/court/rooms/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.updateRoom(ctx, id, updateRoomBody.parse(req.body)));
  });
  app.post("/v1/court/rooms/:id/deactivate", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.deactivateRoom(ctx, id, versionBody.parse(req.body)));
  });

  // ── Blackout / maintenance windows ──
  app.post("/v1/court/rooms/:id/blackouts", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.createBlackout(ctx, id, createBlackoutBody.parse(req.body)));
  });
  app.get("/v1/court/rooms/:id/blackouts", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const q = listBlackoutsQuery.parse(req.query);
    if (!(await repo.getRoom(ctx.tenantId, id))) throw httpError("ROOM_NOT_FOUND", `Room not found: ${id}`);
    const items = await repo.listBlackouts(ctx.tenantId, id, { includeInactive: q.includeInactive });
    return reply.send({ items, count: items.length });
  });
  app.post("/v1/court/rooms/:id/blackouts/:blackoutId/cancel", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id, blackoutId } = blackoutParam.parse(req.params);
    return reply.code(202).send(await commands.cancelBlackout(ctx, id, blackoutId, versionBody.parse(req.body)));
  });

  // ── Availability: status + operating hours + blackout windows (IST wall-clock) ──
  app.get("/v1/court/rooms/:id/availability", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const q = availabilityQuery.parse(req.query);
    let result;
    try {
      result = await scopedRead((tx) => service.isRoomAvailableTx(tx, ctx.tenantId, id, q.date,
        q.from !== undefined && q.to !== undefined ? { from: q.from, to: q.to } : undefined));
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("ROOM_INVALID")) throw httpError("ROOM_INVALID", e.message.replace(/^ROOM_INVALID: /, ""));
      throw e;
    }
    if (!result) throw httpError("ROOM_NOT_FOUND", `Room not found: ${id}`);
    return reply.send(result);
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_FAILED", message: "Invalid request", details: err.issues } });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    _req.log.error({ err }, "court-room route error");
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });
}
