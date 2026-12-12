/** DEF-61: sms/email MFA have no sender -> must be rejected (fail closed), totp still accepted. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import { isMfaChannelDeliverable } from "../src/modules/mfa/channels.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "aaaaaaaa-1111-4000-8000-000000000099";
const ACTOR = "a0000000-0000-4000-8000-0000000000aa";
const auth = () => ({ authorization: `Bearer ${signToken({ sub: ACTOR, tid: TENANT, roles: ["super_admin"], sid: "s" } as never, SECRET)}` });

describe("DEF-61 channel registry", () => {
  it("only totp is deliverable", () => {
    expect(isMfaChannelDeliverable("totp")).toBe(true);
    expect(isMfaChannelDeliverable("sms")).toBe(false);
    expect(isMfaChannelDeliverable("email")).toBe(false);
    expect(isMfaChannelDeliverable("toString")).toBe(false);
    expect(isMfaChannelDeliverable("")).toBe(false);
  });
});

describe("DEF-61 POST /identity/users/:id/mfa", () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await (await import("../src/app.js")).buildApp(); });
  afterAll(async () => { await app.close(); });

  for (const method of ["sms", "email"]) {
    it(`rejects ${method} with 422 MFA_CHANNEL_UNAVAILABLE and no 202`, async () => {
      const res = await app.inject({ method: "POST", url: `/identity/users/${ACTOR}/mfa`, headers: auth(), payload: { method } });
      expect(res.statusCode).toBe(422);
      expect(res.body).toContain("MFA_CHANNEL_UNAVAILABLE");
    });
  }
});
