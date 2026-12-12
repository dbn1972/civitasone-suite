/**
 * DEF-77 (G-08): pure helpers for provider delivery receipts.
 *
 * `deliveries.status = 'delivered'` has historically meant only "the provider accepted the message". A
 * receipt is the provider's later word on what actually happened (Twilio MessageStatus, Meta statuses[],
 * SES delivery/bounce notifications). Providers use different vocabularies, so each is normalised to one of
 * four outcomes and then folded into the delivery's status monotonically.
 */
export type ReceiptStatus = "sent" | "delivered" | "read" | "failed";

const PROVIDER_STATUS_MAP: Record<string, ReceiptStatus> = {
  // accepted / in flight
  queued: "sent", accepted: "sent", sending: "sent", sent: "sent", submitted: "sent",
  // delivered to the handset / mailbox
  delivered: "delivered", delivery: "delivered",
  // opened / read
  read: "read", seen: "read", opened: "read",
  // terminal failures
  failed: "failed", undelivered: "failed", rejected: "failed", bounced: "failed", bounce: "failed",
  expired: "failed", error: "failed", dropped: "failed",
};

export function normalizeProviderStatus(raw: string): ReceiptStatus | null {
  return PROVIDER_STATUS_MAP[raw.trim().toLowerCase()] ?? null;
}

// Delivery statuses a receipt may advance. Anything else (skipped, bounced, ...) is terminal and left alone.
const RANK: Record<string, number> = { queued: 0, sending: 1, sent: 2, delivered: 3, read: 4 };

/**
 * The delivery status after applying a receipt, or null when the delivery must not change:
 *  - a receipt never downgrades (a late `sent` after `delivered`, a duplicate `delivered`),
 *  - `failed` overrides anything non-terminal EXCEPT `read` (a message that was read was delivered),
 *    which is the point of receipts: the provider accepted it, then reported it undeliverable.
 */
export function nextDeliveryStatus(current: string, receipt: ReceiptStatus): string | null {
  if (!(current in RANK) && current !== "failed") return null; // skipped / bounced / ... : terminal, keep
  if (receipt === "failed") return current === "read" || current === "failed" ? null : "failed";
  if (current === "failed") return null;
  const cur = RANK[current] ?? 0;
  return RANK[receipt]! > cur ? receipt : null;
}
