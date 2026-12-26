import { describe, it, expect } from "vitest";
import { payComponentsLoadState } from "./payComponentsPageState";

describe("payComponentsLoadState (F1)", () => {
  it("ok when data loaded", () => {
    expect(payComponentsLoadState({ source: "api", data: {}, status: 200 })).toBe("ok");
  });
  it("feature-off for a 404 PAY_COMPONENTS_DISABLED surfaced as an error", () => {
    expect(payComponentsLoadState({ source: "error", data: null, status: 404, errorCode: "PAY_COMPONENTS_DISABLED" })).toBe("feature-off");
  });
  it("not-found for a typed NOT_FOUND 404", () => {
    expect(payComponentsLoadState({ source: "error", data: null, status: 404, errorCode: "NOT_FOUND" })).toBe("not-found");
  });
  it("not-found for a 200 with an unusable body", () => {
    expect(payComponentsLoadState({ source: "api", data: null, status: 200 })).toBe("not-found");
  });
  it("error for a real outage (5xx / timeout)", () => {
    expect(payComponentsLoadState({ source: "error", data: null, status: 503 })).toBe("error");
    expect(payComponentsLoadState({ source: "error", data: null })).toBe("error");
  });
});
