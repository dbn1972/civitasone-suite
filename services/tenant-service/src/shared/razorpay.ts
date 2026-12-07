/**
 * Razorpay client for tenant-service plan upgrades (DEF-07).
 *
 * Mirrors billing-service/src/modules/payments/razorpay.ts (same plain-fetch call to POST /v1/orders, same
 * HMAC-SHA256 webhook check, same env names). A service may not import another service, so the ~60 lines
 * are repeated here rather than depending on billing-service internals.
 *
 * Env (owner-gated, NEVER defaulted): RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET (create order),
 * RAZORPAY_WEBHOOK_SECRET (verify the webhook). Any unset var fails CLOSED with a 503.
 */
import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { HttpError } from "./context.js";

const BASE_URL = process.env.RAZORPAY_BASE_URL ?? "https://api.razorpay.com/v1";

export interface RazorpayOrder { id: string; amount: number | string; currency: string; receipt: string; status: string }

export function notConfigured(envName: string): HttpError {
  return new HttpError(503, "PAYMENT_GATEWAY_NOT_CONFIGURED", `${envName} is not set`);
}

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw notConfigured(name);
  return v;
}

/** Create a REAL Razorpay order. `amountPaise` is a bigint end to end, serialised as an exact integer literal. */
export async function createOrder(amountPaise: bigint, currency: string, receipt: string, notes: Record<string, string>): Promise<RazorpayOrder> {
  if (amountPaise <= 0n) throw new Error("Razorpay createOrder amount must be positive");
  const auth = `Basic ${Buffer.from(`${env("RAZORPAY_KEY_ID")}:${env("RAZORPAY_KEY_SECRET")}`).toString("base64")}`;
  const SENTINEL = "__AMOUNT_PAISE__";
  const body = JSON.stringify({ amount: SENTINEL, currency, receipt, notes }).replace(`"${SENTINEL}"`, amountPaise.toString());
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/orders`, {
      method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" }, body,
      signal: AbortSignal.timeout(Number(process.env.PAYMENT_TIMEOUT_MS ?? "10000")),
    });
  } catch {
    throw new HttpError(502, "PAYMENT_GATEWAY_UNAVAILABLE", "could not reach the payment gateway");
  }
  if (!res.ok) throw new HttpError(502, "PAYMENT_GATEWAY_ERROR", `payment gateway rejected the order (${res.status})`);
  const order = (await res.json()) as RazorpayOrder;
  if (!order || typeof order.id !== "string" || !order.id) throw new HttpError(502, "PAYMENT_GATEWAY_ERROR", "payment gateway returned no order id");
  return order;
}

/** HMAC-SHA256(rawBody, RAZORPAY_WEBHOOK_SECRET) === X-Razorpay-Signature. Throws 503 when the secret is unset (fail closed). */
export function verifyWebhookSignature(rawBody: string, signature: string): boolean {
  const expected = createHmac("sha256", env("RAZORPAY_WEBHOOK_SECRET")).update(rawBody).digest("hex");
  const a = Buffer.from(expected); const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Deterministic UUID-shaped queue messageId for a signed (provider, event identity) so a replayed webhook is a consumer no-op. */
export function providerEventMessageId(provider: string, ...parts: Array<string | undefined>): string {
  const h = createHash("sha256").update([provider, ...parts.map((x) => x ?? "")].join("\u0000")).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
