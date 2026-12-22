import { describe, it, expect, vi } from "vitest";

const resolveRecordRefsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/records/recordRefs", () => ({ resolveRecordRefs: (...a: unknown[]) => resolveRecordRefsMock(...a) }));

import { resolveActorLabels } from "./actorLabels";

describe("resolveActorLabels (UX-R5: names, not ids)", () => {
  it("resolves a known id to Name, Designation and gives every unknown id an honest non-uuid label", async () => {
    const known = "11111111-1111-4111-8111-111111111111";
    const unknown = "22222222-2222-4222-8222-222222222222";
    resolveRecordRefsMock.mockResolvedValue({
      people: new Map([[known, { name: "Asha Rao", designation: "Accounts Officer" }]]),
      vendors: new Map(),
    });
    const out = await resolveActorLabels([known, unknown, null, undefined, "  "]);
    expect(out[known]).toBe("Asha Rao, Accounts Officer");
    expect(out[unknown]).toContain("Name not available");
    expect(out[unknown]).not.toContain(unknown);      // never the raw uuid
    expect(out[unknown]).not.toMatch(/^User /);        // never the old truncated-id fallback
    expect(Object.keys(out)).toEqual([known, unknown]); // null / undefined / blank skipped
  });

  it("never throws and returns honest labels when the resolver yields no people", async () => {
    resolveRecordRefsMock.mockResolvedValue({ people: new Map(), vendors: new Map() });
    const id = "33333333-3333-4333-8333-333333333333";
    const out = await resolveActorLabels([id]);
    expect(out[id]).toContain("Name not available");
  });
});
