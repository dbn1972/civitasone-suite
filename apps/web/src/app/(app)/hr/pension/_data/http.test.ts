import { beforeEach, describe, expect, it, vi } from "vitest";

const browserFetchMock = vi.fn();
vi.mock("@/lib/api/browserClient", () => ({ browserFetch: (...a: unknown[]) => browserFetchMock(...a) }));

import { hrmsGet, hrmsPost, messageForFailure, toReceipt } from "./http";

const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("messageForFailure", () => {
  it.each([
    ["MAKER_CHECKER", /different officer/i],
    ["SELF_INTEREST", /your own record/i],
    ["ALREADY_DECIDED", /already been decided/i],
    ["EFFECTIVE_DATE_PASSED", /can no longer be approved/i],
  ])("maps %s to plain language", (code, re) => {
    expect(messageForFailure(403, code, "save")).toMatch(re);
  });
  it("falls back by status and never shows a status code", () => {
    const m = messageForFailure(500, "SOMETHING_ODD", "save");
    expect(m).not.toMatch(/500|SOMETHING_ODD/);
    expect(messageForFailure(undefined, undefined, "load")).toMatch(/could not reach the server/i);
  });
});

describe("route-specific overrides", () => {
  it("lets DPC reword NOT_ELIGIBLE without changing the pension wording", () => {
    const dpc = "This officer was not screened as eligible for promotion.";
    expect(messageForFailure(422, "NOT_ELIGIBLE", "save")).toMatch(/no pension is payable/i);
    expect(messageForFailure(422, "NOT_ELIGIBLE", "save", { NOT_ELIGIBLE: dpc })).toBe(dpc);
    expect(messageForFailure(422, "NOT_ELIGIBLE", "save", { NOT_ELIGIBLE: dpc })).not.toBe(messageForFailure(422, "NOT_ELIGIBLE", "save"));
  });
  it("hrmsPost applies the override to the thrown error", async () => {
    browserFetchMock.mockResolvedValueOnce(res(422, { code: "NOT_ELIGIBLE" }));
    const err = (await hrmsPost("v1/hrms/dpc/cases/x/panel", {}, { NOT_ELIGIBLE: "This officer was not screened as eligible for promotion." }).catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/not screened as eligible/i);
  });
});

describe("hrmsPost / hrmsGet", () => {
  beforeEach(() => browserFetchMock.mockReset());
  it("returns the parsed 202 receipt", async () => {
    browserFetchMock.mockResolvedValue(res(202, { id: "x1", status: "accepted", correlationId: "c1" }));
    expect(toReceipt(await hrmsPost("v1/hrms/pension-cases", { a: 1 }))).toEqual({ id: "x1", status: "accepted", correlationId: "c1" });
    expect(browserFetchMock).toHaveBeenCalledWith("v1/hrms/pension-cases", expect.objectContaining({ method: "POST" }));
  });
  it("throws a plain message from the typed error code, not the raw body", async () => {
    browserFetchMock.mockResolvedValue(res(403, { code: "MAKER_CHECKER", message: "raw server text 403" }));
    await expect(hrmsPost("p", {})).rejects.toThrow(/different officer/i);
  });
  it("reports a network failure plainly", async () => {
    browserFetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const err = (await hrmsGet("p").catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/could not reach the server/i);
  });
});
