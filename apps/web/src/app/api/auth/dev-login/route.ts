import type { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * DEF-38: dev-only entry. The handler (token minting + demo personas) is
 * imported ONLY inside the `NODE_ENV !== "production"` branch. Next inlines
 * NODE_ENV at build time, so in a production build that branch is statically
 * false and webpack drops the import: ./handler is excluded from production
 * bundles. Keep the import INSIDE the positive branch -- an early return before
 * the import does NOT prevent the chunk from being emitted. Do not hide the
 * NODE_ENV check behind a helper/variable. At runtime, production answers 404.
 */
export async function POST(req: Request): Promise<NextResponse> {
  if (process.env.NODE_ENV !== "production") {
    const { handleDevLogin } = await import("./handler");
    return handleDevLogin(req);
  }
  return Response.json({ error: "Not available" }, { status: 404 }) as NextResponse;
}
