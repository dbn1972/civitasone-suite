/**
 * court-room service — the transactional building block other modules (cause-list slot
 * allocation §17.2 and the hearing calendar §18, in later waves) call INSIDE their own
 * transaction. No nested db.transaction here: the caller supplies `tx`.
 */
import * as repo from "./repo.js";
import { checkRoomAvailability, istDayStartMs, normalizeHHMM, type Availability, type Slot } from "./domain.js";

const MS_PER_DAY = 86_400_000;

/** `null` when the room does not exist for the tenant. */
export async function isRoomAvailableTx(
  tx: repo.Writer, tenantId: string, roomId: string, date: string, slot?: Slot,
): Promise<(Availability & { roomId: string; date: string }) | null> {
  const room = await repo.getRoomTx(tx, tenantId, roomId);
  if (!room) return null;
  const dayStart = istDayStartMs(date);
  const blackouts = await repo.listActiveBlackoutsOverlappingTx(tx, tenantId, roomId, new Date(dayStart), new Date(dayStart + MS_PER_DAY));
  const result = checkRoomAvailability(
    { status: room.status, openingTime: normalizeHHMM(room.openingTime), closingTime: normalizeHHMM(room.closingTime) },
    blackouts.map((b) => ({ id: b.id, startAt: b.startAt, endAt: b.endAt, kind: b.kind, reason: b.reason })),
    date, slot,
  );
  return { roomId, date, ...result };
}
