/** Topic + event names owned by tenant-service. {service}.{entity}.{action} */
export const COMMANDS = {
  // ── tenant ─────────────────────────────────────────────────────────
  createTenant: "tenant.tenant.create",
  updateTenant: "tenant.tenant.update",
  suspendTenant: "tenant.tenant.suspend",
  onboardTenant: "tenant.tenant.onboard",
  setIsolation: "tenant.tenant.set_isolation",
  // ── plans ──────────────────────────────────────────────────────────
  planCreate: "tenant.plan.create",
  planUpdate: "tenant.plan.update",
  /** M6: add an effective-dated price for a plan or an add-on module. */
  planPriceSet: "tenant.plan.price_set",
  // ── subscriptions ──────────────────────────────────────────────────
  subscriptionCreate: "tenant.subscription.create",
  subscriptionUpgrade: "tenant.subscription.upgrade",
  subscriptionCancel: "tenant.subscription.cancel",
  subscriptionRenew: "tenant.subscription.renew",
  subscriptionSuspend: "tenant.subscription.suspend",
  // ── self-service subscription ──────────────────────────────────────────
  subscriptionUpgradeInitiate: "tenant.subscription.upgrade_initiate",
  /** DEF-07: a signature-verified gateway payment confirmation for a pending upgrade order; the ONLY path that activates an upgrade. */
  subscriptionUpgradeConfirm: "tenant.subscription.upgrade_confirm",
  subscriptionDowngrade: "tenant.subscription.downgrade",
  /** Owner decision #24: the tenant ASKS for a downgrade; platform billing decides. */
  subscriptionDowngradeRequest: "tenant.subscription.downgrade_request",
  subscriptionDowngradeDecision: "tenant.subscription.downgrade_decision",
  /** F8: the sweeper asks for one approved, due downgrade to be applied at period end. */
  subscriptionDowngradeApply: "tenant.subscription.downgrade_apply",
  subscriptionCancelSelf: "tenant.subscription.cancel_self",
  // ── quotas ─────────────────────────────────────────────────────────
  quotaSet: "tenant.quota.set",
  quotaIncrement: "tenant.quota.increment",
  tenantQuotaUpsert: "tenant.tenant_quota.upsert",
  // ── settings ───────────────────────────────────────────────────────
  settingUpsert: "tenant.setting.upsert",
  settingDelete: "tenant.setting.delete",
  // ── tenant config (modules / feature flags / billing) ───────────────
  /** DEF-55: queue-first write of tenant_configs; the consumer is the only DB writer and emits the audit event. */
  tenantConfigPatch: "tenant.config.patch",
} as const;

export const EVENTS = {
  // ── tenant ─────────────────────────────────────────────────────────
  tenantCreated: "tenant.tenant.created",
  tenantUpdated: "tenant.tenant.updated",
  tenantSuspended: "tenant.tenant.suspended",
  /** Tenant fully deleted — consumed by ml-service (and others) for data purge. */
  tenantDeleted: "tenant.deleted",
  tenantOnboarded: "tenant.tenant.onboarded",
  tenantIsolationChanged: "tenant.tenant.isolation_changed",
  // ── plans ──────────────────────────────────────────────────────────
  planCreated: "tenant.plan.created",
  planUpdated: "tenant.plan.updated",
  planPriceRecorded: "tenant.plan.price_recorded",
  // ── subscriptions ──────────────────────────────────────────────────
  subscriptionCreated: "tenant.subscription.created",
  subscriptionUpgraded: "tenant.subscription.upgraded",
  subscriptionCancelled: "tenant.subscription.cancelled",
  subscriptionRenewed: "tenant.subscription.renewed",
  subscriptionSuspended: "tenant.subscription.suspended",
  // ── self-service subscription ──────────────────────────────────────────
  subscriptionUpgradeInitiated: "tenant.subscription.upgrade_initiated",
  /** DEF-07: payment confirmed but the subscription could not take the plan (cancelled) -- needs a manual refund/review. */
  subscriptionUpgradePaidUnapplied: "tenant.subscription.upgrade_paid_unapplied",
  /** DEF-07: a captured plan_upgrade payment with NO matching upgrade row -- money received without service; manual refund. */
  subscriptionUpgradeOrphanPayment: "tenant.subscription.upgrade_orphan_payment",
  subscriptionDowngraded: "tenant.subscription.downgraded",
  subscriptionDowngradeRequested: "tenant.subscription.downgrade_requested",
  subscriptionDowngradeRejected: "tenant.subscription.downgrade_rejected",
  subscriptionCancelledSelf: "tenant.subscription.cancelled_self",
  // ── quotas ─────────────────────────────────────────────────────────
  quotaSet: "tenant.quota.set_done",
  quotaIncremented: "tenant.quota.incremented",
  // ── settings ───────────────────────────────────────────────────────
  settingUpserted: "tenant.setting.upserted",
  settingDeleted: "tenant.setting.deleted",
} as const;

export const SERVICE = "tenant";
export const RESOURCE = "tenant";
