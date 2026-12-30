/** D2 — createGrn must refuse a GRN against a PO that has not cleared approval. */
import { describe, it, expect, vi, beforeEach } from "vitest";

const findPoById = vi.fn();
const findPoItemsByPoId = vi.fn();
vi.mock("../src/modules/po/repo.js", () => ({ findPoById: (...a: unknown[]) => findPoById(...a), findPoItemsByPoId: (...a: unknown[]) => findPoItemsByPoId(...a) }));

import { createGrn } from "../src/modules/grn/commands.js";
import { isPoReceivable } from "../src/modules/grn/domain.js";

const TENANT = "d2000000-1111-4000-8000-000000000001";
const PO_ID = "d2000000-5555-4000-8000-000000000001";
const ctx = { tenantId: TENANT, actorId: "a", correlationId: "c" } as never;
const input = { poRef: `procurement_po:${PO_ID}`, vendorId: "v", items: [] } as never;

beforeEach(() => { findPoById.mockReset(); findPoItemsByPoId.mockReset(); findPoItemsByPoId.mockRejectedValue(new Error("STOP_AFTER_STATUS_CHECK")); });

describe("D2 GRN requires a receivable PO", () => {
  it("pure: only approved/dispatched/gem_placed are receivable", () => {
    for (const s of ["approved", "dispatched", "gem_placed"]) expect(isPoReceivable(s)).toBe(true);
    for (const s of ["draft", "pending", "rejected", "cancelled", "closed"]) expect(isPoReceivable(s)).toBe(false);
  });
  it.each(["pending", "draft", "rejected"])("409 PO_NOT_APPROVED for a %s PO", async (status) => {
    findPoById.mockResolvedValue({ id: PO_ID, tenantId: TENANT, vendorId: "v", status });
    await expect(createGrn(ctx, input)).rejects.toMatchObject({ status: 409, code: "PO_NOT_APPROVED" });
    expect(findPoItemsByPoId).not.toHaveBeenCalled();
  });
  it.each(["approved", "dispatched"])("a %s PO passes the status gate", async (status) => {
    findPoById.mockResolvedValue({ id: PO_ID, tenantId: TENANT, vendorId: "v", status });
    await expect(createGrn(ctx, input)).rejects.toThrow("STOP_AFTER_STATUS_CHECK");
    expect(findPoItemsByPoId).toHaveBeenCalled();
  });
});
