import { describe, it, expect } from "vitest";
import { promotionStats } from "./promotionStats";

describe("promotionStats", () => {
  it("partitions every row into exactly one bucket and reconciles to the total", () => {
    const statuses = ["pending", "pending_approval", "pending_effective", "dept_approved", "approved", "finance_approved", "signed", "completed", "completed", "cancelled", "weird"];
    const s = promotionStats(statuses.map((status) => ({ status })));
    expect(s).toEqual({ initiated: 1, inApproval: 3, approved: 2, signedIssued: 3, cancelled: 1, other: 1 });
    expect(Object.values(s).reduce((a, b) => a + b, 0)).toBe(statuses.length);
  });

  it("counts a completed row once (not under both Approved and Signed & Issued)", () => {
    const s = promotionStats([{ status: "completed" }]);
    expect(s.approved).toBe(0);
    expect(s.signedIssued).toBe(1);
  });
});
