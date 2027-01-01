/**
 * court-room pure domain (§7 room, §17.2 court room, §17.4 capacity, §18 by-room calendar, §47).
 *
 * Deterministic, I/O-free and LLM-free; "now" is never read here.
 *
 * Vocabulary decision (§47): `room_type` (physical | virtual | hybrid) and `status`
 * (active | under_maintenance | decommissioned) are a FIXED STRUCTURAL set, not config —
 * they drive behaviour (virtual/hybrid ⇒ VC-enabled; decommissioned is terminal; only `active`
 * is bookable) and mirror the §18 hearing modes, so making them admin-editable would let an
 * operator define a state the availability logic cannot interpret. Everything that IS
 * institution-specific stays DATA: room code/name/capacity/location, operating hours, the
 * `facilities` bag (free-form key→value, so new equipment needs no code change) and blackouts.
 *
 * Time model: all wall-clock values (operating hours, slots, "a date") are IST (UTC+05:30,
 * no DST) — the timezone every Indian court sits in. Blackouts are absolute instants.
 */
import { createHash } from "node:crypto";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import { isValidIsoDate } from "../working-calendar/domain.js";

export { isValidIsoDate };

export const ROOM_TYPES = ["physical", "virtual", "hybrid"] as const;
export type RoomType = typeof ROOM_TYPES[number];
export const ROOM_STATUSES = ["active", "under_maintenance", "decommissioned"] as const;
export type RoomStatus = typeof ROOM_STATUSES[number];
/** Statuses an amend may set (decommissioning goes through the dedicated deactivate command). */
export const SETTABLE_STATUSES = ["active", "under_maintenance"] as const;
export const BLACKOUT_KINDS = ["maintenance", "renovation", "event", "other"] as const;
export type BlackoutKind = typeof BLACKOUT_KINDS[number];

export type Facilities = Record<string, string | number | boolean>;

const IST_OFFSET_MIN = 330;
const MS_PER_MIN = 60_000;
const MS_PER_DAY = 86_400_000;
const DAY_MIN = 1440;

// ─── Primitive helpers ──────────────────────────────────────────────────────────

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

