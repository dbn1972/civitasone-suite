/**
 * PRJ-04: the fund-release LIST must not label a `pending` release "sanctioned".
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const H = vi.hoisted(() => ({ listFundReleasesByTenant: vi.fn(), findSchemesByIds: vi.fn() }));

vi.mock("../src/shared/infra.js", () => ({
  cache: {
    makeKey: (...p: string[]) => p.join(":"),
    getOrLoad: async (_k: string, loader: () => Promise<unknown>) => loader(),
  },
}));
vi.mock("../src/modules/scheme/repo.js", () => ({
  listFundReleasesByTenant: (...a: unknown[]) => H.listFundReleasesByTenant(...a),
  findSchemesByIds: (...a: unknown[]) => H.findSchemesByIds(...a),
}));

import { listFundReleaseSummaries, mapFundReleaseStatus } from "../src/modules/scheme/queries.js";
import { FundReleaseSummaryListSchema } from "@civitasone/schemas/web";

const row = (id: string, status: string, sanctionedBy: string | null) => ({
  id, releaseNo: `R-${id}`, schemeId: "s1", amountMinor: 100000n, status,
  disbursedAt: null, createdAt: new Date("2026-09-01T00:00:00Z"), sanctionedBy,
});

describe("PRJ-04 fund-release status mapping", () => {
  beforeEach(() => { vi.clearAllMocks(); H.findSchemesByIds.mockResolvedValue([{ id: "s1", name: "S1" }]); });

  it("maps every DB status to a distinct, truthful label", () => {
    expect(mapFundReleaseStatus("pending")).toBe("pending");
    expect(mapFundReleaseStatus("approved")).toBe("sanctioned");
    expect(mapFundReleaseStatus("returned")).toBe("returned");
    expect(mapFundReleaseStatus("disbursed")).toBe("released");
    expect(mapFundReleaseStatus("utilised")).toBe("utilized");
  });

  it("a pending release is 'pending' with no releasedBy, and the list still validates", async () => {
    H.listFundReleasesByTenant.mockResolvedValue([row("1", "pending", null), row("2", "approved", "u9"), row("3", "returned", null)]);
    const out = await listFundReleaseSummaries("t", 50);
    expect(out[0]).toMatchObject({ status: "pending", releasedBy: undefined });
    expect(out[1]).toMatchObject({ status: "sanctioned", releasedBy: "u9" });
    expect(out[2]).toMatchObject({ status: "returned" });
    expect(() => FundReleaseSummaryListSchema.parse(JSON.parse(JSON.stringify(out)))).not.toThrow();
  });
});
