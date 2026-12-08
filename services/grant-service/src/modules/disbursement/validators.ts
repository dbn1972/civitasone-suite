import { z } from "zod";

export const createInstallmentsBody = z.object({
  installments: z.array(z.object({
    installmentNo: z.number().int().positive(),
    amountMinor:   z.number().int().positive(),
    condition:     z.string().optional(),
    dueDate:       z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })).min(1),
  currency: z.string().length(3).default("INR"),
});
export type CreateInstallmentsBody = z.infer<typeof createInstallmentsBody>;

const BANK_REF_RE = /^(grant_bank_accounts:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const disburseBody = z.object({
  mode:               z.enum(["PFMS", "DBT", "cheque", "RTGS"]).default("PFMS"),
  // GAP-GRANTS-DETAIL-03: an OPAQUE payee bank-account ref ("grant_bank_accounts:UUID")
  // resolved server-side from the grantee master — NOT a free-text clerk reason.
  // The UI must never put the audit reason here (it would corrupt the PFMS payee
  // reference); it sends `reason` instead (below).
  // Format-validated: an optional "grant_bank_accounts:" prefix + a UUID. Free text is rejected.
  beneficiaryBankRef: z.string().trim().regex(BANK_REF_RE, "beneficiaryBankRef must be a grant bank account reference (grant_bank_accounts:<uuid>)").optional(),
  // GAP-GRANTS-DETAIL-03: the maker's sanction/approval reference or reason for
  // this release, recorded in the audit trail. Distinct from beneficiaryBankRef;
  // never used as the PFMS payee reference.
  reason:             z.string().trim().min(3).max(500).optional(),
  // R14: when true, the disbursement is created and held in `pending_approval`
  // WITHOUT paying; the eOffice approval emits the single EFT (approval before
  // payment). Default false preserves the legacy immediate-pay behaviour.
  requireApproval:    z.boolean().optional().default(false),
  // DEF-26: an optional rail reference already known at release (e.g. the cheque number). Never invented server-side:
  // DBT/RTGS UTRs and PFMS transaction ids arrive later (finance.payment.made / grant.pfms.reconcile).
  railReference:      z.string().trim().min(6).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]*$/, "railReference must be a bank/PFMS reference").optional(),
});
export type DisburseBody = z.infer<typeof disburseBody>;

export const pfmsReconcileBody = z.object({
  records: z.array(z.object({
    pfmsTxnId:   z.string().min(1),
    status:      z.enum(["completed", "failed"]),
    rawResponse: z.string().optional(),
    // DEF-26: required (and checked) before a "completed" record marks the disbursement paid.
    railReference: z.string().trim().min(6).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]*$/).optional(),
  })).min(1),
});
export type PfmsReconcileBody = z.infer<typeof pfmsReconcileBody>;

export const idParam    = z.object({ id: z.string().uuid() });
export const appIdQuery = z.object({ appId: z.string().uuid().optional() });
