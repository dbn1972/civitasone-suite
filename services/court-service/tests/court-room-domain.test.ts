/**
 * court-room pure domain (no DB, no clock). All wall-clock values are IST (UTC+05:30).
 * Reference: Court Room No. 3, District Court Complex, Nagpur — sits 10:00-17:00.
 */
import { describe, it, expect } from "vitest";
import {
  normalizeRoomCode, validateFacilities, assertRoomShape, assertStatusTransition, dateRangeToInstants,
  assertInstantRange, checkRoomAvailability, hhmmToMinutes, minutesToHHMM, normalizeHHMM, deriveRoomId, deriveBlackoutId,
  type AvailabilityBlackout,
} from "../src/modules/court-room/domain.js";

const T = "aaaaaaaa-1111-4000-8000-000000000001";
const C1 = "bbbbbbbb-1111-4000-8000-000000000001";
const C2 = "bbbbbbbb-2222-4000-8000-000000000002";
const ROOM = { status: "active", openingTime: "10:00", closingTime: "17:00" };
const DAY = "2027-03-15"; // Monday

/** IST wall-clock on DAY -> ISO instant */
const ist = (hhmm: string, day = DAY) => new Date(Date.parse(`${day}T${hhmm}:00+05:30`)).toISOString();
const bo = (id: string, from: string, to: string): AvailabilityBlackout => ({ id, startAt: ist(from), endAt: ist(to) });

describe("primitives", () => {
  it("HH:MM parsing / formatting", () => {
    expect(hhmmToMinutes("09:30")).toBe(570);
    expect(hhmmToMinutes("09:30:00")).toBe(570);
    expect(hhmmToMinutes("24:00")).toBeNull();
    expect(hhmmToMinutes("9:30")).toBeNull();
    expect(minutesToHHMM(1440)).toBe("24:00");
    expect(normalizeHHMM("10:00:00")).toBe("10:00");
    expect(normalizeHHMM(null)).toBeNull();
  });
  it("room codes are upper-cased and constrained", () => {
    expect(normalizeRoomCode(" cr-03 ")).toBe("CR-03");
    expect(() => normalizeRoomCode("bad code!")).toThrow(/ROOM_INVALID/);
    expect(() => normalizeRoomCode("")).toThrow(/ROOM_INVALID/);
  });
  it("facilities: scalar key->value bag only", () => {
    expect(validateFacilities({ projector: true, witnessBox: true, vcEquipment: "Poly Studio X50", microphones: 6 }))
      .toEqual({ projector: true, witnessBox: true, vcEquipment: "Poly Studio X50", microphones: 6 });
    expect(() => validateFacilities({ "bad key": true })).toThrow(/ROOM_INVALID/);
    expect(() => validateFacilities({ nested: { a: 1 } })).toThrow(/ROOM_INVALID/);
    expect(() => validateFacilities([])).toThrow(/ROOM_INVALID/);
  });
});

describe("assertRoomShape / assertStatusTransition", () => {
  const ok = { roomType: "physical", capacity: 60, vcEnabled: true, openingTime: "10:00", closingTime: "17:00" };
  it("accepts a valid physical VC-enabled room and a room with no hours", () => {
    expect(() => assertRoomShape(ok)).not.toThrow();
    expect(() => assertRoomShape({ ...ok, openingTime: null, closingTime: null })).not.toThrow();
  });
  it("virtual/hybrid must be VC-enabled", () => {
    expect(() => assertRoomShape({ ...ok, roomType: "virtual", vcEnabled: false })).toThrow(/VC-enabled/);
    expect(() => assertRoomShape({ ...ok, roomType: "hybrid", vcEnabled: false })).toThrow(/VC-enabled/);
    expect(() => assertRoomShape({ ...ok, roomType: "hybrid", vcEnabled: true })).not.toThrow();
  });
  it("capacity, hours-pairing and hours-order are enforced", () => {
    expect(() => assertRoomShape({ ...ok, capacity: 0 })).toThrow(/capacity/);
    expect(() => assertRoomShape({ ...ok, closingTime: null })).toThrow(/together/);
    expect(() => assertRoomShape({ ...ok, openingTime: "17:00", closingTime: "10:00" })).toThrow(/after/);
    expect(() => assertRoomShape({ ...ok, roomType: "courtyard" })).toThrow(/unknown room type/);
  });
  it("decommissioned is terminal; amend cannot decommission", () => {
    expect(() => assertStatusTransition("active", "under_maintenance")).not.toThrow();
    expect(() => assertStatusTransition("under_maintenance", "active")).not.toThrow();
    expect(() => assertStatusTransition("decommissioned", "active")).toThrow(/decommissioned/);
    expect(() => assertStatusTransition("active", "decommissioned")).toThrow(/deactivate/);
    expect(() => assertStatusTransition("decommissioned", "decommissioned")).toThrow(/decommissioned/); // no-op amend is still refused
  });
});

