import { NonRetryableError, type CommandEnvelope } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed, versionedUpdate, VersionConflictError } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import { courtRoom, courtRoomBlackout } from "./schema.js";
import { assertRoomShape, assertStatusTransition, assertInstantRange, normalizeHHMM, validateFacilities, type Facilities } from "./domain.js";

/** Key-order-insensitive structural equality (jsonb does not preserve key order). */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const ka = Object.keys(a as object); const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

type Base = { tenantId: string };
type CreateRoomP = Base & {
  id: string; courtId: string; roomCode: string; name: string; roomType: string; capacity: number;
  building: string | null; floor: string | null; location: string | null; vcEnabled: boolean;
  facilities: Facilities; openingTime: string | null; closingTime: string | null;
};
type UpdateRoomP = Base & {
  id: string; expectedVersion: number; name?: string; roomType?: string; capacity?: number;
  building?: string | null; floor?: string | null; location?: string | null; vcEnabled?: boolean;
  facilities?: Facilities; status?: string; openingTime?: string | null; closingTime?: string | null;
};
type DeactivateP = Base & { id: string; expectedVersion: number };
type CreateBlackoutP = Base & { id: string; roomId: string; kind: string; reason: string; startAt: string; endAt: string };
type CancelBlackoutP = Base & { id: string; roomId: string; expectedVersion: number };

type Ctx = { tenantId: string; actorId: string; correlationId: string };

async function emit(
  tx: Parameters<typeof markProcessed>[0], ctx: Ctx, topic: string, payload: Record<string, unknown>,
  audit: { action: string; resourceType: string; resourceId: string },
): Promise<void> {
  await enqueue(tx, { topic, eventType: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, payload });
  await enqueue(tx, {
    topic: "audit.event.record", eventType: "audit.event.record",
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId,
    payload: { service: "court", ...audit, outcome: "success" },
  });
}

/** A lost optimistic-lock race is a permanent outcome — dead-letter, never retry. */
async function guarded(fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (e) {
    if (e instanceof VersionConflictError) throw new NonRetryableError(`ROOM_VERSION_CONFLICT: ${e.message}`);
    throw e;
  }
}
/** Domain invariants (ROOM_INVALID) are permanent: NonRetryable. */
function permanent<T>(fn: () => T): T {
  try { return fn(); } catch (e) { throw new NonRetryableError((e as Error).message); }
}

/**
 * court-room consumers — each handler is ONE tenant-scoped tx: markProcessed dedupe →
 * read → NonRetryable on not-found/invalid → version-guarded write → event + audit together.
 */
