import { describe, it, expect, vi } from "vitest";
const { rows, publish } = vi.hoisted(() => ({ rows: [] as unknown[][], publish: vi.fn() }));
vi.mock("../src/shared/db.js", async (orig) => ({ ...(await orig<object>()), scopedRead: vi.fn(async () => rows.shift() ?? []) }));
vi.mock("../src/shared/infra.js", async (orig) => ({ ...(await orig<object>()), queue: { publish } }));
import { createPayGroup } from "../src/modules/payroll/commands.js";

const ctx = { tenantId: "00000000-0000-4000-8000-000000000001", actorId: "00000000-0000-4000-8000-0000000000a1", correlationId: "c1", roles: [] } as never;
const body = { name: "Teaching Staff", frequency: "monthly", payDayOfMonth: 28, timezone: "Asia/Kolkata" } as never;

describe("UAT: duplicate pay-group name", () => {
  it("409 DUPLICATE_PAY_GROUP_NAME and nothing is published", async () => {
    rows.push([{ "?column?": 1 }]);
    await expect(createPayGroup(ctx, body)).rejects.toMatchObject({ status: 409, code: "DUPLICATE_PAY_GROUP_NAME" });
    expect(publish).not.toHaveBeenCalled();
  });
  it("a new name is accepted", async () => {
    rows.push([]);
    expect((await createPayGroup(ctx, body)).status).toBe("accepted");
    expect(publish).toHaveBeenCalledOnce();
  });
});
