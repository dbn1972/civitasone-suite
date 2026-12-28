import { describe, it, expect } from "vitest";
import { createTrainingBody } from "./validators.js";

const base = { title: "Advanced Excel", fromDate: "2027-01-10", toDate: "2027-01-12" };

describe("createTrainingBody date order", () => {
  it("accepts toDate on or after fromDate", () => {
    expect(createTrainingBody.safeParse(base).success).toBe(true);
    expect(createTrainingBody.safeParse({ ...base, toDate: base.fromDate }).success).toBe(true);
  });
  it("rejects toDate before fromDate on toDate", () => {
    const r = createTrainingBody.safeParse({ ...base, toDate: "2027-01-09" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]!.path).toEqual(["toDate"]);
  });
});
