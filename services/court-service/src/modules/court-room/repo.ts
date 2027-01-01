import { eq, and, asc, lt, gt } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { courtRoom, courtRoomBlackout } from "./schema.js";
import type { RoomRow, BlackoutRow } from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;
export type { RoomRow, BlackoutRow };

// ─── Rooms ──────────────────────────────────────────────────────────────────────

export async function getRoomTx(tx: Writer, tenantId: string, id: string): Promise<RoomRow | undefined> {
  const rows = await tx.select().from(courtRoom).where(and(eq(courtRoom.tenantId, tenantId), eq(courtRoom.id, id))).limit(1);
  return rows[0];
}
export async function getRoom(tenantId: string, id: string): Promise<RoomRow | undefined> {
  return scopedRead((tx) => getRoomTx(tx, tenantId, id));
}
export async function insertRoom(tx: Writer, row: typeof courtRoom.$inferInsert): Promise<void> {
  await tx.insert(courtRoom).values(row).onConflictDoNothing({ target: courtRoom.id });
}

export async function listRooms(
  tenantId: string,
  f: { courtId?: string | undefined; status?: string | undefined; roomType?: string | undefined; vcEnabled?: boolean | undefined },
): Promise<RoomRow[]> {
  return scopedRead((tx) => tx.select().from(courtRoom).where(and(
    eq(courtRoom.tenantId, tenantId),
    f.courtId === undefined ? undefined : eq(courtRoom.courtId, f.courtId),
    f.status === undefined ? undefined : eq(courtRoom.status, f.status),
    f.roomType === undefined ? undefined : eq(courtRoom.roomType, f.roomType),
    f.vcEnabled === undefined ? undefined : eq(courtRoom.vcEnabled, f.vcEnabled),
  )).orderBy(asc(courtRoom.courtId), asc(courtRoom.roomCode)));
}

// ─── Blackouts ──────────────────────────────────────────────────────────────────

export async function getBlackoutTx(tx: Writer, tenantId: string, id: string): Promise<BlackoutRow | undefined> {
  const rows = await tx.select().from(courtRoomBlackout)
    .where(and(eq(courtRoomBlackout.tenantId, tenantId), eq(courtRoomBlackout.id, id))).limit(1);
  return rows[0];
}
export async function getBlackout(tenantId: string, id: string): Promise<BlackoutRow | undefined> {
  return scopedRead((tx) => getBlackoutTx(tx, tenantId, id));
}
/** true only when a row was actually inserted (false = the id already existed). */
export async function insertBlackout(tx: Writer, row: typeof courtRoomBlackout.$inferInsert): Promise<boolean> {
  const r = await tx.insert(courtRoomBlackout).values(row).onConflictDoNothing({ target: courtRoomBlackout.id })
    .returning({ id: courtRoomBlackout.id });
  return r.length > 0;
}

/** ACTIVE blackouts of a room that overlap the half-open instant window [from, to). */
export async function listActiveBlackoutsOverlappingTx(
  tx: Writer, tenantId: string, roomId: string, from: Date, to: Date,
): Promise<BlackoutRow[]> {
  return tx.select().from(courtRoomBlackout).where(and(
    eq(courtRoomBlackout.tenantId, tenantId), eq(courtRoomBlackout.roomId, roomId),
    eq(courtRoomBlackout.active, true),
    lt(courtRoomBlackout.startAt, to), gt(courtRoomBlackout.endAt, from),
  )).orderBy(asc(courtRoomBlackout.startAt));
}

export async function listBlackouts(
  tenantId: string, roomId: string, f: { includeInactive?: boolean | undefined },
): Promise<BlackoutRow[]> {
  return scopedRead((tx) => tx.select().from(courtRoomBlackout).where(and(
    eq(courtRoomBlackout.tenantId, tenantId), eq(courtRoomBlackout.roomId, roomId),
    f.includeInactive ? undefined : eq(courtRoomBlackout.active, true),
  )).orderBy(asc(courtRoomBlackout.startAt)));
}
