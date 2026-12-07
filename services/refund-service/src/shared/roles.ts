/**
 * DEF-08: refund role model. Approval and money movement are separate duties,
 * held by separate roles (plus super_admin, which is still bound by the
 * distinct-actor checks in modules/reconciliation/sod.ts).
 *
 *   refund_user      raise / submit / withdraw requests
 *   refund_approver  decide requests: review, approve, reject, return  (APPROVER stage)
 *   refund_admin     move money: initiate / complete / fail / reconcile / reverse
 *                    disbursements                                     (DISBURSER stage)
 *
 * Read access to the approval trail and disbursements is shared by both staff roles.
 */
export const REFUND_ROLES = ["refund_user", "refund_admin", "refund_approver", "super_admin"];
export const APPROVER_ROLES = ["refund_approver", "super_admin"];
export const DISBURSER_ROLES = ["refund_admin", "super_admin"];
export const STAFF_READ_ROLES = ["refund_admin", "refund_approver", "super_admin"];