/** `HH:MM` (or `HH:MM:SS`, as Postgres TIME returns it) → minutes since midnight; null if invalid. */
export function hhmmToMinutes(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = HHMM_RE.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
export function isValidHHMM(v: unknown): v is string { return hhmmToMinutes(v) !== null; }

/** minutes since midnight → `HH:MM` (1440 renders as `24:00`, the end-of-day bound). */
export function minutesToHHMM(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}
/** Normalise a DB TIME (`09:30:00`) or `09:30` to `HH:MM`; null stays null. */
export function normalizeHHMM(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const min = hhmmToMinutes(v);
  if (min === null) throw new Error(`ROOM_INVALID: '${v}' is not a valid HH:MM time`);
  return minutesToHHMM(min);
}

const ROOM_CODE_RE = /^[A-Z0-9][A-Z0-9._/-]{0,31}$/;
/** Room codes are stored upper-case (`CR-03`); uniqueness is per (tenant, court), case-insensitive. */
export function normalizeRoomCode(code: string): string {
  const c = code.trim().toUpperCase();
  if (!ROOM_CODE_RE.test(c)) throw new Error(`ROOM_INVALID: room code '${code}' must be 1-32 chars of A-Z 0-9 . _ / -`);
  return c;
}

const FACILITY_KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
export function validateFacilities(f: unknown): Facilities {
  if (f === null || typeof f !== "object" || Array.isArray(f)) throw new Error("ROOM_INVALID: facilities must be an object");
  const entries = Object.entries(f as Record<string, unknown>);
  if (entries.length > 50) throw new Error("ROOM_INVALID: at most 50 facilities");
  const out: Facilities = {};
  for (const [k, v] of entries) {
    if (!FACILITY_KEY_RE.test(k)) throw new Error(`ROOM_INVALID: facility key '${k}' must be a camelCase/snake_case identifier`);
    if (typeof v === "string") { if (v.length > 200) throw new Error(`ROOM_INVALID: facility '${k}' value too long`); }
    else if (typeof v === "number") { if (!Number.isFinite(v)) throw new Error(`ROOM_INVALID: facility '${k}' must be finite`); }
    else if (typeof v !== "boolean") throw new Error(`ROOM_INVALID: facility '${k}' must be a string, number or boolean`);
    out[k] = v as string | number | boolean;
  }
  return out;
}

// ─── Room shape invariants ──────────────────────────────────────────────────────

export type RoomShape = {
  roomType: string; capacity: number; vcEnabled: boolean;
  openingTime: string | null; closingTime: string | null;
};

/** Cross-field invariants shared by command pre-check, consumer and DB CHECKs. Throws ROOM_INVALID. */
export function assertRoomShape(s: RoomShape): void {
  if (!(ROOM_TYPES as readonly string[]).includes(s.roomType)) throw new Error(`ROOM_INVALID: unknown room type '${s.roomType}'`);
  if (!Number.isInteger(s.capacity) || s.capacity < 1 || s.capacity > 100_000) throw new Error("ROOM_INVALID: capacity must be an integer 1..100000");
  if (s.roomType !== "physical" && !s.vcEnabled) throw new Error(`ROOM_INVALID: a ${s.roomType} room must be VC-enabled`);
  const o = s.openingTime === null ? null : hhmmToMinutes(s.openingTime);
  const c = s.closingTime === null ? null : hhmmToMinutes(s.closingTime);
  if ((s.openingTime === null) !== (s.closingTime === null)) throw new Error("ROOM_INVALID: openingTime and closingTime must be set together");
  if ((s.openingTime !== null && o === null) || (s.closingTime !== null && c === null)) throw new Error("ROOM_INVALID: operating hours must be HH:MM");
  if (o !== null && c !== null && c <= o) throw new Error("ROOM_INVALID: closingTime must be after openingTime");
}

/** Only active ↔ under_maintenance is amendable; decommissioned is terminal. */
export function assertStatusTransition(from: string, to: string): void {
  if (from === "decommissioned") throw new Error("ROOM_INVALID: a decommissioned room cannot be modified");
  if (from === to) return;
  if (!(SETTABLE_STATUSES as readonly string[]).includes(to)) throw new Error(`ROOM_INVALID: status '${to}' cannot be set by amend (use deactivate to decommission)`);
}

// ─── Blackout windows (date or datetime ranges) ─────────────────────────────────

/** Start of the IST calendar day `iso` (YYYY-MM-DD) as a UTC epoch ms. */
export function istDayStartMs(iso: string): number {
  if (!isValidIsoDate(iso)) throw new Error(`ROOM_INVALID: '${iso}' is not a valid YYYY-MM-DD date`);
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) - IST_OFFSET_MIN * MS_PER_MIN;
}

/** Inclusive whole-day range (IST) → absolute instants [start, end). */
export function dateRangeToInstants(startDate: string, endDate: string): { startAt: string; endAt: string } {
  if (endDate < startDate) throw new Error("ROOM_INVALID: endDate must not precede startDate");
  return {
    startAt: new Date(istDayStartMs(startDate)).toISOString(),
    endAt: new Date(istDayStartMs(endDate) + MS_PER_DAY).toISOString(),
  };
}

export function assertInstantRange(startAt: string, endAt: string): void {
  const s = Date.parse(startAt); const e = Date.parse(endAt);
  if (Number.isNaN(s) || Number.isNaN(e)) throw new Error("ROOM_INVALID: blackout startAt/endAt must be ISO-8601 datetimes");
  if (e <= s) throw new Error("ROOM_INVALID: blackout endAt must be after startAt");
}

// ─── Availability query (pure) ──────────────────────────────────────────────────

export type AvailabilityRoom = {
  status: string; openingTime: string | null; closingTime: string | null;
};
export type AvailabilityBlackout = { id: string; startAt: string | Date; endAt: string | Date; kind?: string; reason?: string };
export type Slot = { from: string; to: string };

export type UnavailableReason =
  | { code: "ROOM_UNDER_MAINTENANCE" | "ROOM_DECOMMISSIONED" }
  | { code: "OUTSIDE_OPERATING_HOURS"; detail: { operatingFrom: string; operatingTo: string } }
  | { code: "BLACKOUT"; detail: { blackoutIds: string[] } }
  | { code: "FULLY_BLACKED_OUT"; detail: { blackoutIds: string[] } };

export type Availability = {
  available: boolean;
  reasons: UnavailableReason[];
  /** The room's daily operating window (whole day when no hours are configured). */
  operatingWindow: Slot;
  /** Remaining bookable windows on the date after operating hours and blackouts. Empty when status is not active. */
  freeWindows: Slot[];
};

