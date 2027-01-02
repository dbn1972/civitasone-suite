import { beforeEach, describe, expect, it, vi } from "vitest";

const browserFetch = vi.fn();
vi.mock("@/lib/api/browserClient", () => ({
  browserFetch: (...a: unknown[]) => browserFetch(...a),
  errorCodeFromResponse: async (res: Response) => {
    try {
      const b = (await res.clone().json()) as { code?: string };
      return b.code ?? null;
    } catch {
      return null;
    }
  },
}));

import { approveOrder, fetchCommandStatus, generateOrder } from "./client";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => browserFetch.mockReset());

describe("smarttransfer client", () => {
  it("POSTs a write to the gateway path without /api and returns the commandId", async () => {
    browserFetch.mockResolvedValue(json(202, { commandId: "c-1", statusUrl: "/x" }));
    const out = await generateOrder({ assignmentId: "a", effectiveDate: "2027-01-05" });
    expect(out.commandId).toBe("c-1");
    const [path, init] = browserFetch.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(path).toBe("v1/smarttransfer/orders");
    expect(init.method).toBe("POST");
    expect(init.headers["x-idempotency-key"]).toBeTruthy();
  });

  it("turns a 403 INSUFFICIENT_AUTHORITY into plain language, not the raw body", async () => {
    browserFetch.mockResolvedValue(json(403, { code: "INSUFFICIENT_AUTHORITY", message: "this movement requires state_government" }));
    await expect(approveOrder("o-1")).rejects.toThrow(/authority/i);
    await expect(approveOrder("o-1")).rejects.not.toThrow(/state_government/);
  });

  it("treats a 404 on the command status as still processing", async () => {
    browserFetch.mockResolvedValue(json(404, { code: "COMMAND_PENDING" }));
    expect(await fetchCommandStatus("c-1")).toBeNull();
  });

  it("returns the terminal command view", async () => {
    browserFetch.mockResolvedValue(json(200, { data: { status: "rejected", code: "SOD_VIOLATION" } }));
    expect(await fetchCommandStatus("c-1")).toEqual({ status: "rejected", code: "SOD_VIOLATION" });
  });
});
