import { describe, it, expect } from "vitest";
import { travelRequestSchema } from "./routes.js";

const base = { purpose: "Audit visit", destination: "Pune", fromDate: "2027-02-10", toDate: "2027-02-12" };

describe("travelRequestSchema date order", () => {
  it("accepts toDate >= fromDate", () => {
    expect(travelRequestSchema.safeParse(base).success).toBe(true);
    expect(travelRequestSchema.safeParse({ ...base, toDate: base.fromDate }).success).toBe(true);
  });
  it("rejects toDate before fromDate", () => {
    const r = travelRequestSchema.safeParse({ ...base, toDate: "2027-02-09" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]!.path).toEqual(["toDate"]);
  });
});
