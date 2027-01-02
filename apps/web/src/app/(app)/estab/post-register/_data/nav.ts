/** post-register - register tab model + URL helpers (shared by the server page and the client tabs). */

export const BASE_HREF = "/estab/post-register";

export const TAB_DEFS = [
  { slug: "posts", label: "Posts" },
  { slug: "proposals", label: "Proposals" },
  { slug: "reports", label: "Reports" },
  { slug: "rosters", label: "Rosters" },
  { slug: "cadres", label: "Cadres" },
] as const;

export type TabSlug = (typeof TAB_DEFS)[number]["slug"];

export function isTabSlug(v: string | undefined): v is TabSlug {
  return TAB_DEFS.some((t) => t.slug === v);
}

export function tabLabel(slug: TabSlug): string {
  return TAB_DEFS.find((t) => t.slug === slug)!.label;
}

/** `/estab/post-register?tab=...&k=v` with empty values dropped. */
export function registerHref(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const s = qs.toString();
  return s ? `${BASE_HREF}?${s}` : BASE_HREF;
}