describe("blackout instants", () => {
  it("a whole-day IST range is [00:00 IST, next 00:00 IST)", () => {
    expect(dateRangeToInstants("2027-03-15", "2027-03-16")).toEqual({
      startAt: "2027-03-14T18:30:00.000Z", endAt: "2027-03-16T18:30:00.000Z",
    });
  });
  it("rejects reversed / invalid ranges", () => {
    expect(() => dateRangeToInstants("2027-03-16", "2027-03-15")).toThrow(/precede/);
    expect(() => dateRangeToInstants("2027-02-30", "2027-03-01")).toThrow(/valid/);
    expect(() => assertInstantRange(ist("11:00"), ist("11:00"))).toThrow(/after/);
    expect(() => assertInstantRange("nonsense", ist("11:00"))).toThrow(/ISO/);
  });
});

describe("checkRoomAvailability", () => {
  it("no blackouts: available, full operating window free", () => {
    const r = checkRoomAvailability(ROOM, [], DAY);
    expect(r).toMatchObject({ available: true, reasons: [], operatingWindow: { from: "10:00", to: "17:00" }, freeWindows: [{ from: "10:00", to: "17:00" }] });
  });
  it("a room with no configured hours is open all day", () => {
    const r = checkRoomAvailability({ status: "active", openingTime: null, closingTime: null }, [], DAY, { from: "06:00", to: "23:00" });
    expect(r.available).toBe(true);
    expect(r.operatingWindow).toEqual({ from: "00:00", to: "24:00" });
  });
  it("slot inside / on the boundary of operating hours is available; outside is not", () => {
    expect(checkRoomAvailability(ROOM, [], DAY, { from: "10:00", to: "17:00" }).available).toBe(true);
    const early = checkRoomAvailability(ROOM, [], DAY, { from: "09:30", to: "10:30" });
    expect(early.available).toBe(false);
    expect(early.reasons).toEqual([{ code: "OUTSIDE_OPERATING_HOURS", detail: { operatingFrom: "10:00", operatingTo: "17:00" } }]);
    expect(checkRoomAvailability(ROOM, [], DAY, { from: "16:30", to: "17:30" }).available).toBe(false);
  });
  it("status gates availability regardless of hours/blackouts", () => {
    const m = checkRoomAvailability({ ...ROOM, status: "under_maintenance" }, [], DAY);
    expect(m).toMatchObject({ available: false, reasons: [{ code: "ROOM_UNDER_MAINTENANCE" }], freeWindows: [] });
    expect(checkRoomAvailability({ ...ROOM, status: "decommissioned" }, [], DAY).reasons).toEqual([{ code: "ROOM_DECOMMISSIONED" }]);
  });
  it("a blackout splits the day; slot overlap is blocked, adjacency is not", () => {
    const b = [bo("b1", "12:00", "14:00")];
    const r = checkRoomAvailability(ROOM, b, DAY);
    expect(r.available).toBe(true);
    expect(r.freeWindows).toEqual([{ from: "10:00", to: "12:00" }, { from: "14:00", to: "17:00" }]);
    const hit = checkRoomAvailability(ROOM, b, DAY, { from: "11:30", to: "12:30" });
    expect(hit).toMatchObject({ available: false, reasons: [{ code: "BLACKOUT", detail: { blackoutIds: ["b1"] } }] });
    expect(checkRoomAvailability(ROOM, b, DAY, { from: "11:00", to: "12:00" }).available).toBe(true); // ends as blackout starts
    expect(checkRoomAvailability(ROOM, b, DAY, { from: "14:00", to: "15:00" }).available).toBe(true); // starts as blackout ends
  });
  it("overlapping and out-of-hours blackouts are merged/clipped into the free windows", () => {
    const r = checkRoomAvailability(ROOM, [bo("a", "09:00", "11:00"), bo("b", "10:30", "12:00"), bo("c", "16:30", "18:00")], DAY);
    expect(r.freeWindows).toEqual([{ from: "12:00", to: "16:30" }]);
  });
  it("a whole-day blackout (multi-day, IST) blacks the room out; the next day is free", () => {
    const { startAt, endAt } = dateRangeToInstants("2027-03-15", "2027-03-16");
    const b = [{ id: "reno", startAt, endAt }];
    const d1 = checkRoomAvailability(ROOM, b, "2027-03-15");
    expect(d1).toMatchObject({ available: false, freeWindows: [], reasons: [{ code: "FULLY_BLACKED_OUT", detail: { blackoutIds: ["reno"] } }] });
    expect(checkRoomAvailability(ROOM, b, "2027-03-16").available).toBe(false);
    expect(checkRoomAvailability(ROOM, b, "2027-03-17").available).toBe(true);
    expect(checkRoomAvailability(ROOM, b, "2027-03-14").available).toBe(true);
  });
  it("a blackout that ends before opening does not affect the day", () => {
    expect(checkRoomAvailability(ROOM, [bo("early", "06:00", "10:00")], DAY).freeWindows).toEqual([{ from: "10:00", to: "17:00" }]);
  });
  it("blackout instants outside the IST day are ignored (UTC vs IST boundary)", () => {
    // 2027-03-14 22:00 IST .. 2027-03-15 00:00 IST is the previous IST day
    const prev = [{ id: "p", startAt: ist("22:00", "2027-03-14"), endAt: ist("00:00", "2027-03-15") }];
    expect(checkRoomAvailability({ status: "active", openingTime: null, closingTime: null }, prev, DAY).freeWindows).toEqual([{ from: "00:00", to: "24:00" }]);
  });
  it("sub-minute blackout edges round OUTWARD (never shrink the blackout)", () => {
    const at = (hms: string) => new Date(Date.parse(`${DAY}T${hms}+05:30`)).toISOString();
    const b = [{ id: "s", startAt: at("10:00:30"), endAt: at("10:30:30") }];
    // covers [10:00,10:31): a 10:00-10:01 slot is blocked, 10:31 onwards is free
    expect(checkRoomAvailability(ROOM, b, DAY, { from: "10:00", to: "10:01" }).available).toBe(false);
    expect(checkRoomAvailability(ROOM, b, DAY, { from: "10:30", to: "10:31" }).available).toBe(false);
    expect(checkRoomAvailability(ROOM, b, DAY, { from: "10:31", to: "11:00" }).available).toBe(true);
    // a blackout shorter than a minute still blocks its minute
    const tiny = [{ id: "t", startAt: at("12:00:10"), endAt: at("12:00:40") }];
    expect(checkRoomAvailability(ROOM, tiny, DAY, { from: "12:00", to: "12:01" }).available).toBe(false);
    expect(checkRoomAvailability(ROOM, tiny, DAY).freeWindows).toEqual([{ from: "10:00", to: "12:00" }, { from: "12:01", to: "17:00" }]);
  });
  it("invalid slot is rejected", () => {
    expect(() => checkRoomAvailability(ROOM, [], DAY, { from: "11:00", to: "10:00" })).toThrow(/after/);
    expect(() => checkRoomAvailability(ROOM, [], DAY, { from: "xx", to: "10:00" })).toThrow(/HH:MM/);
    expect(() => checkRoomAvailability(ROOM, [], "2027-13-01")).toThrow(/valid/);
  });
});

describe("id derivation", () => {
  it("is deterministic, code-case-insensitive and scoped by court/tenant", () => {
    expect(deriveRoomId(T, C1, "CR-03")).toBe(deriveRoomId(T, C1, "cr-03"));
    expect(deriveRoomId(T, C1, "CR-03")).not.toBe(deriveRoomId(T, C2, "CR-03"));
    expect(deriveRoomId(T, C1, "CR-03")).not.toBe(deriveRoomId(T, C1, "CR-04"));
    const r = deriveRoomId(T, C1, "CR-03");
    expect(deriveBlackoutId(T, r, ist("10:00"), ist("11:00"))).toBe(deriveBlackoutId(T, r, ist("10:00"), ist("11:00")));
    expect(deriveBlackoutId(T, r, ist("10:00"), ist("11:00"))).not.toBe(deriveBlackoutId(T, r, ist("10:00"), ist("12:00")));
  });
});
