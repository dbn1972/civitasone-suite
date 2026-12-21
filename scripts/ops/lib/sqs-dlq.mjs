// Shared SQS/ElasticMQ helpers for the H6 DLQ tools (dlq-depth-monitor.mjs, redrive-dlq.mjs).
//
// Naming contract (services/queue-service/src/bus.ts getOrCreateDlq): the DLQ of source queue `Q` is
// `Q-dlq` (standard) or `Q-dlq.fifo` (FIFO, from `Q.fifo`). Source -> DLQ is therefore a pure name
// transform and so is its inverse, which is what lets the redrive tool find the source without a
// registry. The broker endpoint follows the bus: SQS_ENDPOINT_URL, else AWS_ENDPOINT_URL, else real AWS.
//
// @aws-sdk/client-sqs is a dependency of services/queue-service only (pnpm does not hoist it), so it is
// resolved from there; SQS_SDK_FROM can point at any directory/package.json that can resolve it.
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../..");

export function loadSqsSdk(env = process.env) {
  const roots = [env.SQS_SDK_FROM, resolve(REPO_ROOT, "services/queue-service/package.json"), resolve(REPO_ROOT, "package.json")].filter(Boolean);
  let lastErr;
  for (const r of roots) {
    try {
      return createRequire(r.endsWith(".json") ? r : resolve(r, "package.json"))("@aws-sdk/client-sqs");
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`cannot resolve @aws-sdk/client-sqs (run pnpm install, or set SQS_SDK_FROM): ${lastErr?.message}`);
}

/** Same endpoint/credential/region resolution as the platform bus, so the tools hit the same broker. */
export function sqsConfig(env = process.env) {
  const endpoint = env.SQS_ENDPOINT_URL || env.AWS_ENDPOINT_URL || undefined;
  return {
    region: env.AWS_DEFAULT_REGION ?? "ap-south-1",
    ...(endpoint ? { endpoint } : {}),
    credentials: {
      accessKeyId: env.AWS_ACCESS_KEY_ID ?? "test",
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY ?? "test",
    },
  };
}

export function createSqs(env = process.env) {
  const sdk = loadSqsSdk(env);
  return { sdk, client: new sdk.SQSClient(sqsConfig(env)), endpoint: sqsConfig(env).endpoint ?? "(aws default)" };
}

export const queueNameOf = (url) => url.split("/").pop() ?? "";
export const isDlqName = (name) => name.endsWith("-dlq") || name.endsWith("-dlq.fifo");

/** `x__svc-dlq` -> `x__svc`; `x__svc-dlq.fifo` -> `x__svc.fifo`; null if not a DLQ name. */
export function sourceNameForDlq(dlqName) {
  if (dlqName.endsWith("-dlq.fifo")) return `${dlqName.slice(0, -"-dlq.fifo".length)}.fifo`;
  if (dlqName.endsWith("-dlq")) return dlqName.slice(0, -"-dlq".length);
  return null;
}

/** Service owning the queue: `topic__svc[-dlq][.fifo]` -> `svc` (best effort, label only). */
export function serviceOfQueue(name) {
  const m = name.match(/__([^.]+?)(?:-dlq)?(?:\.fifo)?$/);
  return m ? m[1] : "unknown";
}

export async function listQueueUrls(sdk, client, prefix) {
  const urls = [];
  let token;
  do {
    const res = await client.send(new sdk.ListQueuesCommand({ ...(prefix ? { QueueNamePrefix: prefix } : {}), MaxResults: 1000, ...(token ? { NextToken: token } : {}) }));
    urls.push(...(res.QueueUrls ?? []));
    token = res.NextToken;
  } while (token);
  return urls;
}

/** visible + in-flight + delayed: a message being retried is still a dead letter, not a healthy one. */
export async function queueDepth(sdk, client, url) {
  const res = await client.send(
    new sdk.GetQueueAttributesCommand({
      QueueUrl: url,
      AttributeNames: ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible", "ApproximateNumberOfMessagesDelayed"],
    }),
  );
  const a = res.Attributes ?? {};
  const n = (k) => Number(a[k] ?? 0) || 0;
  return { visible: n("ApproximateNumberOfMessages"), inFlight: n("ApproximateNumberOfMessagesNotVisible"), delayed: n("ApproximateNumberOfMessagesDelayed"), total: n("ApproximateNumberOfMessages") + n("ApproximateNumberOfMessagesNotVisible") + n("ApproximateNumberOfMessagesDelayed") };
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx], idx);
      }
    }),
  );
  return out;
}
