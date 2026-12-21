#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// redrive-dlq.mjs — H6: move dead-lettered messages from ONE DLQ back to its source queue.
//
//   node scripts/ops/redrive-dlq.mjs --queue <dlq-name-or-url>                 # DRY RUN (default)
//   node scripts/ops/redrive-dlq.mjs --queue <dlq-name-or-url> --apply         # really move
//
// Options:
//   --queue Q       required. DLQ name (`topic__svc-dlq`) or URL. One queue per run, never "all".
//   --source S      source queue name; default = DLQ name minus `-dlq` (bus.ts naming contract). Must already exist.
//   --max N         bounded batch: move at most N messages (default 100, hard cap 10000).
//   --sample N      dry-run only: peek up to N messages (<=10) and show their recorded failure reason.
//                   NOTE a peek is a ReceiveMessage (visibility 0): it leaves the message in place but
//                   bumps its ApproximateReceiveCount.
//   --apply         actually move. Without it nothing is received-for-processing, sent or deleted.
//   SQS_ENDPOINT_URL | AWS_ENDPOINT_URL  broker endpoint, exactly as the platform bus resolves it.
//
// Safety properties:
//   - dry-run by default; the source queue must exist (never created) and must differ from the DLQ.
//   - per message: SEND to the source first, DELETE from the DLQ only after the send succeeded. A failed
//     send leaves the message in the DLQ (counted `failed`). A crash between send and delete can duplicate
//     that one message (at-least-once); consumers dedupe on the envelope messageId.
//   - within a run an envelope messageId is sent once; a second copy in the DLQ is deleted as `deduped`.
//   - a body that is not a JSON envelope with a messageId is NOT moved (`skippedInvalid`, stays in the DLQ).
//   - failure metadata (dlqLastError/dlqReason/originTopic) is stripped from the redriven copy, and
//     `redrivenFromDlq` is added for audit. FIFO sources get MessageGroupId (tenantId) + dedup id (messageId).
//   - re-running is a no-op once the DLQ is empty. A message that fails again simply dead-letters again
//     after the broker's maxReceiveCount; fix the root cause (e.g. apply the missing migration) BEFORE
//     redriving or you only churn.
//
// Output: one JSON summary line. Exit 0 ok, 1 some message failed to move, 2 usage/broker error.
// ─────────────────────────────────────────────────────────────────────────────
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createSqs, queueNameOf, sourceNameForDlq, queueDepth } from "./lib/sqs-dlq.mjs";

export const DEFAULT_MAX = 100;
export const HARD_MAX = 10_000;
const STRIP_ATTRS = new Set(["dlqLastError", "dlqReason", "originTopic"]);

export function parseArgs(argv) {
  const o = { queue: null, source: null, max: DEFAULT_MAX, sample: 0, apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => argv[++i];
    if (a === "--queue") o.queue = v();
    else if (a === "--source") o.source = v();
    else if (a === "--max") o.max = Number(v());
    else if (a === "--sample") o.sample = Number(v());
    else if (a === "--apply") o.apply = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!o.queue) throw new Error("--queue <dlq name or url> is required");
  if (!Number.isInteger(o.max) || o.max < 1 || o.max > HARD_MAX) throw new Error(`--max must be an integer in 1..${HARD_MAX}`);
  if (!Number.isInteger(o.sample) || o.sample < 0 || o.sample > 10) throw new Error("--sample must be an integer in 0..10");
  const dlqName = queueNameOf(o.queue);
  if (sourceNameForDlq(dlqName) === null) throw new Error(`${dlqName} is not a dead-letter queue (name must end -dlq or -dlq.fifo)`);
  o.dlqName = dlqName;
  o.sourceName = o.source ?? sourceNameForDlq(dlqName);
  if (o.sourceName === dlqName) throw new Error("source and DLQ must differ");
  return o;
}

/** Parse a DLQ body; returns the envelope or null when it is not a JSON object carrying a messageId. */
export function parseEnvelope(body) {
  try {
    const e = JSON.parse(body);
    return e && typeof e === "object" && typeof e.messageId === "string" && e.messageId ? e : null;
  } catch {
    return null;
  }
}

/** Message attributes to carry to the source: originals only, failure metadata stripped, audit tag added. */
export function redriveAttributes(attrs, dlqName) {
  const out = {};
  for (const [k, v] of Object.entries(attrs ?? {})) if (!STRIP_ATTRS.has(k) && v?.DataType) out[k] = { DataType: v.DataType, ...(v.StringValue !== undefined ? { StringValue: v.StringValue } : {}), ...(v.BinaryValue !== undefined ? { BinaryValue: v.BinaryValue } : {}) };
  out.redrivenFromDlq = { DataType: "String", StringValue: dlqName };
  return out;
}

