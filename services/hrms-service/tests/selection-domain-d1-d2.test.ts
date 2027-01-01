/** D1/D2 pure guards: selection-entry application checks + the offer gate on selection outcome. */
import { describe, it, expect } from "vitest";
import { checkEntryApplications, offerSelectionGate, type ApplicationFacts } from "../src/modules/recruitment/selection-domain.js";

const JOB = "j1";
const app = (id: string, over: Partial<ApplicationFacts> = {}): ApplicationFacts =>
  ({ id, jobOpeningId: JOB, screeningDecision: "shortlisted", stage: "shortlisted", status: "active", ...over });
const NOW = Date.parse("2027-01-10T00:00:00Z");

describe("checkEntryApplications (D1)", () => {
  it("accepts shortlisted, active, same-opening applications", () => {
    expect(checkEntryApplications(["a"], JOB, new Map([["a", app("a")]]))).toEqual({ notFound: [], wrongOpening: [], ineligible: [] });
  });
  it("flags a nonexistent application", () => {
    expect(checkEntryApplications(["ghost"], JOB, new Map()).notFound).toEqual(["ghost"]);
  });
  it("flags another opening's application", () => {
    expect(checkEntryApplications(["a"], JOB, new Map([["a", app("a", { jobOpeningId: "j2" })]])).wrongOpening).toEqual(["a"]);
  });
  it("flags rejected / withdrawn / not_selected / not-shortlisted applications as ineligible", () => {
    const m = new Map([
      ["r", app("r", { status: "rejected" })], ["w", app("w", { stage: "withdrawn" })], ["n", app("n", { stage: "not_selected" })],
      ["p", app("p", { screeningDecision: "pending" })], ["i", app("i", { screeningDecision: "ineligible" })],
    ]);
    expect(checkEntryApplications([...m.keys()], JOB, m).ineligible.sort()).toEqual(["i", "n", "p", "r", "w"]);
  });
});

describe("offerSelectionGate (D2)", () => {
  const pub = (category: string, validityUntil = "2027-02-01") => ({ category, listStatus: "published", validityUntil });
  it("allows a selected entry on a published in-validity list", () => {
    expect(offerSelectionGate([pub("selected")], NOW)).toBeNull();
  });
  it("refuses a waitlisted-only candidate with WAITLISTED", () => {
    expect(offerSelectionGate([pub("waitlist")], NOW)?.code).toBe("WAITLISTED");
  });
  it("refuses a candidate on no list, a draft/approved list, or an expired-validity list with NOT_SELECTED", () => {
    expect(offerSelectionGate([], NOW)?.code).toBe("NOT_SELECTED");
    expect(offerSelectionGate([{ category: "selected", listStatus: "approved", validityUntil: "2027-02-01" }], NOW)?.code).toBe("NOT_SELECTED");
    expect(offerSelectionGate([pub("selected", "2026-12-01")], NOW)?.code).toBe("NOT_SELECTED");
  });
});
