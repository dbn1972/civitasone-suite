import { describe, expect, it } from "vitest";
import { decideBlockReason, hasAnyRole } from "./guard";

describe("decideBlockReason (maker-checker + self-interest UX hint)", () => {
  it("allows a deciding role who is neither maker nor subject", () => {
    expect(decideBlockReason({ currentUserId: "u2", canDecide: true, proposerIds: ["u1"], subjectUserId: "u3" })).toBeNull();
  });
  it("blocks a role that cannot decide", () => {
    expect(decideBlockReason({ currentUserId: "u2", canDecide: false })).toMatch(/role cannot decide/i);
  });
  it("blocks the proposer (any of several maker ids)", () => {
    expect(decideBlockReason({ currentUserId: "u1", canDecide: true, proposerIds: [null, "u1"] })).toMatch(/proposed this/i);
  });
  it("blocks the subject employee's own login", () => {
    expect(decideBlockReason({ currentUserId: "u3", canDecide: true, proposerIds: ["u1"], subjectUserId: "u3" })).toMatch(/your own record/i);
  });
  it("does not block on unknown ids", () => {
    expect(decideBlockReason({ currentUserId: null, canDecide: true, proposerIds: ["u1"], subjectUserId: "u3" })).toBeNull();
  });
  it("hasAnyRole matches intersection", () => {
    expect(hasAnyRole(["a", "hr_admin"], ["hr_admin"])).toBe(true);
    expect(hasAnyRole(["a"], ["hr_admin"])).toBe(false);
  });
});
