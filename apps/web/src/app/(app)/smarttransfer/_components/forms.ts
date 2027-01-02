import type { ZodError } from "zod";

/** Flatten a zod error into { "profile.cadre": "message" } (first message per path). */
export function zodFieldErrors(err: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".") || "_form";
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

export const UUID_HINT = "Paste the id (a UUID like 3f2b8c1e-…).";
