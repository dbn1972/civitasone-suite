/**
 * DEF-42 regression: visitor badge rendered_payload + photo_ref are sealed at rest (same enc:v2
 * encryptedText envelope as visitor_name/phone), and the Redis evacuation roster is sealed + TTL'd.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { printJobs } from "../src/modules/badge-print/schema.js";
import { visitRequests } from "../src/modules/visit-request/schema.js";
import { isEncrypted } from "../src/shared/pii-crypto.js";
import {
  addToRoster,
  getFullRoster,
  ROSTER_TTL_SECONDS_DEFAULT,
  setRosterStoreForTests,
  type RosterEntry,
} from "../src/modules/evacuation/roster.js";

type Col = { mapToDriverValue(v: unknown): unknown; mapFromDriverValue(v: unknown): unknown };

describe("DEF-42 sealed columns", () => {
  it.each([
    ["print_jobs.rendered_payload", getTableColumns(printJobs).renderedPayload, "^XA^FDJane Visitor^FS^XZ"],
    ["visit_requests.photo_ref", getTableColumns(visitRequests).photoRef, "visitor/photos/tenant-1/jane.jpg"],
  ])("%s is stored as an enc:v2 envelope, never plaintext, and round-trips", (_n, col, plain) => {
    const c = col as unknown as Col;
    const stored = c.mapToDriverValue(plain) as string;
    expect(stored).not.toContain(plain);
    expect(isEncrypted(stored)).toBe(true);
    expect(c.mapFromDriverValue(stored)).toBe(plain);
    // legacy plaintext rows (pre-DEF-42) still read back
    expect(c.mapFromDriverValue(plain)).toBe(plain);
  });
});

describe("DEF-42 evacuation roster", () => {
  const T = "11111111-1111-1111-1111-111111111111";
  const entry: RosterEntry = {
    passId: "pass-1",
    visitorName: "Jane Visitor",
    hostName: "Host",
    checkInTime: "2026-01-01T09:00:00.000Z",
    lastKnownGate: "G1",
    contactNumber: "9876543210",
    evacuated: false,
  };
  let hashes: Map<string, Map<string, string>>;
  let ttls: Map<string, number>;

  beforeEach(() => {
    hashes = new Map();
    ttls = new Map();
    setRosterStoreForTests({
      async hset(k, f, v) {
        const h = hashes.get(k) ?? new Map<string, string>();
        hashes.set(k, h);
        const isNew = !h.has(f);
        h.set(f, v);
        return isNew;
      },
      async hdel(k, f) {
        return hashes.get(k)?.delete(f) ?? false;
      },
      async hgetall(k) {
        return Object.fromEntries(hashes.get(k) ?? []);
      },
      async incr() {},
      async decr() {},
      async get() {
        return null;
      },
      async expire(k, s) {
        ttls.set(k, s);
      },
    });
  });

  it("stores the roster entry sealed (no plaintext name/phone in Redis) and reads it back", async () => {
    await addToRoster(T, "loc-1", entry);
    const raw = [...hashes.values()].flatMap((h) => [...h.values()]);
    expect(raw).toHaveLength(1);
    expect(isEncrypted(raw[0]!)).toBe(true);
    expect(raw[0]).not.toContain("Jane Visitor");
    expect(raw[0]).not.toContain("9876543210");
    expect(await getFullRoster(T, "loc-1")).toEqual([entry]);
  });

  it("sets a TTL on both the roster hash and the counter key", async () => {
    await addToRoster(T, "loc-1", entry);
    expect(ttls.size).toBe(2);
    for (const s of ttls.values()) expect(s).toBe(ROSTER_TTL_SECONDS_DEFAULT);
    expect(ROSTER_TTL_SECONDS_DEFAULT).toBeGreaterThan(0);
  });

  it("still reads legacy plaintext roster entries", async () => {
    hashes.set(`visitor:${T}:evacuation:roster:loc-1`, new Map([["pass-1", JSON.stringify(entry)]]));
    expect(await getFullRoster(T, "loc-1")).toEqual([entry]);
  });
});