export function registerCourtRoomConsumers(
  register: <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>) => void,
): void {
  register<CreateRoomP>(COMMANDS.createRoom, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const facilities = permanent(() => {
        assertRoomShape(p);
        return validateFacilities(p.facilities);
      });
      await repo.insertRoom(tx, {
        id: p.id, tenantId: p.tenantId, courtId: p.courtId, roomCode: p.roomCode, name: p.name, roomType: p.roomType,
        capacity: p.capacity, building: p.building, floor: p.floor, location: p.location, vcEnabled: p.vcEnabled,
        facilities, status: "active", openingTime: p.openingTime, closingTime: p.closingTime,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await emit(tx, ctx, EVENTS.roomCreated,
        { roomId: p.id, courtId: p.courtId, roomCode: p.roomCode, name: p.name, roomType: p.roomType, capacity: p.capacity, vcEnabled: p.vcEnabled, status: "active" },
        { action: "create_court_room", resourceType: "court_room", resourceId: p.id });
    });
  });

  register<UpdateRoomP>(COMMANDS.updateRoom, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getRoomTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`ROOM_NOT_FOUND: ${p.id}`);
      const set = {
        name: p.name ?? cur.name,
        roomType: p.roomType ?? cur.roomType,
        capacity: p.capacity ?? cur.capacity,
        building: p.building !== undefined ? p.building : cur.building,
        floor: p.floor !== undefined ? p.floor : cur.floor,
        location: p.location !== undefined ? p.location : cur.location,
        vcEnabled: p.vcEnabled ?? cur.vcEnabled,
        facilities: p.facilities !== undefined ? permanent(() => validateFacilities(p.facilities)) : cur.facilities,
        status: p.status ?? cur.status,
        openingTime: p.openingTime !== undefined ? (p.openingTime === null ? null : normalizeHHMM(p.openingTime)) : normalizeHHMM(cur.openingTime),
        closingTime: p.closingTime !== undefined ? (p.closingTime === null ? null : normalizeHHMM(p.closingTime)) : normalizeHHMM(cur.closingTime),
      };
      permanent(() => { assertStatusTransition(cur.status, set.status); assertRoomShape(set); });
      const changed = (Object.keys(set) as Array<keyof typeof set>).filter((k) => {
        const before = k === "openingTime" || k === "closingTime" ? normalizeHHMM(cur[k]) : cur[k];
        return !deepEqual(before, set[k]);
      });
      await versionedUpdate(tx, courtRoom, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { ...set, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_room",
      });
      await emit(tx, ctx, EVENTS.roomUpdated,
        { roomId: p.id, courtId: cur.courtId, roomCode: cur.roomCode, changed, status: set.status, previousStatus: cur.status },
        { action: "update_court_room", resourceType: "court_room", resourceId: p.id });
    }));
  });

  register<DeactivateP>(COMMANDS.deactivateRoom, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getRoomTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`ROOM_NOT_FOUND: ${p.id}`);
      if (cur.status === "decommissioned") return;
      await versionedUpdate(tx, courtRoom, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { status: "decommissioned", updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_room",
      });
      await emit(tx, ctx, EVENTS.roomDeactivated, { roomId: p.id, courtId: cur.courtId, roomCode: cur.roomCode },
        { action: "deactivate_court_room", resourceType: "court_room", resourceId: p.id });
    }));
  });

  register<CreateBlackoutP>(COMMANDS.createRoomBlackout, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      permanent(() => assertInstantRange(p.startAt, p.endAt));
      const room = await repo.getRoomTx(tx, p.tenantId, p.roomId);
      if (!room) throw new NonRetryableError(`ROOM_NOT_FOUND: ${p.roomId}`);
      if (room.status === "decommissioned") throw new NonRetryableError("ROOM_INVALID: a decommissioned room cannot be modified");
      const inserted = await repo.insertBlackout(tx, {
        id: p.id, tenantId: p.tenantId, roomId: p.roomId, kind: p.kind, reason: p.reason,
        startAt: new Date(p.startAt), endAt: new Date(p.endAt), createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      if (!inserted) return; // id already existed: no state change, so no event/audit
      await emit(tx, ctx, EVENTS.roomBlackoutSet,
        { blackoutId: p.id, roomId: p.roomId, courtId: room.courtId, kind: p.kind, reason: p.reason, startAt: p.startAt, endAt: p.endAt, action: "created" },
        { action: "set_court_room_blackout", resourceType: "court_room_blackout", resourceId: p.id });
    });
  });

  register<CancelBlackoutP>(COMMANDS.cancelRoomBlackout, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getBlackoutTx(tx, p.tenantId, p.id);
      if (!cur || cur.roomId !== p.roomId) throw new NonRetryableError(`ROOM_NOT_FOUND: blackout ${p.id}`);
      if (!cur.active) return;
      const room = await repo.getRoomTx(tx, p.tenantId, cur.roomId);
      await versionedUpdate(tx, courtRoomBlackout, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { active: false, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_room_blackout",
      });
      await emit(tx, ctx, EVENTS.roomBlackoutSet,
        { blackoutId: p.id, roomId: cur.roomId, courtId: room?.courtId ?? null, kind: cur.kind, reason: cur.reason, startAt: cur.startAt.toISOString(), endAt: cur.endAt.toISOString(), action: "cancelled" },
        { action: "cancel_court_room_blackout", resourceType: "court_room_blackout", resourceId: p.id });
    }));
  });
}