export async function resolveUrl(sdk, client, nameOrUrl) {
  if (/^https?:\/\//.test(nameOrUrl)) return nameOrUrl;
  return (await client.send(new sdk.GetQueueUrlCommand({ QueueName: nameOrUrl }))).QueueUrl;
}

/**
 * Core: returns the summary. `sqs` = {sdk, client}. Pure of process state so tests drive it directly.
 */
export async function redrive(sqs, opts) {
  const { sdk, client } = sqs;
  const summary = { dryRun: !opts.apply, queue: opts.dlqName, source: opts.sourceName, max: opts.max, depthBefore: null, wouldMove: 0, moved: 0, failed: 0, skippedInvalid: 0, deduped: 0, depthAfter: null, sample: [] };
  const dlqUrl = await resolveUrl(sdk, client, opts.queue);
  let sourceUrl;
  try {
    sourceUrl = await resolveUrl(sdk, client, opts.sourceName);
  } catch (err) {
    throw new Error(`source queue ${opts.sourceName} not found (redrive never creates it): ${err.message}`);
  }
  if (sourceUrl === dlqUrl) throw new Error(`source and DLQ resolve to the same queue (${dlqUrl})`);
  const before = await queueDepth(sdk, client, dlqUrl);
  summary.depthBefore = before.total;
  summary.wouldMove = Math.min(before.total, opts.max);

  if (!opts.apply) {
    if (opts.sample > 0) {
      const res = await client.send(new sdk.ReceiveMessageCommand({ QueueUrl: dlqUrl, MaxNumberOfMessages: opts.sample, VisibilityTimeout: 0, MessageAttributeNames: ["All"] }));
      summary.sample = (res.Messages ?? []).map((m) => ({ messageId: parseEnvelope(m.Body ?? "")?.messageId ?? null, lastError: m.MessageAttributes?.dlqLastError?.StringValue ?? null, reason: m.MessageAttributes?.dlqReason?.StringValue ?? null }));
    }
    return summary;
  }

  const fifo = opts.sourceName.endsWith(".fifo");
  // Per-run stamp: a re-redrive inside the 5-min SQS FIFO dedup window must not be silently dropped (then deleted from the DLQ).
  const runStamp = Date.now();
  const seen = new Set();
  let received = 0;
  // Receive budget: max moves plus slack for invalid/deduped/failed rows, so the loop always terminates.
  const receiveBudget = opts.max * 3 + 30;
  let emptyPolls = 0;
  while (summary.moved + summary.deduped < opts.max && received < receiveBudget && emptyPolls < 2) {
    const want = Math.min(10, opts.max - summary.moved - summary.deduped);
    const res = await client.send(new sdk.ReceiveMessageCommand({ QueueUrl: dlqUrl, MaxNumberOfMessages: want, VisibilityTimeout: 120, WaitTimeSeconds: 1, MessageAttributeNames: ["All"] }));
    const msgs = res.Messages ?? [];
    if (msgs.length === 0) {
      emptyPolls++;
      continue;
    }
    emptyPolls = 0;
    received += msgs.length;
    for (const m of msgs) {
      const env = parseEnvelope(m.Body ?? "");
      if (!env) {
        summary.skippedInvalid++; // left in the DLQ; reappears after the visibility timeout
        continue;
      }
      try {
        if (seen.has(env.messageId)) {
          await client.send(new sdk.DeleteMessageCommand({ QueueUrl: dlqUrl, ReceiptHandle: m.ReceiptHandle }));
          summary.deduped++;
          continue;
        }
        await client.send(
          new sdk.SendMessageCommand({
            QueueUrl: sourceUrl,
            MessageBody: m.Body,
            MessageAttributes: redriveAttributes(m.MessageAttributes, opts.dlqName),
            ...(fifo ? { MessageGroupId: String(env.tenantId ?? "default"), MessageDeduplicationId: `${runStamp}:${env.messageId}` } : {}),
          }),
        );
        seen.add(env.messageId);
        await client.send(new sdk.DeleteMessageCommand({ QueueUrl: dlqUrl, ReceiptHandle: m.ReceiptHandle }));
        summary.moved++;
      } catch (err) {
        summary.failed++;
        console.error(JSON.stringify({ level: "error", code: "H6_REDRIVE_MESSAGE_FAILED", queue: opts.dlqName, messageId: env.messageId, msg: String(err.message) }));
      }
    }
  }
  summary.wouldMove = 0;
  summary.depthAfter = (await queueDepth(sdk, client, dlqUrl)).total;
  return summary;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(JSON.stringify({ level: "error", code: "H6_REDRIVE_USAGE", msg: err.message }));
    process.exit(2);
  }
  let summary;
  try {
    summary = await redrive(createSqs(), opts);
  } catch (err) {
    console.error(JSON.stringify({ level: "error", code: "H6_REDRIVE_FATAL", msg: String(err.message) }));
    process.exit(2);
  }
  console.log(JSON.stringify({ level: "info", ...summary }));
  if (summary.failed > 0) process.exit(1);
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch (err) {
    console.error(JSON.stringify({ level: "error", code: "H6_REDRIVE_FATAL", msg: `cannot resolve entrypoint: ${err.message}` }));
    process.exit(2);
  }
})();
if (isMain) {
  main().catch((err) => {
    console.error(JSON.stringify({ level: "error", code: "H6_REDRIVE_FATAL", msg: String(err?.stack || err) }));
    process.exit(2);
  });
}
