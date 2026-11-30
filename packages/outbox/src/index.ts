/**
 * @civitasone/outbox — canonical transactional outbox + inbox (EVT-2 / 04-T2).
 *
 * Previously copy-pasted into all 31 services' `shared/outbox.ts` (and already
 * diverging). This is the single implementation; each service's
 * `shared/outbox.ts` now re-exports it. Behaviour vs. the old copies:
 *   - `startRelay` no longer rethrows inside setInterval (that crashed the relay
 *     loop / process). It catches, logs, captures, and continues.
 *   - `relayOnce` isolates per-row publish failures so one poison row doesn't
 *     block the whole batch, and makes failures observable
 *     (`outbox_relay_failures_total` + captureError).
 *
 * The consumer writes the business row + an outbox row in the SAME transaction;
 * the relay then publishes and marks rows published — "DB committed ⇒ event will
 * be delivered" with no dual-write hole.
 */
import { pgSchema, uuid, varchar, jsonb, timestamp, text } from "drizzle-orm/pg-core";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { and, asc, eq, isNull, inArray, notInArray, sql } from "drizzle-orm";
import type { PostgresJsQueryResultHKT } from "drizzle-orm/postgres-js";
import type { Queue } from "@civitasone/queue";
import { incrementOutboxRelayFailure, captureError } from "@civitasone/observability";
import { createHash } from "node:crypto";
import { getTopicSchemaVersion } from "./schema-versions.js";

/**
 * Minimal Drizzle surface accepted by both the full database instance and any
 * postgres-js transaction. `PgTransaction` extends `PgDatabase`, so
 * `PostgresJsDatabase<TSchema>` and `PostgresJsTransaction<TFullSchema,TSchema>`
 * are both assignable here without additional casts at call sites.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DrizzleTx = PgDatabase<PostgresJsQueryResultHKT, any, any>;

export const outbox = pgSchema("_outbox");
export const inbox = pgSchema("_inbox");

/**
 * FF-01 slice A (C1): reserved payload key under which enqueue() stashes an
 * optional `causationId` when there is no `_outbox.messages.causation_id`
 * column to hold it (see enqueue()/relayOnce() doc comments; the column is
 * deferred to FF-02 — 03-designs/FF-01.md §2.6). The double-underscore prefix
 * marks it as a transport-reserved key: relayOnce() strips it before delivery,
 * so no consumer ever observes it in a payload. Chosen to not collide with any
 * domain payload field in this fleet.
 */
export const OUTBOX_CAUSATION_KEY = "__causationId";

export const outboxMessages = outbox.table("messages", {
  id:            uuid("id").primaryKey().defaultRandom(),
  topic:         varchar("topic", { length: 128 }).notNull(),
  eventType:     varchar("event_type", { length: 128 }).notNull(),
  tenantId:      uuid("tenant_id").notNull(),
  actorId:       uuid("actor_id").notNull(),
  correlationId: varchar("correlation_id", { length: 64 }).notNull(),
  // PERF-008: captured at enqueue() time from the per-topic registry
  // (schema-versions.ts), NOT re-derived at relay/publish time — the relay can
  // run long after enqueue, and a topic's current version may have moved on in
  // between. An event must carry the version that was actually true when the
  // business transaction that produced it committed, not whatever the topic
  // happens to be on when the relay gets around to it.
  schemaVersion: varchar("schema_version", { length: 16 }).notNull().default("1.0"),
  payload:       jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt:     timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  publishedAt:   timestamp("published_at", { withTimezone: true }),
});

