/**
 * DEF-01 regression: DPDP erasure-by-phone must match on the keyed blind index
 * (visit_requests.visitor_phone is random-IV ciphertext and can never be
 * equality-matched) and must NOT claim success (no "accepted" event, no
 * confirmation SMS) when zero rows were matched and stamped.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { MemoryQueue } from "@civitasone/queue";
import { NOTIFICATION_SEND } from "@civitasone/events";

process.env["VISITOR_PII_KEY"] = "test-visitor-pii-key-0123456789abcdef0123456789";

const markProcessedMock = vi.fn(async () => true);
const enqueueMock = vi.fn(async (..._a: unknown[]) => undefined);
const backfillMock = vi.fn(async () => 0);

let updateWhere: unknown;
let returningRows: Array<{ id: string; visitorPhone: string }> = [];

const fakeTx = {
  update: vi.fn(() => ({
    set: vi.fn(() => ({
      where: vi.fn((w: unknown) => {
        updateWhere = w;
        return { returning: async () => returningRows };
      }),
    })),
  })),
};

vi.mock("../src/shared/db.js", () => ({
  db: { transaction: async (fn: (tx: unknown) => unknown) => fn(fakeTx) },
}));
vi.mock("../src/shared/outbox.js", () => ({
  markProcessed: (...a: unknown[]) => markProcessedMock(...(a as [])),
  enqueue: (...a: unknown[]) => enqueueMock(...a),
}));
vi.mock("../src/modules/dpdp/phone-lookup-backfill.js", () => ({
  backfillVisitorPhoneLookup: (...a: unknown[]) => backfillMock(...(a as [])),
}));

import { registerDpdpConsumers } from "../src/modules/dpdp/consumer.js";
import { phoneBlindIndex } from "../src/shared/pii-crypto.js";
import { COMMANDS, EVENTS } from "../src/topics.js";

const TENANT = "11111111-1111-1111-1111-111111111111";
const ACTOR = "22222222-2222-2222-2222-222222222222";
const PHONE = "+91 98765 43210";

async function runErasure(payload: { visitorRef?: string | null; visitorPhone?: string | null }) {
  const queue = new MemoryQueue();
  registerDpdpConsumers(queue);
  await queue.publish(COMMANDS.dpdpErasureRequest, {
    messageId: "33333333-3333-3333-3333-333333333333",
    type: COMMANDS.dpdpErasureRequest,
    tenantId: TENANT,
    actorId: ACTOR,
    correlationId: "corr-1",
    schemaVersion: "1.0",
    payload: { erasureId: "e1", tenantId: TENANT, visitorRef: null, visitorPhone: null, ...payload },
  });
  await queue.drain();
}

const topics = () => enqueueMock.mock.calls.map((c) => (c[1] as { topic: string }).topic);

beforeEach(() => {
  vi.clearAllMocks();
  markProcessedMock.mockResolvedValue(true);
  returningRows = [];
  updateWhere = undefined;
});

describe("DPDP erasure-by-phone (DEF-01)", () => {
  it("matches on the phone blind index, never the plaintext phone", async () => {
    returningRows = [{ id: "v1", visitorPhone: PHONE }];
    await runErasure({ visitorPhone: PHONE });

    expect(backfillMock).toHaveBeenCalledTimes(1);
    const q = new PgDialect().sqlToQuery(updateWhere as never);
    expect(q.params).toContain(phoneBlindIndex(PHONE));
    expect(q.params).not.toContain(PHONE);
    expect(q.sql).toContain("visitor_phone_lookup");
    expect(q.sql).not.toMatch(/"visitor_phone"\s*=/);
  });

  it("phoneBlindIndex is deterministic and formatting-insensitive", () => {
    expect(phoneBlindIndex("+91 98765-43210")).toBe(phoneBlindIndex("+919876543210"));
    expect(phoneBlindIndex("+919876543210")).toMatch(/^[0-9a-f]{64}$/);
    expect(phoneBlindIndex("+919876543210")).not.toBe(phoneBlindIndex("+919876543211"));
  });

  it("emits the accepted event and confirmation SMS only after rows are stamped", async () => {
    returningRows = [{ id: "v1", visitorPhone: PHONE }];
    await runErasure({ visitorPhone: PHONE });

    expect(topics()).toContain(EVENTS.dpdpErasureAccepted);
    expect(topics()).toContain(NOTIFICATION_SEND);
  });

  it("sends NO success event and NO SMS when zero rows match", async () => {
    returningRows = [];
    await runErasure({ visitorPhone: PHONE });

    expect(topics()).not.toContain(EVENTS.dpdpErasureAccepted);
    expect(topics()).not.toContain(NOTIFICATION_SEND);
    const audit = enqueueMock.mock.calls.map((c) => c[1] as { payload: { outcome?: string } });
    expect(audit.some((e) => e.payload.outcome === "failure")).toBe(true);
  });
});
