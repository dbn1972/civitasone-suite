/**
 * UAT onboarding: (1) the lifecycle local error handler must humanize Zod
 * messages (via zodFieldErrors) instead of leaking raw developer text, and
 * (2) GET onboarding-documents for an unknown employee must 404, not 200.
 * DB access is mocked: scopedRead resolves to no rows (employee not found).
 */
import { describe, it, expect, vi } from "vitest";
import Fastify from "fastify";
import { signToken } from "@civitasone/auth";

vi.mock("../../shared/db.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, scopedRead: async () => [] };
});

import { onboardingRoutes } from "./onboarding-routes.js";

const TENANT = "aaaaaaaa-1111-4000-8000-0000000000b1";
const EMP = "bbbbbbbb-0000-4000-8000-0000000000c1";
const SECRET = process.env.JWT_SECRET ?? globalThis.crypto.randomUUID();
const headers = { authorization: `Bearer ${signToken({ sub: "aaaaaaaa-0000-4000-8000-0000000000f1", tid: TENANT, roles: ["hr_admin"], sid: "s1" }, SECRET)}` };

async function build() {
  const app = Fastify();
  await app.register(onboardingRoutes);
  return app;
}

describe("onboarding error envelope", () => {
  it("humanizes fieldErrors messages (no raw Zod text)", async () => {
    const app = await build();
    const r = await app.inject({ method: "POST", url: `/v1/hrms/employees/${EMP}/onboarding-tasks`, headers, payload: { title: "", dueByDay: 999 } });
    await app.close();
    expect(r.statusCode).toBe(400);
    const body = r.json();
    expect(body.code).toBe("VALIDATION_FAILED");
    const byField = Object.fromEntries(body.fieldErrors.map((f: { field: string; message: string }) => [f.field, f.message]));
    expect(byField.title).toBe("This field cannot be empty.");
    expect(byField.dueByDay).toBe("Must be 365 or less.");
    expect(JSON.stringify(body)).not.toMatch(/String must contain|Number must be/);
  });

  it("GET onboarding-documents for an unknown employee is 404", async () => {
    const app = await build();
    const r = await app.inject({ method: "GET", url: `/v1/hrms/employees/${EMP}/onboarding-documents`, headers });
    await app.close();
    expect(r.statusCode).toBe(404);
    expect(r.json().code).toBe("NOT_FOUND");
  });
});
