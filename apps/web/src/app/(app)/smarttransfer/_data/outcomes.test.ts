import { describe, expect, it } from "vitest";
import { failureOf, GENERIC_REJECTED, httpCodeMessage, outcomeMessage } from "./outcomes";

describe("command outcome wording", () => {
  it("explains a maker-checker refusal in plain language, never the code", () => {
    const msg = outcomeMessage("SOD_VIOLATION");
    expect(msg).toMatch(/different person/i);
    expect(msg).not.toMatch(/SOD_VIOLATION/);
  });
  it("falls back to a generic message for an unknown code", () => {
    expect(outcomeMessage("SOMETHING_NEW")).toBe(GENERIC_REJECTED);
    expect(outcomeMessage(null)).toBe(GENERIC_REJECTED);
  });
  it("a succeeded command has no failure; a rejected one does", () => {
    expect(failureOf({ status: "succeeded" })).toBeNull();
    expect(failureOf({ status: "rejected", code: "INSUFFICIENT_AUTHORITY" })).toMatch(/authority/i);
  });
  it("maps the synchronous 403 codes", () => {
    expect(httpCodeMessage("INSUFFICIENT_AUTHORITY")).toMatch(/authority/i);
    expect(httpCodeMessage("MAKER_CHECKER_VIOLATION")).toMatch(/different person/i);
    expect(httpCodeMessage("VALIDATION_ERROR")).toBeNull();
  });
});
