import { resolveRecordRefs } from "@/lib/records/recordRefs";
import { personLabel } from "@/lib/records/labels";

/**
 * UX-R5 (names, not ids): resolve a set of finance actor ids to display labels on the SERVER,
 * returning a plain Record a client component (timeline, table, panel) can consume as a prop.
 *
 * Every non-empty id gets an entry: a resolved "Name, Designation" when the directory knows it,
 * else the honest "Name not available (ID ending ...)" -- never a raw or truncated uuid
 * ("User 1a2b3c4d") and never "Unknown officer". This is the register/list twin of how the record
 * DETAIL pages resolve people (resolveRecordRefs + personLabel), so a row and the record it links
 * to can never disagree, and resolution no longer depends on a server-to-server identity call that
 * may be unavailable. Fail-soft: resolveRecordRefs never throws.
 *
 * Server-only (resolveRecordRefs imports next/headers). Hand the returned map to client components.
 */
export async function resolveActorLabels(
  ids: ReadonlyArray<string | null | undefined>,
): Promise<Record<string, string>> {
  const refs = await resolveRecordRefs({ people: ids });
  const out: Record<string, string> = {};
  for (const id of ids) {
    if (typeof id === "string" && id.trim() && !(id in out)) out[id] = personLabel(refs.people, id);
  }
  return out;
}
