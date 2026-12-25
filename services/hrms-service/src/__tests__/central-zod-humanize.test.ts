/**
 * Central Zod humanization: a module-local raw error handler must still yield
 * plain-language fieldErrors because app.ts enables delegateValidationErrors.
 * Minimal Fastify app (no DB) wired exactly as app.ts wires the shared handler.
 */
process.env.DATABASE_URL ??= "postgres://dummy:dummy@127.0.0.1:1/dummy";
import { describe, it, expect } from "vitest";
import Fastify from "fastify";
import { z } from "zod";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { HttpError } from "../shared/context.js";

describe("hrms central Zod humanization", () => {
  it("returns humanized fieldErrors through a module-local raw handler", async () => {
    const app = Fastify();
    registerSchemaErrorHandler(app as never, HttpError, { delegateFrameworkClientErrors: true, delegateValidationErrors: true });
    await app.register(async (m) => {
      m.setErrorHandler((err: any, _req, reply) => {
        if (err?.issues) return reply.code(400).send({ error: { fieldErrors: err.issues.map((i: any) => ({ field: i.path.join("."), message: i.message })) } });
        return reply.code(500).send({});
      });
      m.post("/entry", async (req) =>
        z.object({ entryType: z.enum(["join", "transfer", "promotion"]), remarks: z.string().min(1) }).parse(req.body));
    });
    const res = await app.inject({ method: "POST", url: "/entry", payload: { entryType: "nope", remarks: "" } });
    expect(res.statusCode).toBe(400);
    const text = res.body;
    expect(text).toMatch(/Must be one of/);
    expect(text).toMatch(/This field cannot be empty\./);
    expect(text).not.toMatch(/Invalid enum value|String must contain/);
  });
});
