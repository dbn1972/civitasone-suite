/** DEF-56: a UC whose expenditure exceeds the release is refused synchronously (422). */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { publish } = vi.hoisted(() => ({ publish: vi.fn(async () => undefined) }));
vi.mock("../src/shared/infra.js", () => ({
  queue: { publish: (...a: unknown[]) => (publish as any)(...a) },
  cache: { invalidate: vi.fn(async () => undefined), makeKey: (...p: string[]) => p.join(":") },
}));

import { submitUc } from "../src/modules/utilisation/commands.js";

const ctx = { tenantId: "t", actorId: "a", correlationId: "c", roles: [] } as never;
const body = (released: number, expenditure: number) => ({
  ucNo: "UC-1", periodFrom: "2026-04-01", periodTo: "2026-09-30",
  releasedMinor: released, expenditureMinor: expenditure,
  items: [{ componentId: "00000000-0000-4000-8000-000000000001", releasedMinor: released, expenditureMinor: expenditure }],
});

beforeEach(() => vi.clearAllMocks());

describe("submitUc synchronous rejection", () => {
  it("throws 422 UC_EXPENDITURE_EXCEEDS_RELEASED and publishes nothing", async () => {
    await expect(submitUc(ctx, "s", body(1000, 2000)))
      .rejects.toMatchObject({ status: 422, code: "UC_EXPENDITURE_EXCEEDS_RELEASED" });
    expect(publish).not.toHaveBeenCalled();
  });
  it("accepts a within-release UC", async () => {
    await expect(submitUc(ctx, "s", body(2000, 1000))).resolves.toMatchObject({ status: "accepted" });
    expect(publish).toHaveBeenCalledTimes(1);
  });
});
