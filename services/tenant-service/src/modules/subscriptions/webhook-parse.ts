/**
 * Extract the facts a plan-upgrade confirmation needs from a (signature-verified) Razorpay webhook body.
 * Returns null for anything that is not a CAPTURED payment against an order we tagged with our tenant id
 * (the tenant comes from the order `notes` we set at creation; the payload is HMAC-signed so it cannot be forged).
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" ? (v as Record<string, unknown>) : undefined);

export interface UpgradePaymentEvent { event: string; tenantId: string; orderId: string; paymentId: string; amountMinor: string; currency: string }

export function parseUpgradePayment(body: unknown): UpgradePaymentEvent | null {
  const root = rec(body);
  const event = root?.["event"];
  if (event !== "payment.captured" && event !== "order.paid") return null;
  const inner = rec(root?.["payload"]);
  const payment = rec(rec(inner?.["payment"])?.["entity"]);
  const order = rec(rec(inner?.["order"])?.["entity"]);
  if (!payment || payment["status"] !== "captured") return null;
  const orderId = payment["order_id"] ?? order?.["id"];
  const paymentId = payment["id"];
  const amount = payment["amount"];
  const currency = payment["currency"];
  const notes = rec(payment["notes"]) ?? rec(order?.["notes"]);
  const tenantId = notes?.["tenantId"];
  if (notes?.["purpose"] !== "plan_upgrade") return null;
  if (typeof orderId !== "string" || typeof paymentId !== "string" || typeof currency !== "string") return null;
  if (typeof amount !== "number" && typeof amount !== "string") return null;
  if (!/^[0-9]+$/.test(String(amount))) return null;
  if (typeof tenantId !== "string" || !UUID_RE.test(tenantId)) return null;
  return { event, tenantId, orderId, paymentId, amountMinor: String(amount), currency };
}
