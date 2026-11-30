import { describe, it, expect } from "vitest";
import { commandMessageId, idempotentId } from "@civitasone/auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("commandMessageId (queue/idempotency P0-1)", () => {
  it("explicit idempotency key => stable id, equal to idempotentId, across correlation ids", () => {
    const a = commandMessageId({ idempotencyKey: "k1", tenantId: "t1", correlationId: "c1" }, "app-1", "submit");
    const b = commandMessageId({ idempotencyKey: "k1", tenantId: "t1", correlationId: "c2" }, "app-1", "submit");
    expect(a).toBe(b);
    expect(a).toBe(idempotentId({ idempotencyKey: "k1", tenantId: "t1" }));
    expect(a).toMatch(UUID);
  });

  it("different idempotency keys => different ids", () => {
    const a = commandMessageId({ idempotencyKey: "k1", tenantId: "t1" }, "app-1", "submit");
    const b = commandMessageId({ idempotencyKey: "k2", tenantId: "t1" }, "app-1", "submit");
    expect(a).not.toBe(b);
  });

  it("no key: a retry (same tenant+entity+action+correlationId) collapses to one id", () => {
    const first = commandMessageId({ tenantId: "t1", correlationId: "req-99" }, "app-1", "submit");
    const retry = commandMessageId({ tenantId: "t1", correlationId: "req-99" }, "app-1", "submit");
    expect(first).toBe(retry);
    expect(first).toMatch(UUID);
  });

  it("no key: genuinely distinct operations (different correlationId) stay distinct", () => {
    const a = commandMessageId({ tenantId: "t1", correlationId: "req-1" }, "app-1", "submit");
    const b = commandMessageId({ tenantId: "t1", correlationId: "req-2" }, "app-1", "submit");
    expect(a).not.toBe(b);
  });

  it("no key: different entity or action stay distinct under the same correlationId", () => {
    const base = { tenantId: "t1", correlationId: "req-1" };
    const e1 = commandMessageId(base, "app-1", "submit");
    const e2 = commandMessageId(base, "app-2", "submit");
    const act = commandMessageId(base, "app-1", "cancel");
    expect(new Set([e1, e2, act]).size).toBe(3);
  });

  it("no key: tenant isolation (same key omitted, different tenant) => different ids", () => {
    const a = commandMessageId({ tenantId: "t1", correlationId: "req-1" }, "app-1", "submit");
    const b = commandMessageId({ tenantId: "t2", correlationId: "req-1" }, "app-1", "submit");
    expect(a).not.toBe(b);
  });
});
