import { pino } from "pino";
import { z } from "zod";
import { type Queue, type CommandOutcome, type CommandEnvelope } from "@civitasone/queue";
import { markProcessed, recordCommandResult, outcomeToResultInput, CommandRefusal, enqueue } from "@civitasone/outbox";
import { withTenantConsumer, runWithTenant } from "@civitasone/db";
import { db, type ScopedTx } from "./db.js";
import { writeAudit, type AuditPayload } from "./audit.js";

const log = pino({ name: "smarttransfer.handler" });

/** A deterministic business refusal: terminal 'rejected' command result carrying a stable code. */
export function refuse(code: string, params: Record<string, unknown> = {}): CommandRefusal {
  // The message leads with the CODE: the bus hands onOutcome only the message, and outcomeToResultInput
  // derives the stable status-API code from a leading ALL-CAPS token (refusalCodeOf).
  return new CommandRefusal(code, params, `${code}: ${Object.keys(params).join(",")}`);
}

export interface HandlerCtx {
  tx: ScopedTx;
  tenantId: string;
  actorId: string;
  correlationId: string;
  /** Enqueue an `audit.event.record` outbox row in this handler's transaction. */
  audit: (p: AuditPayload) => Promise<void>;
  /** Enqueue a domain event in this handler's transaction (transactional outbox). Pass EVENTS.* / COMMANDS.* */
  emit: (topic: string, payload: Record<string, unknown>) => Promise<void>;
}

/** Terminal outcome recorded in a SEPARATE tenant-scoped tx (D-20): captures rejected/failed. */
async function recordOutcome(outcome: CommandOutcome): Promise<void> {
  await runWithTenant(outcome.tenantId, () =>
    db.transaction((tx) => recordCommandResult(tx, outcomeToResultInput(outcome))),
  );
}

/**
 * Register one command consumer with the house write-path shape (D-20 / house rule 1): payload zod-parsed
 * at the trust boundary (payload tenantId must equal the envelope's), then markProcessed + handler +
 * outbox rows + command result ALL in ONE tenant-scoped transaction. A redelivered message is a no-op
 * write that re-records 'succeeded'. Throw `refuse(code)` for a business rejection.
 *
 * `resourceId` derives the id reported on the command status view (must be derivable from the payload
 * so the idempotent re-record path needs no handler run).
 */
export function registerCommand<S extends z.ZodObject<z.ZodRawShape>>(
  queue: Queue,
  topic: string,
  spec: {
    schema: S;
    resourceType: string;
    resourceId: (p: z.infer<S>) => string;
    handle: (h: HandlerCtx, p: z.infer<S>) => Promise<void>;
  },
): void {
  const schema = spec.schema.extend({ tenantId: z.string().uuid() });
  queue.subscribe(
    topic,
    withTenantConsumer(async (msg: CommandEnvelope<unknown>) => {
      const parsed = schema.safeParse(msg.payload);
      if (!parsed.success || parsed.data.tenantId !== msg.tenantId) {
        throw refuse("INVALID_PAYLOAD", { topic });
      }
      const p = parsed.data as z.infer<S>;
      await db.transaction(async (tx) => {
        const result = {
          messageId: msg.messageId,
          tenantId: msg.tenantId,
          topic,
          status: "succeeded" as const,
          resourceType: spec.resourceType,
          resourceId: spec.resourceId(p),
        };
        if (!(await markProcessed(tx, msg.messageId))) {
          await recordCommandResult(tx, result);
          return;
        }
        const ctx = { tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
        const h: HandlerCtx = {
          tx,
          ...ctx,
          audit: (a) => writeAudit(tx, ctx, a),
          emit: (t, payload) =>
            enqueue(tx, {
              topic: t,
              eventType: t,
              tenantId: msg.tenantId,
              actorId: msg.actorId,
              correlationId: msg.correlationId,
              payload: { ...payload, tenantId: msg.tenantId },
            }),
        };
        await spec.handle(h, p);
        await recordCommandResult(tx, result);
      });
      log.info({ topic }, "smarttransfer command applied");
    }),
    { onOutcome: recordOutcome },
  );
}
