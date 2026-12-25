import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { registerSchemaErrorHandler } from "../src/plugin.js";

/** Minimal Fastify stand-in: root setErrorHandler + onRegister hook applied to a child instance. */
function build(opts: Parameters<typeof registerSchemaErrorHandler>[2]) {
  let rootHandler: any;
  let hook: ((i: any) => void) | undefined;
  const app = {
    setErrorHandler: (h: any) => { rootHandler = h; },
    addHook: (_n: string, fn: any) => { hook = fn; },
  };
  registerSchemaErrorHandler(app as never, undefined, opts);
  const child: any = { setErrorHandler(h: any) { child.handler = h; } };
  hook?.(child);
  // module-local handler leaking raw Zod strings
  child.setErrorHandler((err: any, _req: unknown, reply: any) =>
    reply.code(400).send({ code: "LOCAL", fieldErrors: err.issues.map((i: any) => ({ field: i.path.join("."), message: i.message })) }));
  return child.handler ?? rootHandler;
}

function run(handler: any) {
  const parsed = z.object({ kind: z.enum(["join", "transfer"]), name: z.string().min(1) }).safeParse({ kind: "bogus", name: "" });
  const send = vi.fn();
  const reply = { code: vi.fn(() => ({ send })) };
  handler((parsed as any).error, { id: "r1", headers: {}, log: { error: vi.fn() } }, reply);
  return send.mock.calls[0][0];
}

describe("delegateValidationErrors", () => {
  it("delegates ZodError from a local handler to the shared humanized handler", () => {
    const body = run(build({ delegateValidationErrors: true }));
    expect(body.code).toBe("VALIDATION_FAILED");
    const text = JSON.stringify(body.fieldErrors);
    expect(text).not.toMatch(/Invalid enum value|at least 1 character/);
    expect(text).toMatch(/Must be one of/);
    expect(text).toMatch(/cannot be empty/);
  });

  it("does NOT delegate ZodError when only delegateFrameworkClientErrors is set (back-compat)", () => {
    const body = run(build({ delegateFrameworkClientErrors: true }));
    expect(body.code).toBe("LOCAL");
    expect(JSON.stringify(body.fieldErrors)).toMatch(/Invalid enum value/);
  });
});
