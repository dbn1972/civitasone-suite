import { describe, it, expect } from "vitest";
import {
  assertTransition, consentAllowsSessions, parsePaise, decideNotesAccess, canWriteNotes, isOpen,
  NOTE_READ_ROLES, NOTE_WRITE_ROLES, MEDIATION_STATUSES,
} from "../src/modules/court-mediation/domain.js";

const MED = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const PARTY = "33333333-3333-4333-8333-333333333333";
const m = { mediatorActorId: MED };

describe("lifecycle state machine", () => {
  it("allows the happy path refer -> assign -> session -> settle -> compromise", () => {
    expect(() => assertTransition("referred", "mediator_assigned")).not.toThrow();
    expect(() => assertTransition("mediator_assigned", "in_session")).not.toThrow();
    expect(() => assertTransition("in_session", "settled")).not.toThrow();
    expect(() => assertTransition("settled", "compromise_referred")).not.toThrow();
  });
  it("allows failure from any open state and return-to-court from failed/settled", () => {
    for (const s of ["referred", "mediator_assigned", "in_session"]) expect(() => assertTransition(s, "failed")).not.toThrow();
    expect(() => assertTransition("failed", "returned_to_court")).not.toThrow();
    expect(() => assertTransition("settled", "returned_to_court")).not.toThrow();
  });
  it("rejects skipping steps and leaving terminal states", () => {
    expect(() => assertTransition("referred", "settled")).toThrow(/MEDIATION_INVALID_TRANSITION/);
    expect(() => assertTransition("mediator_assigned", "settled")).toThrow(/MEDIATION_INVALID_TRANSITION/);
    expect(() => assertTransition("returned_to_court", "failed")).toThrow(/MEDIATION_INVALID_TRANSITION/);
    expect(() => assertTransition("compromise_referred", "returned_to_court")).toThrow(/MEDIATION_INVALID_TRANSITION/);
    expect(() => assertTransition("failed", "compromise_referred")).toThrow(/MEDIATION_INVALID_TRANSITION/);
  });
  it("isOpen covers exactly the non-terminal states", () => {
    expect(MEDIATION_STATUSES.filter(isOpen)).toEqual(["referred", "mediator_assigned", "in_session"]);
  });
});

describe("consent gate for sessions", () => {
  it("needs at least one consent and no decline", () => {
    expect(consentAllowsSessions([]).ok).toBe(false);
    expect(consentAllowsSessions(["consented"]).ok).toBe(true);
    expect(consentAllowsSessions(["consented", "declined"]).ok).toBe(false);
  });
});

describe("money is BigInt paise", () => {
  it("parses beyond Number.MAX_SAFE_INTEGER without precision loss", () => {
    expect(parsePaise("9007199254740993")).toBe(9007199254740993n);
    expect(parsePaise("0")).toBe(0n);
    expect(parsePaise(1250000)).toBe(1250000n);
  });
  it("rejects negatives, decimals, floats and junk", () => {
    for (const bad of ["-1", "12.5", "1e3", "", "abc", 12.5, -4, Number.MAX_SAFE_INTEGER + 2]) expect(() => parsePaise(bad as never)).toThrow(/MEDIATION_INVALID/);
  });
});

describe("confidentiality — decideNotesAccess (mediation privilege)", () => {
  it("the assigned mediator reads ALL notes", () => {
    expect(decideNotesAccess({ actorId: MED, roles: ["mediator"] }, m, [])).toEqual({ allowed: true, scope: "all" });
  });
  it("a judge is DENIED", () => {
    expect(decideNotesAccess({ actorId: OTHER, roles: ["judge"] }, m, [])).toEqual({ allowed: false, reason: "bench_denied" });
  });
  it("a judge is denied even when the SAME principal is the assigned mediator (role conflict)", () => {
    expect(decideNotesAccess({ actorId: MED, roles: ["judge", "mediator"] }, m, [])).toEqual({ allowed: false, reason: "bench_denied" });
    expect(canWriteNotes({ actorId: MED, roles: ["judge", "mediator"] }, m)).toBe(false);
  });
  it("general court roles are DENIED — registrar, court_clerk, court_admin, super_admin", () => {
    for (const r of ["registrar", "court_clerk", "court_admin", "super_admin"]) {
      expect(decideNotesAccess({ actorId: MED, roles: [r] }, m, [])).toMatchObject({ allowed: false });
      expect((NOTE_READ_ROLES as readonly string[]).includes(r)).toBe(false);
    }
  });
  it("a mediator who is NOT the one assigned to this mediation is denied", () => {
    expect(decideNotesAccess({ actorId: OTHER, roles: ["mediator"] }, m, [])).toEqual({ allowed: false, reason: "not_assigned_mediator" });
    expect(decideNotesAccess({ actorId: MED, roles: ["mediator"] }, { mediatorActorId: null }, [])).toMatchObject({ allowed: false });
  });
  it("a party's principal sees shared notes only; a stranger advocate is denied", () => {
    expect(decideNotesAccess({ actorId: PARTY, roles: ["advocate"] }, m, [PARTY])).toEqual({ allowed: true, scope: "shared_only" });
    expect(decideNotesAccess({ actorId: OTHER, roles: ["advocate"] }, m, [PARTY])).toEqual({ allowed: false, reason: "not_a_party_to_mediation" });
  });
  it("only the mediator role writes notes", () => {
    expect(NOTE_WRITE_ROLES).toEqual(["mediator"]);
    expect(canWriteNotes({ actorId: MED, roles: ["mediator"] }, m)).toBe(true);
    expect(canWriteNotes({ actorId: PARTY, roles: ["advocate"] }, m)).toBe(false);
    expect(canWriteNotes({ actorId: OTHER, roles: ["mediator"] }, m)).toBe(false);
  });
});
