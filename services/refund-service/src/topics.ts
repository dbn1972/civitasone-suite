export const COMMANDS = {
  // requests
  createRequest: "refund.request.create",
  submitRequest: "refund.request.submit",
  withdrawRequest: "refund.request.withdraw",

  // processing
  reviewRequest: "refund.request.review",
  approveRequest: "refund.approval.approve",
  rejectRequest: "refund.approval.reject",
  returnRequest: "refund.approval.return",

  // reconciliation
  initiateDisbursement: "refund.disbursement.initiate",
  completeDisbursement: "refund.disbursement.complete",
  failDisbursement: "refund.disbursement.fail",
  reconcile: "refund.reconciliation.reconcile",
  reverseDisbursement: "refund.disbursement.reverse",
} as const;

export const EVENTS = {
  // requests
  requestCreated: "refund.request.created",
  requestSubmitted: "refund.request.submitted",
  requestWithdrawn: "refund.request.withdrawn",

  // processing
  requestReviewed: "refund.request.reviewed",
  requestApproved: "refund.approval.approved",
  requestRejected: "refund.approval.rejected",
  requestReturned: "refund.approval.returned",

  // reconciliation
  disbursementInitiated: "refund.disbursement.initiated",
  disbursementCompleted: "refund.disbursement.completed",
  disbursementFailed: "refund.disbursement.failed",
  /** DEF-24: a completed payout was reversed (money returned) -- finance posts the opposite entry. */
  disbursementReversed: "refund.disbursement.reversed",
  reconciled: "refund.reconciliation.reconciled",
} as const;

/**
 * DEF-15: revenue-service's receipt-captured event feeds the local
 * refund.original_payments projection that refund requests are validated
 * against (modules/requests/payment-consumer.ts).
 */
export const CONSUMED_EVENTS = {
  receiptCaptured: "revenue.receipt.captured",
} as const;

export const SERVICE = "refund";
export const RESOURCE = "request";
