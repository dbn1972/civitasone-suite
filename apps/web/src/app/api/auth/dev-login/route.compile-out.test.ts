import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// DEF-38 regression (source-structure guard): the dev-login route entry must stay
// a thin shim whose dynamic import of ./handler lives INSIDE the
// `NODE_ENV !== "production"` branch, so production builds exclude the handler.
// FOLLOW-UP (CI): after a production `next build`, grepping apps/web/.next/server
// for "civitasone-dev" and the HS256 header literal must find nothing.
const dir = __dirname;
const route = readFileSync(join(dir, "route.ts"), "utf8");
const handler = readFileSync(join(dir, "handler.ts"), "utf8");

describe("DEF-38: dev-login excluded from production bundles (source-structure guard)", () => {
  it("route.ts contains no HS256/JWT minting or persona code", () => {
    expect(route).not.toMatch(/createHmac|civitasone-dev|demo\.gov\.in|alg: "HS256"/);
  });
  it("the dynamic import of ./handler sits INSIDE the NODE_ENV !== production branch, and only there", () => {
    const m = route.match(/if \(process\.env\.NODE_ENV !== "production"\) \{([\s\S]*?)\n {2}\}/);
    expect(m).not.toBeNull();
    expect(m![1]).toContain('await import("./handler")');
    expect(route.split('import("./handler")').length - 1).toBe(1);
  });
  it("route.ts has no static import of ./handler (would defeat tree-shaking)", () => {
    expect(route).not.toMatch(/^\s*import[^\n]*["']\.\/handler["']/m);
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
