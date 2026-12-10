/**
 * visitor-service: DPDP erasure of subject PII held in the transactional outbox (VIS-06).
 *
 * `_outbox.messages.payload` keeps a copy of every event ever enqueued until the scheduled outbox
 * purge removes published rows. Many visitor events (notification.send, pass issued, check-in,
 * group/recurring-pass, ...) embed the visitor's name / phone / email, so the PII stores scrubbed
 * by purge-worker.ts left readable copies behind.
 *
 * This module redacts those copies IN PLACE:
 *   - ONLY `payload` is rewritten. topic, event_type, tenant_id, actor_id, correlation_id,
 *     schema_version, created_at, published_at and the row id are never touched, so the relay
 *     envelope, routing and idempotency (messageId = row id) are unaffected. relayOnce() only ever
 *     writes `published_at`, never `payload`, so a concurrent relay and this UPDATE cannot clobber
 *     each other (they serialise on the row lock).
 *   - A row is matched when its payload references the subject by visit-request id, or contains the
 *     subject's (pre-purge, decrypted) name / phone / email / group-member names / driver names.
 *     String occurrences of those values are replaced by the sentinel; inside an object that
 *     references the subject by id, well-known PII keys are replaced too.
 *   - Redaction is idempotent (a redacted payload has nothing left to match).
 *   - The `visitor.dpdp.subject_purged` events are excluded here: they are the hand-off that lets
 *     notification-service scrub its own stores, so they must reach the bus intact. They are
 *     scrubbed by {@link redactPublishedPurgeEvents} once they have been relayed.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { outboxMessages, type DrizzleTx } from "../../shared/outbox.js";
import { EVENTS } from "../../topics.js";
import { canonicalPhone } from "../visit-request/phone-lookup.js";

export const OUTBOX_REDACTED = "[PURGED]";

/** Keys whose string value is subject PII when found in an object that references the subject. */
const PII_KEYS = new Set([
  "visitorname", "visitorphone", "visitoremail",
  "leadvisitorname", "leadvisitorphone", "leadvisitoremail",
  "contactnumber", "membername", "drivername", "fullname",
  "identitydocref", "iddocumentnumber", "photoref",
  "email", "phone", "mobile",
]);

/** Values shorter than this are not used for substring matching (over-redaction risk). */
const MIN_VALUE_LEN = 4;
const REGEX_CHUNK = 200;

export interface SubjectIdentifiers {
  /** visit_request ids of the erased subjects. */
  ids: string[];
  /** Cleartext PII values (name/phone/email/member names/driver names) read BEFORE the purge nulled them. */
  values: string[];
}

/** Expand a phone into the textual forms it may have been serialised as. */
export function phoneForms(phone: string): string[] {
  const out = new Set<string>([phone]);
  const canon = canonicalPhone(phone);
  if (canon.length >= 7) out.add(canon);
  return [...out];
}

function normaliseValues(values: string[]): string[] {
  const set = new Set<string>();
  for (const v of values) {
    const t = (v ?? "").trim();
    if (t.length >= MIN_VALUE_LEN && t !== OUTBOX_REDACTED) set.add(t);
  }
  return [...set];
}

/**
 * Escape ONLY the ASCII regex metacharacters for a Postgres ARE. Everything else (including non-ASCII
 * letters such as Devanagari/accented names) stays literal: backslash-escaping a non-ASCII letter is an
 * escape sequence in some Postgres builds and could abort the purge transaction (VIS-06 review).
 */
function escapeRegex(s: string): string {
  return s.replace(/[.\\*+?^${}()|[\]]/g, "\\$&");
}
function escapeJsRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Pure: redact a payload for one set of subjects. `changed` is false when nothing matched. */
export function redactPayload(
  payload: Record<string, unknown>,
  subject: SubjectIdentifiers,
): { payload: Record<string, unknown>; changed: boolean } {
  const idSet = new Set(subject.ids);
  const values = normaliseValues(subject.values);
  const valueRes = values.map((v) => new RegExp(escapeJsRegex(v), "gi"));
  let changed = false;

  const walk = (node: unknown, scoped: boolean): unknown => {
    if (typeof node === "string") {
      let s = node;
      for (const re of valueRes) {
        re.lastIndex = 0;
        if (re.test(s)) {
          re.lastIndex = 0;
          s = s.replace(re, OUTBOX_REDACTED);
        }
      }
      if (s !== node) changed = true;
      return s;
    }
    if (Array.isArray(node)) return node.map((n) => walk(n, scoped));
    if (node && typeof node === "object") {
      const obj = node as Record<string, unknown>;
      const here =
        scoped || Object.values(obj).some((v) => typeof v === "string" && idSet.has(v));
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (here && PII_KEYS.has(k.toLowerCase()) && typeof v === "string" && v !== OUTBOX_REDACTED) {
          out[k] = OUTBOX_REDACTED;
          changed = true;
        } else {
          out[k] = walk(v, here);
        }
      }
      return out;
    }
    return node;
  };

  const redacted = walk(payload, false) as Record<string, unknown>;
  return { payload: redacted, changed };
}

/**
 * Redact the subjects' PII from every outbox row of the tenant (published or not — see header) and
 * return the number of rows rewritten. Call inside the purge transaction, AFTER the PII values have
 * been captured and BEFORE the subject_purged hand-off event is enqueued.
 */
export async function redactSubjectOutbox(
  tx: DrizzleTx,
  tenantId: string,
  subject: SubjectIdentifiers,
): Promise<number> {
  const terms = [...subject.ids, ...normaliseValues(subject.values)];
  if (terms.length === 0) return 0;
  const seen = new Set<string>();
  let rewritten = 0;

  for (let i = 0; i < terms.length; i += REGEX_CHUNK) {
    const pattern = terms.slice(i, i + REGEX_CHUNK).map(escapeRegex).join("|");
    const rows = await tx
      .select({ id: outboxMessages.id, payload: outboxMessages.payload })
      .from(outboxMessages)
      .where(
        and(
          eq(outboxMessages.tenantId, tenantId),
          ne(outboxMessages.topic, EVENTS.dpdpSubjectPurged),
          sql`${outboxMessages.payload}::text ~* ${pattern}`,
        ),
      );
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const { payload, changed } = redactPayload(row.payload, subject);
      if (!changed) continue;
      await tx.update(outboxMessages).set({ payload }).where(eq(outboxMessages.id, row.id));
      rewritten++;
    }
  }
  return rewritten;
}

/**
 * Scrub the cleartext recipients from `visitor.dpdp.subject_purged` rows that have already been
 * relayed (published_at set — the consumer holds its own copy of the message). Idempotent; run every
 * purge cycle. MUST be given the BYPASSRLS scanner pool (the app role may be RLS-filtered to zero rows
 * when no tenant GUC is set, which would silently no-op this scrub). Rows not yet relayed are left alone so the hand-off is never lost.
 */
export async function redactPublishedPurgeEvents(db: DrizzleTx): Promise<number> {
  const res = await db
    .update(outboxMessages)
    .set({
      payload: sql`jsonb_build_object('recipientCount', jsonb_array_length(${outboxMessages.payload}->'recipients'), 'redacted', true)`,
    })
    .where(
      and(
        eq(outboxMessages.topic, EVENTS.dpdpSubjectPurged),
        sql`${outboxMessages.publishedAt} IS NOT NULL`,
        sql`${outboxMessages.payload} ? 'recipients'`,
      ),
    )
    .returning({ id: outboxMessages.id });
  return res.length;
}
