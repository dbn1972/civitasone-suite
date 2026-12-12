import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// DEF-38 regression: the dev-login route entry must stay a thin, statically
// NODE_ENV-guarded shim so production builds drop the HS256 handler entirely.
const dir = __dirname;
const route = readFileSync(join(dir, "route.ts"), "utf8");
const handler = readFileSync(join(dir, "handler.ts"), "utf8");

describe("DEF-38: dev-login compiled out of production builds", () => {
  it("route.ts contains no HS256/JWT minting or persona code", () => {
    expect(route).not.toMatch(/HS256|createHmac|civitasone-dev|demo\.gov\.in/);
  });
  it("route.ts guards on a literal process.env.NODE_ENV === \"production\" before any import", () => {
    const guard = route.indexOf("process.env.NODE_ENV === \"production\"");
    const imp = route.indexOf("await import(\"./handler\")");
    expect(guard).toBeGreaterThan(-1);
    expect(imp).toBeGreaterThan(guard);
  });
  it("route.ts has no static import of ./handler (would defeat dead-code elimination)", () => {
    expect(route).not.toMatch(/^\s*import[^\n]*["\x27]\.\/handler["\x27]/m);
  });
  it("the HS256 minting code lives only in handler.ts", () => {
    expect(handler).toMatch(/alg: "HS256"/);
  });
  it("production NODE_ENV returns 404 and never loads the handler", async () => {
    const prev = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try {
      const { POST } = await import("./route");
      const res = await POST(new Request("https://x.gov.in/api/auth/dev-login", { method: "POST" }));
      expect(res.status).toBe(404);
    } finally {
      (process.env as Record<string, string>).NODE_ENV = prev ?? "test";
    }
  });
});
