/**
 * H6 — DLQ depth alarm + redrive tool.
 *
 * Unit tests always run. The broker tests need a THROWAWAY SQS-compatible broker and only run when
 * DLQ_TEST_SQS_ENDPOINT is set, e.g.
 *   docker run -d --name h6-test-elasticmq -p 127.0.0.1:19324:9324 softwaremill/elasticmq-native:1.7.1
 *   DLQ_TEST_SQS_ENDPOINT=http://127.0.0.1:19324 pnpm vitest run tests/ops/h6-dlq-alarm-redrive.test.ts
 * They refuse the live pilot's ElasticMQ port (9324) and only touch queues under a random per-run prefix.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-ignore plain .mjs module
import { evaluate, buildAlertmanagerPayload, buildBlindPayload, parseArgs as monitorArgs, FAILURE_CODE } from "../../scripts/ops/dlq-depth-monitor.mjs";
// @ts-ignore plain .mjs module
import { parseArgs as redriveArgs, parseEnvelope, redriveAttributes, redrive } from "../../scripts/ops/redrive-dlq.mjs";
// @ts-ignore plain .mjs module
import { sourceNameForDlq, isDlqName, serviceOfQueue, createSqs } from "../../scripts/ops/lib/sqs-dlq.mjs";

const MONITOR = resolve(__dirname, "../../scripts/ops/dlq-depth-monitor.mjs");
const REDRIVE = resolve(__dirname, "../../scripts/ops/redrive-dlq.mjs");

describe("H6 DLQ naming + evaluation (unit)", () => {
  it("maps a DLQ name back to its source (standard and FIFO) and rejects non-DLQ names", async () => {
    expect(sourceNameForDlq("citizen-grievance-sla_check__citizen-service-dlq")).toBe("citizen-grievance-sla_check__citizen-service");
    expect(sourceNameForDlq("a__svc-dlq.fifo")).toBe("a__svc.fifo");
    expect(sourceNameForDlq("a__svc")).toBeNull();
    expect(isDlqName("a__svc-dlq")).toBe(true);
    expect(isDlqName("a__svc-dlq.fifo")).toBe(true);
    expect(isDlqName("a__svc")).toBe(false);
    expect(serviceOfQueue("notification-send__notification-service-dlq")).toBe("notification-service");
  });

  it("alarms at and above the threshold only, deepest first, with a critical tier", async () => {
    const d = (name: string, total: number) => ({ name, total, visible: total, inFlight: 0, delayed: 0 });
    const out = evaluate([d("a__s-dlq", 9), d("b__s-dlq", 10), d("c__s-dlq", 100), d("e__s-dlq", 0)], { threshold: 10, critical: 100 });
    expect(out.map((b: { name: string }) => b.name)).toEqual(["c__s-dlq", "b__s-dlq"]);
    expect(out.map((b: { severity: string }) => b.severity)).toEqual(["critical", "warning"]);
  });

  it("builds Alertmanager alerts carrying queue, severity, code and an auto-resolve endsAt", async () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const [a] = buildAlertmanagerPayload([{ name: "x__s-dlq", service: "s", severity: "critical", total: 120, visible: 100, inFlight: 20, delayed: 0 }], now);
    expect(a.labels).toMatchObject({ alertname: "DlqDepthExceeded", severity: "critical", queue: "x__s-dlq", service: "s" });
    expect(a.annotations.code).toBe(FAILURE_CODE);
    expect(Date.parse(a.endsAt)).toBeGreaterThan(Date.parse(a.startsAt));
    expect(buildBlindPayload("boom", now)[0].labels.alertname).toBe("DlqMonitorBlind");
  });

  it("validates monitor and redrive arguments", async () => {
    expect(() => monitorArgs(["--threshold", "0"], {})).toThrow();
    expect(() => monitorArgs(["--threshold", "50", "--critical", "10"], {})).toThrow();
    expect(() => monitorArgs(["--bogus"], {})).toThrow();
    expect(monitorArgs([], { DLQ_DEPTH_THRESHOLD: "7" }).threshold).toBe(7);
    expect(() => redriveArgs([])).toThrow(/--queue/);
    expect(() => redriveArgs(["--queue", "a__s"])).toThrow(/not a dead-letter/);
    expect(() => redriveArgs(["--queue", "a__s-dlq", "--max", "0"])).toThrow();
    expect(() => redriveArgs(["--queue", "a__s-dlq", "--max", "10001"])).toThrow();
    const ok = redriveArgs(["--queue", "http://h:9/000000000000/a__s-dlq"]);
    expect(ok).toMatchObject({ apply: false, max: 100, dlqName: "a__s-dlq", sourceName: "a__s" });
  });

  it("only moves JSON envelopes with a messageId; strips failure metadata and tags the audit trail", async () => {
    expect(parseEnvelope('{"messageId":"m1","type":"t"}')?.messageId).toBe("m1");
    expect(parseEnvelope("not json")).toBeNull();
    expect(parseEnvelope('{"type":"t"}')).toBeNull();
    const attrs = redriveAttributes(
      {
        messageId: { DataType: "String", StringValue: "m1" },
        dlqLastError: { DataType: "String", StringValue: "boom" },
        dlqReason: { DataType: "String", StringValue: "x" },
        originTopic: { DataType: "String", StringValue: "t" },
      },
      "t__s-dlq",
    );
    expect(Object.keys(attrs).sort()).toEqual(["messageId", "redrivenFromDlq"]);
    expect(attrs.redrivenFromDlq.StringValue).toBe("t__s-dlq");
  });
});

const ENDPOINT = process.env.DLQ_TEST_SQS_ENDPOINT;
if (ENDPOINT && new URL(ENDPOINT).port === "9324") throw new Error("refusing to run H6 broker tests against port 9324 (live pilot ElasticMQ); use a throwaway broker");

// FLAKY-SKIP: needs a throwaway SQS broker (DLQ_TEST_SQS_ENDPOINT), not provisioned in ci.yml; run locally per header (expires: 2027-03-15)
describe.skipIf(!ENDPOINT)("H6 DLQ monitor + redrive against a throwaway broker", () => {
  const P = `h6t${randomBytes(3).toString("hex")}`;
  const SRC = `${P}-grievance__svc`;
  const DLQ = `${SRC}-dlq`;
  const BIG_DLQ = `${P}-big__svc-dlq`;
  const FSRC = `${P}-ordered__svc.fifo`;
  const FDLQ = `${P}-ordered__svc-dlq.fifo`;
  const created: string[] = [];
  let sqs: { sdk: any; client: any };
  let dir: string;
  const url = (n: string) => `${ENDPOINT}/000000000000/${n}`;

  const env = (extra: Record<string, string> = {}) => ({ PATH: process.env.PATH ?? "", SQS_ENDPOINT_URL: ENDPOINT!, DLQ_STATUS_FILE: join(dir, "status.json"), ...extra });
  const envelope = (i: number) => JSON.stringify({ messageId: `msg-${P}-${i}`, type: "citizen.grievance.sla_check", tenantId: "t1", payload: { grievanceId: `g${i}` } });
  const send = (q: string, body: string, attrs: Record<string, string> = {}, fifo = false) =>
    sqs.client.send(
      new sqs.sdk.SendMessageCommand({
        QueueUrl: url(q),
        MessageBody: body,
        MessageAttributes: Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, { DataType: "String", StringValue: v }])),
        ...(fifo ? { MessageGroupId: "t1", MessageDeduplicationId: `${Math.random()}` } : {}),
      }),
    );
  const mk = async (name: string) => {
    await sqs.client.send(new sqs.sdk.CreateQueueCommand({ QueueName: name, ...(name.endsWith(".fifo") ? { Attributes: { FifoQueue: "true" } } : {}) }));
    created.push(name);
  };
  const depth = async (q: string) => {
    const r = await sqs.client.send(new sqs.sdk.GetQueueAttributesCommand({ QueueUrl: url(q), AttributeNames: ["All"] }));
    const a = r.Attributes ?? {};
    return Number(a.ApproximateNumberOfMessages) + Number(a.ApproximateNumberOfMessagesNotVisible);
  };
  // Async (never spawnSync): the fake Alertmanager lives in THIS event loop and must keep serving while the CLI runs.
  const cli = (script: string, args: string[], e = env()): Promise<{ status: number | null; stdout: string; stderr: string }> =>
    new Promise((res) => {
      const c = spawn(process.execPath, [script, ...args], { env: e });
      let stdout = "";
      let stderr = "";
      c.stdout.on("data", (d) => (stdout += d));
      c.stderr.on("data", (d) => (stderr += d));
      c.on("close", (status) => res({ status, stdout, stderr }));
    });

  // Capture what the monitor POSTs to a fake Alertmanager.
  let posts: unknown[] = [];
  let amServer: http.Server;
  let amUrl = "";

  beforeAll(async () => {
    sqs = createSqs({ SQS_ENDPOINT_URL: ENDPOINT });
    dir = mkdtempSync(join(tmpdir(), "h6-"));
    for (const n of [SRC, DLQ, BIG_DLQ, FSRC, FDLQ]) await mk(n);
    amServer = http.createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        posts.push({ path: req.url, body: JSON.parse(b) });
        res.writeHead(200).end("{}");
      });
    });
    await new Promise<void>((r) => amServer.listen(0, "127.0.0.1", r));
    amUrl = `http://127.0.0.1:${(amServer.address() as any).port}`;
  });

  afterAll(async () => {
    amServer?.close();
    for (const n of created) await sqs.client.send(new sqs.sdk.DeleteQueueCommand({ QueueUrl: url(n) })).catch(() => {});
  });

  it("monitor: quiet below threshold (exit 0, no alert), alarms at threshold (exit 1, alert posted)", async () => {
    for (let i = 0; i < 4; i++) await send(DLQ, envelope(i), { dlqLastError: "PostgresError: column does not exist", dlqReason: "max_receive_count_exceeded", originTopic: "citizen.grievance.sla_check" });
    posts = [];
    const quiet = await cli(MONITOR, ["--prefix", P, "--threshold", "5"], env({ ALERTMANAGER_URL: amUrl }));
    expect(quiet.status).toBe(0);
    expect(posts).toHaveLength(0);

    for (let i = 4; i < 5; i++) await send(DLQ, envelope(i), { dlqLastError: "PostgresError: column does not exist" });
    const loud = await cli(MONITOR, ["--prefix", P, "--threshold", "5"], env({ ALERTMANAGER_URL: amUrl }));
    expect(loud.status).toBe(1);
    expect(loud.stderr).toContain(FAILURE_CODE);
    expect(loud.stderr).toContain(DLQ);
    expect(posts).toHaveLength(1);
    const p = posts[0] as { path: string; body: Array<{ labels: Record<string, string> }> };
    expect(p.path).toBe("/api/v2/alerts");
    expect(p.body).toHaveLength(1); // only the breaching queue, not the empty ones
    expect(p.body[0].labels).toMatchObject({ alertname: "DlqDepthExceeded", queue: DLQ, severity: "warning" });
    const status = JSON.parse(readFileSync(join(dir, "status.json"), "utf8"));
    expect(status).toMatchObject({ ok: false, code: FAILURE_CODE, totalDeadLetters: 5 });

    const crit = await cli(MONITOR, ["--prefix", P, "--threshold", "2", "--critical", "5"], env({ ALERTMANAGER_URL: amUrl }));
    expect(crit.status).toBe(1);
    expect((posts[1] as any).body[0].labels.severity).toBe("critical");
  });

  it("monitor: no channel configured is reported loudly (H6_ALERT_NOT_SENT), and an unreachable broker exits 2", async () => {
    const r = await cli(MONITOR, ["--prefix", P, "--threshold", "5"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("H6_ALERT_NOT_SENT");
    const blind = await cli(MONITOR, ["--prefix", P], env({ SQS_ENDPOINT_URL: "http://127.0.0.1:1" }));
    expect(blind.status).toBe(2);
    expect(blind.stderr).toContain("H6_DLQ_MONITOR_CANNOT_ENUMERATE");
  });

  it("redrive: dry run is the default and changes nothing", async () => {
    const r = await cli(REDRIVE, ["--queue", DLQ, "--sample", "2"]);
    expect(r.status).toBe(0);
    const s = JSON.parse(r.stdout);
    expect(s).toMatchObject({ dryRun: true, queue: DLQ, source: SRC, depthBefore: 5, wouldMove: 5, moved: 0 });
    expect(s.sample[0].lastError).toContain("column");
  });

  it("redrive: --apply moves a bounded batch back to the source, reprocessable, failure metadata stripped", async () => {
    // peek in dry run bumped receive counts only; messages must still all be there
    expect(await depth(DLQ)).toBe(5);
    const r = await cli(REDRIVE, ["--queue", DLQ, "--max", "3", "--apply"]);
    expect(r.status).toBe(0);
    const s = JSON.parse(r.stdout);
    expect(s).toMatchObject({ dryRun: false, moved: 3, failed: 0, skippedInvalid: 0 });
    expect(await depth(SRC)).toBe(3);
    expect(await depth(DLQ)).toBe(2);

    // A consumer on the source sees reprocessable messages: intact envelope, no failure metadata.
    const got = await sqs.client.send(new sqs.sdk.ReceiveMessageCommand({ QueueUrl: url(SRC), MaxNumberOfMessages: 10, VisibilityTimeout: 30, MessageAttributeNames: ["All"] }));
    expect(got.Messages).toHaveLength(3);
    for (const m of got.Messages) {
      const env = JSON.parse(m.Body);
      expect(env.type).toBe("citizen.grievance.sla_check");
      expect(env.payload.grievanceId).toMatch(/^g\d$/);
      expect(Object.keys(m.MessageAttributes).sort()).toEqual(["redrivenFromDlq"]);
      expect(m.MessageAttributes.redrivenFromDlq.StringValue).toBe(DLQ);
      await sqs.client.send(new sqs.sdk.DeleteMessageCommand({ QueueUrl: url(SRC), ReceiptHandle: m.ReceiptHandle })); // "processed"
    }
    expect(await depth(SRC)).toBe(0);
  });

  it("redrive: idempotent drain; a second run is a no-op; invalid bodies are left in the DLQ", async () => {
    await send(DLQ, "this is not an envelope");
    const r = await cli(REDRIVE, ["--queue", DLQ, "--apply"]);
    expect(r.status).toBe(0);
    const s = JSON.parse(r.stdout);
    expect(s).toMatchObject({ moved: 2, skippedInvalid: 1, failed: 0 });
    expect(await depth(SRC)).toBe(2);
    expect(await depth(DLQ)).toBe(1); // the invalid one stays (in flight, not lost)

    const again = JSON.parse((await cli(REDRIVE, ["--queue", `${url(DLQ)}`, "--apply", "--max", "5"])).stdout);
    expect(again.moved).toBe(0);
    expect(await depth(SRC)).toBe(2);
  });

  it("redrive: dedupes the same envelope messageId within a run (sent once, extra copy deleted)", async () => {
    const q = `${P}-dup__svc`;
    await mk(q);
    await mk(`${q}-dlq`);
    const body = envelope(99);
    await send(`${q}-dlq`, body);
    await send(`${q}-dlq`, body);
    const s = JSON.parse((await cli(REDRIVE, ["--queue", `${q}-dlq`, "--apply"])).stdout);
    expect(s).toMatchObject({ moved: 1, deduped: 1 });
    expect(await depth(q)).toBe(1);
  });

  it("redrive: refuses a missing source queue (never creates it) with exit 2", async () => {
    const r = await cli(REDRIVE, ["--queue", BIG_DLQ, "--apply"]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("H6_REDRIVE_FATAL");
    expect(r.stderr).toContain("not found");
  });

  it("redrive: FIFO DLQ -> FIFO source keeps ordering metadata valid", async () => {
    await send(FDLQ, envelope(7), {}, true);
    const s = await redrive(sqs, redriveArgs(["--queue", FDLQ, "--apply"]));
    expect(s).toMatchObject({ moved: 1, failed: 0 });
    expect(await depth(FSRC)).toBe(1);
  });

  it("the drained queue stops alarming (end to end: alarm -> redrive -> quiet)", async () => {
    // DLQ now holds only the 1 invalid message (< threshold 5)
    const r = await cli(MONITOR, ["--prefix", P, "--threshold", "5"], env({ ALERTMANAGER_URL: amUrl }));
    expect(r.status).toBe(0);
  });
});