export const processed = inbox.table("processed", {
  messageId:   uuid("message_id").primaryKey(),
  processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * G-ASYNC-1 — per-command terminal outcome, keyed by the SAME messageId the
 * command was published with (already returned to the caller in the 202
 * response as `commandId`/`id`; see relayOnce()'s SEC C1 comment above for
 * why the outbox row id and the queue messageId are the same value).
 *
 * WHY THIS EXISTS: this fleet's CQRS write path (docs/API-GUIDE.md §3.1)
 * documents "poll the resource, subscribe to the event, or use the returned
 * id to check status" as the contract for every `202 Accepted` response. The
 * pre-existing tables in this file do not fulfil that contract:
 *   - `outboxMessages.publishedAt` only proves the relay handed the message to
 *     the broker — it says nothing about what the CONSUMER did with it.
 *   - `processed` is a pure idempotency marker (messageId -> "seen once"),
 *     written only from the SUCCESS path inside a service's own handler — a
 *     handler that throws NonRetryableError (a known, permanent business
 *     rejection — see @civitasone/queue's NonRetryableError) or exhausts
 *     retries never reaches its own markProcessed() call, so today NEITHER
 *     table gains a row when a command is rejected. The only trace is a
 *     Prometheus counter + a stderr JSON log line at DLQ time (bus.ts's
 *     routeToDlq) — an on-call/ops signal, not anything a tenant-scoped API
 *     caller or frontend can query.
 * This table is the missing connective tissue, not a parallel new system:
 * it is populated automatically by the SAME shared dispatch loop
 * (services/queue-service's bus.ts) that already distinguishes success /
 * NonRetryableError / retries-exhausted internally — via the `onOutcome`
 * hook on `queue.subscribe(topic, handler, { onOutcome })` — so adopting a
 * service is "wire one callback + add one GET route", not "build a status
 * pipeline from scratch". See recordCommandOutcome()/getCommandOutcome()
 * below.
 *
 * DELIBERATELY NO ROW-LEVEL SECURITY on this table — same resolution the
 * fleet already applied to its sibling `outboxMessages` (see every service's
 * `NNNN_outbox_messages_drop_rls.sql`: "packages/outbox relayOnce polls
 * unpublished rows with no app.tenant_id GUC. Under FORCE RLS ... the
 * NOBYPASSRLS service role sees ZERO rows every cycle — permanent stall.").
 * purgeOutbox() below needs to delete old rows ACROSS ALL TENANTS with no
 * tenant GUC set, exactly like it already does for outboxMessages/processed;
 * some services' worker.ts additionally call it via a BYPASSRLS "scanner" db
 * (see e.g. procurement-service/src/shared/scanner-db.ts) and some don't
 * (e.g. notification-service, whose own scanner pool is documented
 * read-only) — this table has to work purged via EITHER, so it can't depend
 * on FORCE RLS being bypassable at all. Tenant isolation for READS is
 * therefore enforced explicitly in getCommandOutcome() below (an explicit
 * `tenantId` filter, not RLS) — the same "explicit filter, not RLS alone"
 * defense-in-depth already used elsewhere in this fleet for tenant-scoped
 * reads outside a request/consumer's own ambient GUC context (e.g.
 * procurement-service's findTenderByIdTx filters by tenantId explicitly
 * in addition to whatever RLS would otherwise enforce).
 */
export const commandResults = inbox.table("command_results", {
  messageId:  uuid("message_id").primaryKey(),
  tenantId:   uuid("tenant_id").notNull(),
  topic:      varchar("topic", { length: 128 }).notNull(),
  // 'succeeded' | 'rejected' (NonRetryableError — permanent business reason,
  // e.g. BIDDING_CLOSED, MAKER_CHECKER_VIOLATION) | 'failed' (retries
  // exhausted against a transient condition, e.g. a downstream dependency
  // that was unavailable for the whole backoff window).
  status:     varchar("status", { length: 16 }).notNull().$type<CommandOutcomeStatus>(),
  reason:     text("reason"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
});

export const outboxSchema = { outboxMessages, processed, commandResults };

export type CommandOutcomeStatus = "succeeded" | "rejected" | "failed";

/** Structurally identical to @civitasone/queue's CommandOutcome (duck-typed, not imported — see that type's own doc comment for why). */
export interface CommandOutcome {
  messageId: string;
  tenantId: string;
  topic: string;
  status: CommandOutcomeStatus;
  reason?: string;
}

/**
 * Record a command's terminal outcome. Call this from the `onOutcome`
 * callback passed to `queue.subscribe(topic, handler, { onOutcome })` — NOT
 * from business handler code directly; bus.ts invokes onOutcome exactly once
 * per terminal delivery (success, NonRetryableError rejection, or
 * retries-exhausted failure), so this only ever needs to persist what it is
 * given.
 *
 * Idempotent (`ON CONFLICT DO NOTHING`): a redelivered message whose outcome
 * was already recorded must not overwrite the first-recorded outcome or
 * throw on the duplicate id.
 *
 * `tx` must already be scoped to the right tenant context (RLS) by the
 * caller — mirrors enqueue()/markProcessed()'s existing contract of taking
 * an already-scoped DrizzleTx rather than establishing context itself. In
 * practice: wrap the onOutcome callback in the same `runWithTenant(tenantId,
 * () => db.transaction(tx => ...))` shape those two functions' own callers
 * already use.
 */
export async function recordCommandOutcome(tx: DrizzleTx, outcome: CommandOutcome): Promise<void> {
  await tx
    .insert(commandResults)
    .values({
      messageId: outcome.messageId,
      tenantId: outcome.tenantId,
      topic: outcome.topic,
      status: outcome.status,
      reason: outcome.reason ?? null,
    })
    .onConflictDoNothing();
}

/**
 * Look up a command's outcome by the id returned in its 202 response.
 * Returns null while the command is still in flight (not yet terminal, or
 * never published) — callers should render that as "processing", matching
 * docs/API-GUIDE.md §3.1's documented "use the returned id to check status"
 * contract, which nothing previously fulfilled end-to-end.
 *
 * `tenantId` is REQUIRED and filtered on explicitly — this table has no RLS
 * (see commandResults' own doc comment above for why), so this filter is the
 * ONLY thing standing between a caller and another tenant's command outcome.
 * Always pass the CALLER's own tenantId (e.g. from resolveContext(req) in a
 * route), never a value taken from the request body/params.
 */
export async function getCommandOutcome(
  db: DrizzleTx,
  tenantId: string,
  messageId: string,
): Promise<{ status: CommandOutcomeStatus; reason: string | null; occurredAt: Date } | null> {
  const rows = await db
    .select({ status: commandResults.status, reason: commandResults.reason, occurredAt: commandResults.occurredAt })
    .from(commandResults)
    .where(and(eq(commandResults.messageId, messageId), eq(commandResults.tenantId, tenantId)))
    .limit(1);
  return rows[0] ?? null;
}

export type EnqueueEvent = {
  topic: string;
  eventType: string;
  tenantId: string;
  actorId: string;
  correlationId: string;
  payload: Record<string, unknown>;
  schemaVersion?: string;
  causationId?: string;
};

function toOutboxRow(e: EnqueueEvent) {
  const { schemaVersion, causationId, payload, ...rest } = e;
  return {
    ...rest,
    schemaVersion: schemaVersion ?? getTopicSchemaVersion(e.topic),
    // Reserved-key stash (see enqueue() doc comment): only present when a causationId was
    // supplied, so existing callers' stored payloads are unchanged.
    payload: causationId ? { ...payload, [OUTBOX_CAUSATION_KEY]: causationId } : payload,
  };
}

/**
 * Enqueue an event into the outbox — MUST be called inside the same tx as the
 * business write.
 *
 * PERF-008: `schemaVersion` is optional. Callers that already know their
 * topic's exact version may pass it explicitly; everyone else gets the
 * topic's current version from the registry (schema-versions.ts) resolved
 * HERE, at enqueue time, and persisted on the row — not a single hardcoded
 * literal shared by every topic. Backward compatible: every one of this
 * repo's existing call sites omits schemaVersion and keeps working unchanged.
 *
 * FF-01 slice A (C1): `causationId` is optional and additive. It names the
 * command that CAUSED this event — e.g. a producing service stamps the
 * `commandId` it was handling, so a downstream refusal (finance.gl.rejected)
 * can be tied back to its source command across services (03-designs/FF-01.md
 * §0 item 6, §2.6). The envelope already carries a top-level `causationId`
 * (services/queue-service/src/bus.ts CommandEnvelope / envelope()), but the
 * relay had no way to set it. Rather than add a `causation_id` column to
 * `_outbox.messages` in 65 databases (deferred to FF-02 — §2.6), enqueue()
 * stashes it in the stored payload under the reserved key `OUTBOX_CAUSATION_KEY`;
 * relayOnce() lifts it back out to the ENVELOPE and strips it from the
 * DELIVERED payload, so consumers see a clean payload plus a populated
 * envelope.causationId — exactly as if the column existed. Omitting
 * `causationId` (every existing call site) leaves the stored payload and the
 * delivered envelope byte-for-byte unchanged.
 */
export async function enqueue(tx: DrizzleTx, e: EnqueueEvent): Promise<void> {
  await tx.insert(outboxMessages).values(toOutboxRow(e));
}

/** Rows per multi-row INSERT in enqueueMany (8 columns x 1000 stays far under PG's 65535-parameter cap). */
export const ENQUEUE_MANY_CHUNK = 1000;

/**
 * Batch form of enqueue(): the same rows enqueue() would write, one per event and in
 * order, but inserted with multi-row statements (ceil(N / ENQUEUE_MANY_CHUNK) round
 * trips instead of N). Same transactional contract as enqueue(): call inside the
 * business tx. An empty list is a no-op.
 */
export async function enqueueMany(tx: DrizzleTx, events: readonly EnqueueEvent[]): Promise<void> {
  for (let i = 0; i < events.length; i += ENQUEUE_MANY_CHUNK) {
    await tx.insert(outboxMessages).values(events.slice(i, i + ENQUEUE_MANY_CHUNK).map(toOutboxRow));
  }
}

/**
 * Default bound on how many outbox rows the relay publishes concurrently in a
 * single cycle. The old relay published strictly sequentially - each publish
 * paid a full SQS round-trip before the next started - so a batch of 100 rows
 * took 100 serial round-trips and drained far slower than events arrived,
 * growing the backlog without bound. Publishing with bounded concurrency
 * collapses those round-trips into waves while still capping the in-flight
 * SendMessage count (so the SQS socket pool is never overrun the way an
 * unbounded fan-out of all 100 would).
 */
export const DEFAULT_OUTBOX_RELAY_CONCURRENCY = 20;

/**
 * Resolve the per-cycle publish concurrency from OUTBOX_RELAY_CONCURRENCY.
 * A malformed or non-positive override falls back to the safe default rather
 * than silently reintroducing the sequential (concurrency-1) stall.
 */
export function resolveRelayConcurrency(
  raw: string | undefined = process.env.OUTBOX_RELAY_CONCURRENCY,
): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_OUTBOX_RELAY_CONCURRENCY;
  return Math.floor(parsed);
}

/**
 * Publish unsent outbox rows and mark them published. Per-row isolation: a
 * publish failure on one row is logged + counted and skipped (left unpublished
 * for the next cycle) instead of aborting the whole batch. Returns the number
 * of rows successfully published.
 *
 * Rows are published with BOUNDED CONCURRENCY (`concurrency`, default
 * OUTBOX_RELAY_CONCURRENCY / 20) rather than strictly sequentially: each wave
 * fires up to `concurrency` publishes at once via Promise.allSettled, so one
 * slow SQS round-trip no longer blocks the next row. The cap is preserved so a
 * cycle never fans out all `batch` publishes unbounded onto the SQS socket pool.
 * Only rows whose publish SUCCEEDED are marked published, in a single batched
 * UPDATE.
 *
 * ORDERING: parallelising means rows within a batch may publish out of
 * created_at order. That is acceptable here - consumers are idempotent
 * (markProcessed) and order-tolerant, and this function does not pass
 * PublishOptions, so it neither sets nor depends on FIFO MessageGroupId
 * ordering. FIFO topics still dedup via the bus default
 * MessageDeduplicationId = messageId = row.id.
 */
/**
 * UAT B10-F83: topics whose loss is a compliance defect (the audit trail).
 * The relay publishes them with `requireSubscribers`, and the purge keeps
 * their published rows for AUDIT_OUTBOX_RETENTION_DAYS (default 30) so events
 * the broker accepted but later lost can still be replayed from the outbox.
 */
export const REQUIRED_DELIVERY_TOPICS: ReadonlySet<string> = new Set(["audit.event.record", "audit.event.ingest"]);

export function resolveAuditOutboxRetentionDays(raw: string | undefined = process.env.AUDIT_OUTBOX_RETENTION_DAYS): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 30;
}

/**
 * UAT B10-F83 (review): per-row relay backoff, so rows that keep failing (an
 * audit backlog while the audit queue is missing) are skipped until their next
 * attempt instead of filling every `ORDER BY created_at LIMIT batch` window
 * and starving every other topic of the service. In-process state: a restart
 * simply retries everything once. Rows are never dropped; after
 * RELAY_STUCK_ATTEMPTS failures a row is reported once (error log +
 * captureError `outbox_relay_row_stuck`) and keeps retrying at the cap.
 */
export const RELAY_BACKOFF_BASE_MS = 5_000;
export const RELAY_BACKOFF_MAX_MS = 5 * 60_000;
export const RELAY_STUCK_ATTEMPTS = 10;
const RELAY_BACKOFF_MAX_ROWS = 10_000;
type RelayBackoff = { attempts: number; nextAt: number; reported: boolean };
const relayBackoff = new Map<string, RelayBackoff>();

/** Test hook: forget all per-row backoff state. */
export function resetRelayBackoff(): void {
  relayBackoff.clear();
}

/** Ids currently waiting out a backoff (pruning the ones whose wait is over). */
function backedOffIds(now: number): string[] {
  const ids: string[] = [];
  for (const [id, b] of relayBackoff) if (b.nextAt > now) ids.push(id);
  return ids;
}

function recordRelayFailure(row: { id: string; topic: string; correlationId: string }, service: string, now: number): void {
  const prev = relayBackoff.get(row.id);
  const attempts = (prev?.attempts ?? 0) + 1;
  const delay = Math.min(RELAY_BACKOFF_MAX_MS, RELAY_BACKOFF_BASE_MS * 2 ** (attempts - 1));
  let reported = prev?.reported ?? false;
  if (attempts >= RELAY_STUCK_ATTEMPTS && !reported) {
    reported = true;
    captureError(new Error(`outbox row ${row.id} (${row.topic}) still unpublished after ${attempts} attempts`), {
      service, topic: row.topic, correlationId: row.correlationId, event: "outbox_relay_row_stuck", outboxId: row.id,
    });
    // eslint-disable-next-line no-console -- structured operational error log
    console.error(JSON.stringify({ level: "error", event: "outbox_relay_row_stuck", service, topic: row.topic, outboxId: row.id, attempts }));
  }
  if (!prev && relayBackoff.size >= RELAY_BACKOFF_MAX_ROWS) {
    const oldest = relayBackoff.keys().next().value;
    if (oldest !== undefined) relayBackoff.delete(oldest);
  }
  relayBackoff.set(row.id, { attempts, nextAt: now + delay, reported });
}

/**
 * Resolve this process's service name for relay health / attribution labels.
 * Mirrors queue-service/src/bus.ts: under pm2, SERVICE_NAME is usually unset and
 * process.argv[1] is the pm2 wrapper, but pm2 sets pm_exec_path to the app's own
 * script (.../services/<name>-service/dist/index.js), so derive the name from it.
 * Keeps relay alarms attributable (e.g. "finance-service") even when the fleet
 * runs without SERVICE_NAME exported, instead of the opaque literal "service".
 */
export function resolveServiceName(): string {
  const fromPath = (p: string | undefined): string | undefined => {
    const m = (p ?? "").match(/[/\\]services[/\\]([^/\\]+)[/\\]/);
    return m ? m[1] : undefined;
  };
  return (
    process.env.SERVICE_NAME ??
    fromPath(process.env.pm_exec_path) ??
    fromPath(process.argv[1]) ??
    "service"
  );
}

export async function relayOnce(
  db: DrizzleTx,
  queue: Queue,
  batch = 100,
  service = resolveServiceName(),
  concurrency = resolveRelayConcurrency(),
): Promise<number> {
  const skip = backedOffIds(Date.now());
  const rows = await db
    .select()
    .from(outboxMessages)
    .where(skip.length > 0
      ? and(isNull(outboxMessages.publishedAt), notInArray(outboxMessages.id, skip))
      : isNull(outboxMessages.publishedAt))
    .orderBy(asc(outboxMessages.createdAt))
    .limit(batch);
  if (rows.length === 0) return 0;

  const succeededIds: string[] = [];
  // Never below 1; the wave size is the in-flight ceiling for this cycle.
  const wave = Math.max(1, Math.floor(concurrency));

  for (let start = 0; start < rows.length; start += wave) {
    const chunk = rows.slice(start, start + wave);
    const results = await Promise.allSettled(
      chunk.map(async (row) => {
        try {
          // FF-01 slice A (C1): lift the reserved causationId stash (set by
          // enqueue()) out of the stored payload and onto the ENVELOPE, and
          // deliver a payload with the reserved key removed — so a consumer
          // sees a clean payload plus a populated envelope.causationId, as if
          // _outbox.messages had a causation_id column. Rows enqueued without a
          // causationId have no such key, so `causationId` stays undefined and
          // the delivered payload is the stored payload unchanged.
          const rawPayload = row.payload as Record<string, unknown>;
          const causationId = rawPayload[OUTBOX_CAUSATION_KEY] as string | undefined;
          let deliverPayload = rawPayload;
          if (causationId !== undefined) {
            const { [OUTBOX_CAUSATION_KEY]: _stripped, ...rest } = rawPayload;
            deliverPayload = rest;
          }
          const input = {
            // SEC C1: forward the stable outbox row id as the messageId so a relay
            // re-publish (after a crash between publish and mark-published) reuses
            // the same id and the consumer dedupes it via markProcessed, instead of
            // the bus minting a fresh random id every cycle (which defeated
            // idempotency).
            messageId: row.id,
            type: row.eventType, tenantId: row.tenantId, actorId: row.actorId,
            // PERF-008: the version stamped on the row at enqueue() time (per
            // the topic's registry entry in schema-versions.ts), not a single
            // hardcoded "1.0" shared by every topic regardless of what it
            // actually is. Deliberately NOT re-resolved from the registry
            // here — see enqueue()'s doc comment on why enqueue-time is the
            // correct point to fix the version, not relay time.
            correlationId: row.correlationId,
            // FF-01: only set when present, so the envelope() builder's existing
            // `...(input.causationId ? {...} : {})` guard keeps omitting it for
            // every row enqueued without one.
            ...(causationId !== undefined ? { causationId } : {}),
            schemaVersion: row.schemaVersion, payload: deliverPayload,
            // UAT B10-F83 (review): for audit topics the envelope timestamp is the
            // instant the event was committed (outbox created_at), not the relay
            // time, so a delayed or replayed delivery keeps its true event time.
            ...(REQUIRED_DELIVERY_TOPICS.has(row.topic) && row.createdAt
              ? { timestamp: new Date(row.createdAt).toISOString() }
              : {}),
          };
          // UAT B10-F83: an audit event must reach the audit store. Ask the bus
          // to fail (row stays unpublished, retried next cycle) when no
          // subscriber queue exists, instead of "succeeding" into the void.
          if (REQUIRED_DELIVERY_TOPICS.has(row.topic)) {
            await queue.publish(row.topic, input, { requireSubscribers: true });
          } else {
            await queue.publish(row.topic, input);
          }
          return row.id;
        } catch (err) {
          // OPS-1: a relay publish failure is observable and isolated - one row's
          // failure never aborts the batch or blocks its peers.
          incrementOutboxRelayFailure(service);
          captureError(err, { service, topic: row.topic, correlationId: row.correlationId, event: "outbox_relay_failed", outboxId: row.id });
          recordRelayFailure(row, service, Date.now());
          throw err;
        }
      }),
    );
    for (const r of results) {
      if (r.status === "fulfilled") {
        succeededIds.push(r.value);
        relayBackoff.delete(r.value);
      }
    }
  }

  // Mark-published: a row is marked published IFF its publish succeeded. One
  // batched UPDATE (id = ANY(succeeded)) instead of N per-row round-trips.
  if (succeededIds.length > 0) {
    await db.update(outboxMessages).set({ publishedAt: new Date() }).where(inArray(outboxMessages.id, succeededIds));
  }
  return succeededIds.length;
}

/**
 * drizzle's db.execute returns a driver-specific shape: postgres-js yields a
 * RowList (array-like); node-postgres yields { rows }. Normalise to an array.
 */
function rowsOf(res: unknown): Record<string, unknown>[] {
  if (Array.isArray(res)) return res as Record<string, unknown>[];
  const r = (res as { rows?: unknown }).rows;
  return Array.isArray(r) ? (r as Record<string, unknown>[]) : [];
}

export interface RelayHealth {
  /** _outbox.messages has RLS enabled or FORCED — a NOBYPASSRLS relay role is blind. */
  rlsEnforced: boolean;
  /** Unpublished rows visible to THIS db role (0 when RLS hides them — see rlsEnforced). */
  backlog: number;
  /** Age of the oldest unpublished row visible to this role, or null when none. */
  oldestUnpublishedSeconds: number | null;
  /** Short stable labels for the alarms raised this probe. */
  alarms: string[];
}

export const DEFAULT_RELAY_BACKLOG_ALARM_SEC = 900;

/**
 * One-shot relay health probe. RLS drift on `_outbox.messages` (the table being
 * FORCE RLS'd while the relay role is NOBYPASSRLS) makes relayOnce select ZERO
 * rows every cycle WITH NO ERROR — the exact failure that stalled a production
 * pilot's CRM outbox silently for 8 days (65k→77k unpublished, incl. audit
 * events). A backlog-count alarm alone cannot catch that: the blind relay role
 * also counts zero. So this probe reads the CATALOG (RLS-independent) to detect
 * enforced RLS directly, AND — for ordinary poison-row / broker stalls where
 * rows ARE visible — alarms on the oldest unpublished row's age. Pure read;
 * never throws; a failed probe is itself captured, not propagated.
 */
export async function checkRelayHealth(
  db: DrizzleTx,
  service = resolveServiceName(),
  backlogAlarmSec = Number(process.env.OUTBOX_RELAY_BACKLOG_ALARM_SEC ?? DEFAULT_RELAY_BACKLOG_ALARM_SEC),
): Promise<RelayHealth> {
  const health: RelayHealth = { rlsEnforced: false, backlog: 0, oldestUnpublishedSeconds: null, alarms: [] };
  try {
    // Catalog read — visible regardless of row-level security, so it detects a
    // blind relay even when the data rows themselves are hidden from this role.
    const cat = await db.execute(sql`
      select c.relrowsecurity as rls, c.relforcerowsecurity as force
      from pg_class c
      where c.oid = to_regclass('_outbox.messages')
    `);
    const catRow = rowsOf(cat)[0];
    if (catRow) {
      const rls = catRow.rls === true || catRow.rls === "t";
      const force = catRow.force === true || catRow.force === "t";
      if (rls || force) {
        health.rlsEnforced = true;
        health.alarms.push("rls_enforced");
        // THE decisive alarm for this defect class. A NOBYPASSRLS relay role
        // under (FORCE) RLS on _outbox.messages is structurally blind: it will
        // publish nothing, forever, with no error. Recovery = re-run the
        // service's `NNNN_outbox_messages_drop_rls.sql` migration.
        captureError(
          new Error(
            `_outbox.messages has row-level security enforced (rls=${rls}, force=${force}); ` +
            `the relay role cannot see unpublished rows — the publisher is silently stalled`,
          ),
          { service, event: "outbox_relay_rls_enforced" },
        );
      }
    }

    // Backlog age (as the relay role). Catches poison-row / broker stalls where
    // rows ARE visible. Under enforced RLS this reads 0/null (that blindness is
    // precisely why the catalog check above exists).
    const b = await db.execute(sql`
      select count(*)::int as backlog,
             extract(epoch from (now() - min(created_at)))::float as age_sec
      from _outbox.messages
      where published_at is null
    `);
    const bRow = rowsOf(b)[0];
    if (bRow) {
      health.backlog = Number(bRow.backlog ?? 0);
      const age = bRow.age_sec;
      health.oldestUnpublishedSeconds = age == null ? null : Number(age);
      if (health.oldestUnpublishedSeconds != null && health.oldestUnpublishedSeconds > backlogAlarmSec) {
        health.alarms.push("backlog_stalled");
        captureError(
          new Error(
            `outbox relay backlog stalled: ${health.backlog} unpublished, ` +
            `oldest ${Math.round(health.oldestUnpublishedSeconds)}s old (> ${backlogAlarmSec}s threshold)`,
          ),
          { service, event: "outbox_relay_backlog_stalled" },
        );
      }
    }

    // Heartbeat: a healthy relay still leaves a periodic, greppable trace of its
    // depth — "no alarm" then reads differently from "the probe never ran".
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({
      level: "info", event: "outbox_relay_health", service,
      rlsEnforced: health.rlsEnforced, backlog: health.backlog,
      oldestUnpublishedSeconds: health.oldestUnpublishedSeconds,
    }));
  } catch (err) {
    // The probe must never destabilise the relay; a failed probe is captured, not thrown.
    captureError(err, { service, event: "outbox_relay_health_check_failed" });
  }
  return health;
}

/**
 * Run checkRelayHealth on an interval. `.unref()`'d so it never keeps the
 * process alive and callers need not manage its lifecycle. `intervalMs <= 0`
 * (e.g. OUTBOX_RELAY_HEALTH_INTERVAL_MS=0) disables it and returns undefined.
 */
export function startRelayHealthCheck(
  db: DrizzleTx,
  service = resolveServiceName(),
  intervalMs = Number(process.env.OUTBOX_RELAY_HEALTH_INTERVAL_MS ?? 60_000),
): NodeJS.Timeout | undefined {
  if (!(intervalMs > 0)) return undefined;
  let running = false;
  const t = setInterval(() => {
    if (running) return;
    running = true;
    void checkRelayHealth(db, service).finally(() => { running = false; });
  }, intervalMs);
  t.unref?.();
  return t;
}

/**
 * Run relayOnce on an interval. Never rethrows: a failing cycle is logged +
 * captured and the loop continues (the old copies rethrew here, which produced
 * an uncaught exception that could kill the relay).
 */
export function startRelay(db: DrizzleTx, queue: Queue, intervalMs = 500, service = resolveServiceName()): NodeJS.Timeout {
  // Backpressure: only one cycle runs at a time. Without this guard the fixed
  // interval fires a fresh relayOnce even while the previous one is still waiting
  // on slow or stuck publishes, stacking concurrent batches that each grab 100
  // rows and pile more in-flight SendMessage calls onto an already-saturated
  // socket pool — the runaway that exhausted the pool under load.
  let running = false;
  // OBSERVABILITY: an RLS/poison/broker stall is otherwise invisible for days
  // (see checkRelayHealth). Fire-and-forget, self-unref'ing; interval <= 0 disables.
  startRelayHealthCheck(db, service);
  return setInterval(() => {
    if (running) return;
    running = true;
    relayOnce(db, queue, 100, service)
      .catch((err) => {
        incrementOutboxRelayFailure(service);
        captureError(err, { service, event: "outbox_relay_cycle_failed" });
      })
      .finally(() => {
        running = false;
      });
  }, intervalMs);
}

/**
 * Actor id for events/commands published by the platform itself (schedulers, workers, webhooks).
 * outbox actor_id and most created_by/updated_by columns are uuid, so the literal "system" makes
 * every such enqueue/insert throw "invalid input syntax for type uuid".
 */
export const SYSTEM_ACTOR_ID = "00000000-0000-0000-0000-0000000000c9";

// Fixed namespace for stableUuid() (arbitrary, constant -- changing it would re-key every dedupe row).
const STABLE_UUID_NS = "3b1f7a52-5c0e-4d6a-9b8e-2f4d1c7a9e10";

/**
 * Deterministic uuid-shaped dedupe key for `name`. `_inbox.processed.message_id` is a uuid column,
 * so a composite key such as `${msg.messageId}:${lineId}` must be folded through this before it
 * reaches markProcessed(); passing the raw string throws "invalid input syntax for type uuid" on
 * every delivery and the command is dead-lettered (the work never happens). Same name -> same uuid,
 * so redelivery still dedupes.
 *
 * This is an idempotency key, not an identifier a third party relies on, so it is deliberately NOT
 * a UUIDv5: v5 mandates SHA-1, which weak-crypto scanners flag. It hashes namespace + name with
 * SHA-256, keeps the first 16 bytes and stamps the RFC 9562 UUIDv8 (custom) version nibble and the
 * RFC 4122 variant bits, so the result is a valid uuid string for the column.
 */
export function stableUuid(name: string): string {
  const ns = Buffer.from(STABLE_UUID_NS.replace(/-/g, ""), "hex");
  const bytes = createHash("sha256").update(ns).update(Buffer.from(name, "utf8")).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80; // version 8 (custom)
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 variant
  const h = bytes.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Mark a consumed message processed (idempotency). Returns false if already seen. */
export async function markProcessed(tx: DrizzleTx, messageId: string): Promise<boolean> {
  // Atomic claim: ON CONFLICT DO NOTHING + RETURNING is race-free (the old
  // SELECT-then-INSERT could let two concurrent deliveries both pass the check,
  // then one aborts on the PK). Empty return means already processed.
  const inserted = await tx.insert(processed).values({ messageId }).onConflictDoNothing().returning();
  return inserted.length > 0;
}

/** Postgres 42P01 (undefined_table), directly or wrapped as `cause` by the driver/ORM. */
function isUndefinedTable(err: unknown): boolean {
  let e = err as { code?: unknown; cause?: unknown } | undefined;
  for (let i = 0; e && i < 4; i++) {
    if (e.code === "42P01") return true;
    e = e.cause as typeof e;
  }
  return false;
}

/**
 * G7: Scheduled outbox purge — deletes published outbox rows older than
 * `retentionDays` (default 7). Also purges old inbox/processed entries, and
 * (G-ASYNC-1) old _inbox.command_results entries on the same retention
 * window — a service adopting recordCommandOutcome() gets purge for free
 * the moment it already calls this function for its outbox/inbox tables; no
 * separate wiring needed.
 * Processes deletions in batches of `batchSize` (default 1000).
 * Returns the total number of deleted rows. Safe to call from any service worker.
 */
export async function purgeOutbox(
  db: DrizzleTx,
  retentionDays = 7,
  batchSize = 1000,
  processedRetentionDays = retentionDays,
): Promise<number> {
  const cutoff = sql`now() - interval '${sql.raw(String(retentionDays))} days'`;
  // UAT B10-F83 (review): the consumer dedupe window (_inbox.processed) can be
  // kept longer than the general window, e.g. by audit-service so a replay of
  // a 30-day-old audit row is still deduped by its message id.
  const processedDays = Math.max(retentionDays, Math.floor(processedRetentionDays));
  const processedCutoff = sql`now() - interval '${sql.raw(String(processedDays))} days'`;
  // UAT B10-F83: audit rows are kept longer (never shorter than the general window).
  const auditDays = Math.max(retentionDays, resolveAuditOutboxRetentionDays());
  const auditCutoff = sql`now() - interval '${sql.raw(String(auditDays))} days'`;
  const auditTopics = sql.join([...REQUIRED_DELIVERY_TOPICS].map((t) => sql`${t}`), sql`, `);

  // Delete published outbox messages older than retention in batches
  let totalDeleted = 0;
  let batchDeleted: number;
  do {
    const result = await db.execute(sql`
      DELETE FROM _outbox.messages
      WHERE id IN (
        SELECT id FROM _outbox.messages
        WHERE published_at IS NOT NULL AND published_at < ${cutoff}
          AND (topic NOT IN (${auditTopics}) OR published_at < ${auditCutoff})
        LIMIT ${sql.raw(String(batchSize))}
      )
    `);
    batchDeleted = (result as unknown as { count?: number }).count ?? 0;
    totalDeleted += batchDeleted;
  } while (batchDeleted >= batchSize);

  // Delete processed inbox entries older than retention in batches
  let inboxBatchDeleted: number;
  do {
    const result = await db.execute(sql`
      DELETE FROM _inbox.processed
      WHERE message_id IN (
        SELECT message_id FROM _inbox.processed
        WHERE processed_at < ${processedCutoff}
        LIMIT ${sql.raw(String(batchSize))}
      )
    `);
    inboxBatchDeleted = (result as unknown as { count?: number }).count ?? 0;
    totalDeleted += inboxBatchDeleted;
  } while (inboxBatchDeleted >= batchSize);

  // G-ASYNC-1: command_results is _inbox.processed's sibling (same schema,
  // same "consumer-side, one row per terminal delivery" shape) and needs the
  // same retention — without this it grows unbounded for the lifetime of
  // whichever service adopts it, same failure mode this function already
  // exists to prevent for the other two tables.
  // B23: only a few services provision _inbox.command_results (opt-in by
  // migration). Elsewhere the DELETE raises 42P01 every cycle and, before this
  // guard, failed the whole purge ("outbox purge cycle failed") on ~11
  // services. A missing table means nothing to purge; any other error
  // still propagates.
  let commandResultsBatchDeleted: number;
  try {
    do {
      const result = await db.execute(sql`
        DELETE FROM _inbox.command_results
        WHERE message_id IN (
          SELECT message_id FROM _inbox.command_results
          WHERE occurred_at < ${cutoff}
          LIMIT ${sql.raw(String(batchSize))}
        )
      `);
      commandResultsBatchDeleted = (result as unknown as { count?: number }).count ?? 0;
      totalDeleted += commandResultsBatchDeleted;
    } while (commandResultsBatchDeleted >= batchSize);
  } catch (err) {
    if (!isUndefinedTable(err)) throw err;
  }

  return totalDeleted;
}

export interface OutboxPurgeOptions {
  /** Interval between purge cycles in ms (default: 60 min). */
  intervalMs?: number;
  /** Retention period in days for processed outbox rows (default: 7). */
  retentionDays?: number;
  /** Batch size for DELETE operations (default: 1000). */
  batchSize?: number;
  /** UAT B10-F83: retention for _inbox.processed (default: retentionDays; never shorter). */
  processedRetentionDays?: number;
  /** Pino-compatible logger for WARN logging (optional). */
  logger?: { warn: (obj: Record<string, unknown>, msg: string) => void };
}

/**
 * Start a periodic outbox purge. Runs every `intervalMs` (default: 1 hour).
 * Deletes processed outbox entries older than 7 days in batches of 1000.
 * Logs a WARN if a purge cycle deletes zero rows but the table exceeds 10K entries.
 * Returns the interval handle for cleanup on shutdown.
 */
export function startOutboxPurge(db: DrizzleTx, opts: OutboxPurgeOptions = {}): NodeJS.Timeout {
  const { intervalMs = 3_600_000, retentionDays = 7, batchSize = 1000, logger, processedRetentionDays = retentionDays } = opts;

  const timer = setInterval(() => {
    void (async () => {
      try {
        const deleted = await purgeOutbox(db, retentionDays, batchSize, processedRetentionDays);
        if (deleted === 0 && logger) {
          // Check if outbox has >10K entries — indicates stuck/stale situation
          const countResult = await db.execute(
            sql`SELECT count(*)::int AS cnt FROM _outbox.messages`
          );
          // drizzle's postgres-js driver returns a bare array of rows for a raw
          // db.execute() SELECT, not a `{rows: [...]}` wrapper (confirmed against
          // this codebase's own driver — see e.g. the identical bare-array read in
          // services/animal-service/src/modules/registration/repo.ts's
          // nextRegistrationNumber). Reading `.rows` here always fell through to
          // `?? 0` regardless of the real count, so the >10K WARN below could never
          // fire (REL-029).
          const count = (countResult as unknown as Array<{ cnt: number }>)[0]?.cnt ?? 0;
          if (count > 10_000) {
            logger.warn(
              { outboxCount: count, deleted: 0, retentionDays },
              "outbox purge deleted zero rows but table has >10K entries — possible stale/stuck state"
            );
          }
        }
      } catch (err) {
        // Non-critical maintenance: never throw, but make a persistent failure visible.
        logger?.warn({ err }, "outbox purge cycle failed");
      }
    })();
  }, intervalMs);
  timer.unref();
  return timer;
}

export { and, eq, isNull, inArray };

/**
 * FF-01 slice A (C1): the command-result LIBRARY. Re-exported here so adopters
 * import everything command-result-related from the one package entrypoint
 * (`@civitasone/outbox`), exactly as they already do for enqueue /
 * recordCommandOutcome / markProcessed. See command-result.ts for the design
 * rationale and why this is additive on top of the existing
 * recordCommandOutcome()/getCommandOutcome() (which stay for the two services
 * already using them).
 */
export {
  CommandRefusal,
  isCommandRefusal,
  refusalCodeOf,
  isEventShapedTopic,
  recordCommandResult,
  getCommandResult,
  outcomeToResultInput,
  subscribeCommand,
  makeRecordOutcome,
  COMMAND_RESULT_RETENTION,
  DEFAULT_REFUSAL_CODE,
} from "./command-result.js";
export type {
  CommandResultRecord,
  CommandResultView,
  CommandResultInput,
  RecordOutcome,
} from "./command-result.js";
