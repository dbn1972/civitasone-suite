import { describe, it, expect } from "vitest";
import { formatDepositReference, mapDepositDetail } from "./depositDetail";

const base = { id: "d1", pdNo: "PD-1", type: "emd", administrator: "Collector", balanceMinor: "5000", status: "active" };

describe("mapDepositDetail (GAP-FINANCE-TREASURY-DEPOSITS-03)", () => {
  it("maps the deposit and its ledger events", () => {
    const d = mapDepositDetail({ data: { ...base, refundedMinor: "100", events: [
      { id: "e1", eventType: "refund", amountMinor: "100", reference: "R-1", journalId: "j1", createdAt: "2026-09-01T00:00:00Z" },
    ] } });
    expect(d).toMatchObject({ id: "d1", pdNo: "PD-1", balanceMinor: "5000", refundedMinor: "100", forfeitedMinor: "0" });
    expect(d?.events).toEqual([{ id: "e1", eventType: "refund", amountMinor: "100", reference: "R-1", journalId: "j1", createdAt: "2026-09-01T00:00:00Z" }]);
  });
  it("treats a missing events array as an empty ledger, not a failure", () => {
    expect(mapDepositDetail({ data: base })?.events).toEqual([]);
  });
  it("returns null for a payload that is not a deposit (so the page shows an error, not a blank deposit)", () => {
    expect(mapDepositDetail(null)).toBeNull();
    expect(mapDepositDetail({ data: { id: "d1" } })).toBeNull();
    expect(mapDepositDetail({ id: "d1", pdNo: "PD-1" })).toBeNull();
  });
});

describe("formatDepositReference (GAP-FINANCE-TREASURY-DEPOSITS: friendly ledger reference)", () => {
  it("hides an internal synthetic correlation so a clerk never sees a raw uuid", () => {
    expect(formatDepositReference("deposit_refund:7f3a9b2c-1d4e-4a5b-8c6d-9e0f1a2b3c4d")).toBe("\u2014");
    expect(formatDepositReference("deposit_forfeit:00000000-0000-4000-8000-000000000001")).toBe("\u2014");
  });
  it("passes a real operator-entered reference through unchanged", () => {
    expect(formatDepositReference("CHQ-10023")).toBe("CHQ-10023");
  });
  it("renders an em dash for a missing or blank reference", () => {
    expect(formatDepositReference(null)).toBe("\u2014");
    expect(formatDepositReference("   ")).toBe("\u2014");
  });
});