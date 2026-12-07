/** Raw-body capture for PUBLIC gateway webhooks: the HMAC is computed over the exact received bytes (same as billing-service). */
import { Readable } from "node:stream";
import type { FastifyReply, FastifyRequest } from "fastify";
import { HttpError } from "./context.js";

export const WEBHOOK_MAX_BODY_BYTES = 1_048_576;
export type RawBodyRequest = FastifyRequest & { rawBody?: string };

export async function captureRawBody(req: FastifyRequest, _reply: FastifyReply, payload: NodeJS.ReadableStream): Promise<NodeJS.ReadableStream> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of payload) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    total += buf.length;
    if (total > WEBHOOK_MAX_BODY_BYTES) {
      (payload as { destroy?: () => void }).destroy?.();
      throw new HttpError(413, "PAYLOAD_TOO_LARGE", "webhook body too large");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks);
  (req as RawBodyRequest).rawBody = raw.toString("utf8");
  const replay = new Readable({ read() {} });
  replay.push(raw);
  replay.push(null);
  return replay;
}
