import type { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * DEF-38: dev-login is COMPILED OUT of production builds, not merely env-gated.
 * `process.env.NODE_ENV` is statically inlined by Next at build time, so in a
 * production build the condition below is the literal `true`, the dynamic
 * import is dead code and the bundler never emits ./handler (token minting +
 * demo personas). Do NOT move the NODE_ENV check behind a helper/variable --
 * that defeats dead-code elimination (see route.compile-out.test.ts).
 */
export async function POST(req: Request): Promise<NextResponse> {
  if (process.env.NODE_ENV === "production") {
    return Response.json({ error: "Not available" }, { status: 404 }) as NextResponse;
  }
  const { handleDevLogin } = await import("./handler");
  return handleDevLogin(req);
}