const asMs = (v: string | Date): number => (v instanceof Date ? v.getTime() : Date.parse(v));

/**
 * Is the room usable on `date` (IST), optionally for the half-open wall-clock `slot` [from, to)?
 *   1. status must be `active`;
 *   2. the slot must lie inside the daily operating hours (no hours configured = whole day);
 *   3. the slot must not overlap any ACTIVE blackout (caller passes only active ones).
 * Without a slot the room is available iff at least one free window remains on that date.
 * Adjacent intervals (slot ends exactly when a blackout starts) do NOT overlap.
 */
export function checkRoomAvailability(
  room: AvailabilityRoom, blackouts: readonly AvailabilityBlackout[], date: string, slot?: Slot,
): Availability {
  const dayStart = istDayStartMs(date);
  const open = room.openingTime === null ? 0 : hhmmToMinutes(room.openingTime) ?? 0;
  const close = room.closingTime === null ? DAY_MIN : hhmmToMinutes(room.closingTime) ?? DAY_MIN;
  const operatingWindow: Slot = { from: minutesToHHMM(open), to: minutesToHHMM(close) };

  let slotFrom: number | null = null;
  let slotTo: number | null = null;
  if (slot) {
    const f = hhmmToMinutes(slot.from);
    const t = slot.to === "24:00" ? DAY_MIN : hhmmToMinutes(slot.to);
    if (f === null || t === null) throw new Error("ROOM_INVALID: slot from/to must be HH:MM");
    if (t <= f) throw new Error("ROOM_INVALID: slot end must be after slot start");
    slotFrom = f; slotTo = t;
  }

  // Blackouts clipped to the day, as [fromMin, toMin) relative to IST midnight.
  const clipped = blackouts
    .map((b) => ({
      id: b.id,
      // round OUTWARD (floor start, ceil end) so a blackout never shrinks below its real extent
      from: Math.max(0, Math.floor((asMs(b.startAt) - dayStart) / MS_PER_MIN)),
      to: Math.min(DAY_MIN, Math.ceil((asMs(b.endAt) - dayStart) / MS_PER_MIN)),
    }))
    .filter((b) => b.to > b.from)
    .sort((a, b) => a.from - b.from);

  // free windows = [open, close) minus the blackouts
  const free: Array<[number, number]> = [];
  let cursor = open;
  for (const b of clipped) {
    if (b.to <= cursor) continue;
    if (b.from > cursor) free.push([cursor, Math.min(b.from, close)]);
    cursor = Math.max(cursor, b.to);
    if (cursor >= close) break;
  }
  if (cursor < close) free.push([cursor, close]);
  const freeWindows = free.filter(([a, b]) => b > a).map(([a, b]) => ({ from: minutesToHHMM(a), to: minutesToHHMM(b) }));

  const reasons: UnavailableReason[] = [];
  if (room.status === "under_maintenance") reasons.push({ code: "ROOM_UNDER_MAINTENANCE" });
  else if (room.status === "decommissioned") reasons.push({ code: "ROOM_DECOMMISSIONED" });
  if (room.status !== "active") return { available: false, reasons, operatingWindow, freeWindows: [] };

  if (slotFrom !== null && slotTo !== null) {
    if (slotFrom < open || slotTo > close) {
      reasons.push({ code: "OUTSIDE_OPERATING_HOURS", detail: { operatingFrom: operatingWindow.from, operatingTo: operatingWindow.to } });
    }
    const hit = clipped.filter((b) => b.from < slotTo! && b.to > slotFrom!).map((b) => b.id);
    if (hit.length > 0) reasons.push({ code: "BLACKOUT", detail: { blackoutIds: hit } });
  } else if (freeWindows.length === 0) {
    reasons.push({ code: "FULLY_BLACKED_OUT", detail: { blackoutIds: clipped.map((b) => b.id) } });
  }
  return { available: reasons.length === 0, reasons, operatingWindow, freeWindows };
}

// ─── Id derivation (idempotency) ────────────────────────────────────────────────

const norm = (s: string): string => createHash("sha256").update(s.trim().toLowerCase()).digest("hex").slice(0, 16);

export function deriveRoomId(tenantId: string, courtId: string, roomCode: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:court-room:${courtId}:${norm(roomCode)}`);
}
export function deriveBlackoutId(tenantId: string, roomId: string, startAt: string, endAt: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:court-room-blackout:${roomId}:${new Date(startAt).toISOString()}:${new Date(endAt).toISOString()}`);
}
