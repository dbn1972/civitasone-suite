/**
 * DEF-02: two back-linked challans of the SAME amount must not be cross-confirmed
 * by a single same-amount credit that carries no / the other challan's reference.
 * Uses the REAL autoMatch + consumer gating rule (reference+amount only).
 */
import { describe, it, expect } from "vitest";
import { autoMatch } from "../src/modules/bank-recon/domain.js";

const books = [
  { id: "CH-A", amountMinor: 500000n, date: "2026-12-01", reference: "CHLN/2026-27/000001" },
  { id: "CH-B", amountMinor: 500000n, date: "2026-12-01", reference: "CHLN/2026-27/000002" },
];
const confirmable = (pairs: ReturnType<typeof autoMatch>) => pairs.filter((p) => p.basis === "reference+amount");

describe("DEF-02 cross-confirmation of same-amount back-linked challans", () => {
  it("a credit with NO reference yields only an amount+date pair -> nothing auto-confirmable", () => {
    const pairs = autoMatch([{ id: "L1", amountMinor: 500000n, direction: "credit", date: "2026-12-01", reference: null }], books);
    expect(confirmable(pairs)).toHaveLength(0);
  });
  it("a credit referencing challan B confirms ONLY B, never A", () => {
    const pairs = autoMatch([{ id: "L1", amountMinor: 500000n, direction: "credit", date: "2026-12-01", reference: "UPI CHLN/2026-27/000002" }], books);
    const ok = confirmable(pairs);
    expect(ok).toHaveLength(1);
    expect(ok[0]!.bookId).toBe("CH-B");
  });
  it("one credit cannot confirm both challans", () => {
    const pairs = autoMatch([{ id: "L1", amountMinor: 500000n, direction: "credit", date: "2026-12-01", reference: "CHLN/2026-27/000001" }], books);
    expect(confirmable(pairs).map((p) => p.bookId)).toEqual(["CH-A"]);
  });
});
