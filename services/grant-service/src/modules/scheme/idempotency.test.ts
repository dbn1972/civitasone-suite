import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";

const published: Array<{ type: string; messageId: string; payload: { id: string } }> = [];
vi.mock("../../shared/infra.js", () => ({
  queue: { publish: vi.fn(async (type: string, env: { messageId: string; payload: { id: string } }) => { published.push({ type, messageId: env.messageId, payload: env.payload }); }) },
  cache: { invalidate: vi.fn(async () => undefined), makeKey: (...p: string[]) => p.join(":") },
}));
vi.mock("../application/repo.js", () => ({ findApplicationById: vi.fn() }));
vi.mock("./repo.js", () => ({ findSchemeById: vi.fn(async () => ({ id: "s", status: "active", openAt: null, closeAt: null })) }));

import { createScheme } from "./commands.js";
import { createBeneficiary } from "../beneficiary/commands.js";
import { submitApplication } from "../application/commands.js";

const base = { tenantId: randomUUID(), actorId: randomUUID(), actorType: "user", roles: [], correlationId: randomUUID() };
const keyed = (k: string) => ({ ...base, idempotencyKey: k }) as unknown as RequestContext;
const unkeyed = base as unknown as RequestContext;

/** D1: create commands honour X-Idempotency-Key (same key => same id AND messageId, so the consumer's markProcessed dedupes). */
describe("grants create commands honour X-Idempotency-Key", () => {
  beforeEach(() => { published.length = 0; });
  const cases: Array<[string, (c: RequestContext) => Promise<{ id: string }>]> = [
    ["scheme", (c) => createScheme(c, { code: "S1", name: "n" } as never)],
    ["beneficiary", (c) => createBeneficiary(c, { name: "n", type: "society" } as never)],
    ["application", (c) => submitApplication(c, randomUUID(), { purpose: "p" } as never)],
  ];
  for (const [name, call] of cases) {
    it(`${name}: same key -> same id and messageId (one row)`, async () => {
      const a = await call(keyed("k-1")); const b = await call(keyed("k-1"));
      expect(a.id).toBe(b.id);
      expect(published[0]!.messageId).toBe(published[1]!.messageId);
      expect(published[0]!.messageId).toBe(a.id);
    });
    it(`${name}: different key or no key -> distinct ids`, async () => {
      const a = await call(keyed("k-1")); const b = await call(keyed("k-2"));
      const c = await call(unkeyed); const d = await call(unkeyed);
      expect(new Set([a.id, b.id, c.id, d.id]).size).toBe(4);
    });
  }
});
