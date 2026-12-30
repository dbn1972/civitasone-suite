import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";

const { submitUc, sum } = vi.hoisted(() => ({ submitUc: vi.fn(async () => ({ id: "uc-1", status: "accepted", correlationId: "c" })), sum: vi.fn() }));
vi.mock("./commands.js", () => ({ submitUc, submitComplianceReport: vi.fn() }));
vi.mock("./queries.js", () => ({}));
vi.mock("./repo.js", () => ({}));
vi.mock("../../shared/db.js", () => ({ db: {} }));
vi.mock("../disbursement/repo.js", () => ({ sumDisbursedForApplication: sum }));
vi.mock("../../shared/context.js", async () => {
  class HttpError extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }
  return { HttpError, requireRole: () => undefined, resolveContext: () => ({ tenantId: "t", actorId: "a", roles: ["grant_admin"], correlationId: "c" }) };
});

import { utilisationRoutes } from "./routes.js";

const APP = "8f5c1a52-2a4e-4a9e-9d3c-111111111111";
const body = (utilisedMinor: number) => ({ period: "2026-Q1", installmentNo: 1, releasedMinor: 500, utilisedMinor });

describe("POST /v1/grants/applications/:id/uc over-utilisation pre-check", () => {
  beforeEach(() => { submitUc.mockClear(); sum.mockReset(); });
  it("422 UTILISATION_EXCEEDS_DISBURSED and nothing enqueued when utilised > disbursed", async () => {
    sum.mockResolvedValue(1000n);
    const app = Fastify(); await app.register(utilisationRoutes);
    const res = await app.inject({ method: "POST", url: `/v1/grants/applications/${APP}/uc`, payload: body(1001) });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("UTILISATION_EXCEEDS_DISBURSED");
    expect(submitUc).not.toHaveBeenCalled();
  });
  it("a valid UC (utilised <= disbursed) is still accepted (202)", async () => {
    sum.mockResolvedValue(1000n);
    const app = Fastify(); await app.register(utilisationRoutes);
    const res = await app.inject({ method: "POST", url: `/v1/grants/applications/${APP}/uc`, payload: body(1000) });
    expect(res.statusCode).toBe(202);
    expect(submitUc).toHaveBeenCalledOnce();
  });
});
