import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { httpError } from "../../shared/context.js";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import { getCourtById } from "../court-registry/repo.js";
import * as repo from "./repo.js";
import {
  deriveRoomId, deriveBlackoutId, dateRangeToInstants, assertInstantRange, assertRoomShape, assertStatusTransition,
  normalizeHHMM,
} from "./domain.js";
import {
  createRoomBody, updateRoomBody, versionBody, createBlackoutBody,
  type CreateRoomBody, type UpdateRoomBody, type VersionBody, type CreateBlackoutBody,
} from "./validators.js";

async function publish(ctx: RequestContext, topic: string, messageId: string, payload: Record<string, unknown>): Promise<void> {
  await queue.publish(topic, {
    messageId, type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0", payload: { ...payload, tenantId: ctx.tenantId },
  });
}
const mid = (ctx: RequestContext, key: string): string => deterministicId(COURT_NAMESPACE, `${ctx.tenantId}:${key}`);

function checkVersion(current: { version: number }, expected: number): void {
  if (current.version !== expected) {
    throw httpError("ROOM_VERSION_CONFLICT", `Expected version ${expected}, found ${current.version}`);
  }
}
function invalid<T>(fn: () => T): T {
  try { return fn(); } catch (e) { throw httpError("ROOM_INVALID", (e as Error).message.replace(/^ROOM_INVALID: /, "")); }
}

async function requireRoom(ctx: RequestContext, id: string) {
  const room = await repo.getRoom(ctx.tenantId, id);
  if (!room) throw httpError("ROOM_NOT_FOUND", `Room not found: ${id}`);
  return room;
}

// ─── Rooms ──────────────────────────────────────────────────────────────────────

export async function createRoom(ctx: RequestContext, input: CreateRoomBody) {
  const b = createRoomBody.parse(input);
  const openingTime = b.openingTime === undefined ? null : normalizeHHMM(b.openingTime);
  const closingTime = b.closingTime === undefined ? null : normalizeHHMM(b.closingTime);
  invalid(() => assertRoomShape({ roomType: b.roomType, capacity: b.capacity, vcEnabled: b.vcEnabled, openingTime, closingTime }));
  if (!(await getCourtById(ctx.tenantId, b.courtId))) throw httpError("COURT_NOT_FOUND", `Court not found: ${b.courtId}`);
  const id = deriveRoomId(ctx.tenantId, b.courtId, b.roomCode);
  if (await repo.getRoom(ctx.tenantId, id)) {
    throw httpError("ROOM_CODE_EXISTS", `Room code '${b.roomCode}' already exists in this court`, { roomId: id });
  }
  await publish(ctx, COMMANDS.createRoom, id, {
    id, courtId: b.courtId, roomCode: b.roomCode, name: b.name, roomType: b.roomType, capacity: b.capacity,
    building: b.building ?? null, floor: b.floor ?? null, location: b.location ?? null,
    vcEnabled: b.vcEnabled, facilities: b.facilities, openingTime, closingTime,
  });
  return { accepted: true as const, roomId: id };
}

export async function updateRoom(ctx: RequestContext, id: string, input: UpdateRoomBody) {
  const b = updateRoomBody.parse(input);
  const cur = await requireRoom(ctx, id);
  checkVersion(cur, b.expectedVersion);
  const next = {
    roomType: b.roomType ?? cur.roomType,
    capacity: b.capacity ?? cur.capacity,
    vcEnabled: b.vcEnabled ?? (b.roomType !== undefined && b.roomType !== "physical" ? true : cur.vcEnabled),
    openingTime: b.openingTime !== undefined ? normalizeHHMM(b.openingTime) : normalizeHHMM(cur.openingTime),
    closingTime: b.closingTime !== undefined ? normalizeHHMM(b.closingTime) : normalizeHHMM(cur.closingTime),
  };
  invalid(() => { assertStatusTransition(cur.status, b.status ?? cur.status); assertRoomShape(next); });
  const { expectedVersion, ...patch } = b;
  await publish(ctx, COMMANDS.updateRoom, mid(ctx, `court-room-update:${id}:${expectedVersion}`), {
    id, expectedVersion, ...patch,
    ...(patch.roomType !== undefined || patch.vcEnabled !== undefined ? { vcEnabled: next.vcEnabled } : {}),
  });
  return { accepted: true as const, roomId: id };
}

export async function deactivateRoom(ctx: RequestContext, id: string, input: VersionBody) {
  const b = versionBody.parse(input);
  const cur = await requireRoom(ctx, id);
  checkVersion(cur, b.expectedVersion);
  await publish(ctx, COMMANDS.deactivateRoom, mid(ctx, `court-room-deactivate:${id}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, roomId: id };
}

// ─── Blackout windows ───────────────────────────────────────────────────────────

export async function createBlackout(ctx: RequestContext, roomId: string, input: CreateBlackoutBody) {
  const b = createBlackoutBody.parse(input);
  const room = await requireRoom(ctx, roomId);
  if (room.status === "decommissioned") throw httpError("ROOM_INVALID", "a decommissioned room cannot be modified");
  const { startAt, endAt } = invalid(() => {
    const r = b.startDate !== undefined && b.endDate !== undefined
      ? dateRangeToInstants(b.startDate, b.endDate)
      : { startAt: new Date(b.startAt!).toISOString(), endAt: new Date(b.endAt!).toISOString() };
    assertInstantRange(r.startAt, r.endAt);
    return r;
  });
  const id = deriveBlackoutId(ctx.tenantId, roomId, startAt, endAt);
  const existing = await repo.getBlackout(ctx.tenantId, id);
  if (existing?.active) return { accepted: true as const, blackoutId: id, roomId }; // idempotent re-post
  if (existing) {
    throw httpError("ROOM_BLACKOUT_CANCELLED", "an identical blackout window was cancelled earlier; set a different window", { blackoutId: id });
  }
  await publish(ctx, COMMANDS.createRoomBlackout, id, { id, roomId, kind: b.kind, reason: b.reason, startAt, endAt });
  return { accepted: true as const, blackoutId: id, roomId };
}

export async function cancelBlackout(ctx: RequestContext, roomId: string, blackoutId: string, input: VersionBody) {
  const b = versionBody.parse(input);
  await requireRoom(ctx, roomId);
  const cur = await repo.getBlackout(ctx.tenantId, blackoutId);
  if (!cur || cur.roomId !== roomId) throw httpError("ROOM_NOT_FOUND", `Blackout not found: ${blackoutId}`);
  checkVersion(cur, b.expectedVersion);
  await publish(ctx, COMMANDS.cancelRoomBlackout, mid(ctx, `court-room-blackout-cancel:${blackoutId}:${b.expectedVersion}`),
    { id: blackoutId, roomId, ...b });
  return { accepted: true as const, blackoutId, roomId };
}
