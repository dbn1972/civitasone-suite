import { describe, it, expect, vi, beforeEach } from "vitest";

const browserFetch = vi.fn();
vi.mock("@/lib/api/browserClient", () => ({
  browserFetch: (...a: unknown[]) => browserFetch(...a),
  errorMessageFromResponse: async () => "We couldn't save this. Try again.",
}));

import { approveProposal, carryForwardPoint, createCadre, rejectProposal, setPostCost } from "./client";

const res = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

beforeEach(() => vi.clearAllMocks());

describe("post-register client", () => {
  it("POSTs to the gateway path without /api and JSON-encodes the body", async () => {
    browserFetch.mockResolvedValue(res(202, { accepted: true }));
    await createCadre({ code: "REV-A", name: "Revenue", serviceGroup: "Group A" });
    expect(browserFetch).toHaveBeenCalledWith("v1/estab/post-register/cadres", { method: "POST", body: JSON.stringify({ code: "REV-A", name: "Revenue", serviceGroup: "Group A" }) });
  });

  it("maps MAKER_CHECKER_VIOLATION to plain language", async () => {
    browserFetch.mockResolvedValue(res(403, { code: "MAKER_CHECKER_VIOLATION", message: "the proposer cannot decide their own proposal" }));
    await expect(approveProposal("p1")).rejects.toThrow(/you proposed this change/i);
  });

  it("maps INVALID_STATE (409) to plain language", async () => {
    browserFetch.mockResolvedValue(res(409, { code: "INVALID_STATE", message: "proposal is approved, not pending" }));
    await expect(rejectProposal("p1", "no budget")).rejects.toThrow(/already been decided/i);
  });

  it("falls back to the catalogued status wording and never leaks the body", async () => {
    browserFetch.mockResolvedValue(res(500, { message: "SELECT * FROM posts failed" }));
    const err = await setPostCost("p1", { annualPayPaise: 1, annualAllowancesPaise: 0 }).catch((e: Error) => e);
    expect((err as Error).message).toBe("We couldn't save this. Try again.");
    expect((err as Error).message).not.toMatch(/SELECT|500/);
  });

  it("sends the carry-forward year", async () => {
    browserFetch.mockResolvedValue(res(202));
    await carryForwardPoint("r1", 7, 2024);
    expect(browserFetch).toHaveBeenCalledWith("v1/estab/post-register/rosters/r1/points/7/carry-forward", { method: "POST", body: JSON.stringify({ fromYear: 2024 }) });
  });
});
