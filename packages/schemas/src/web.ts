import { z } from "zod";
import { paginatedSchema } from "./common.js";
import { zMoneyMinorString, zMoneyMinorStrict } from "./money.js";

export const auditRowSchema = z.object({
  actor: z.string(),
  action: z.string(),
  resource: z.string(),
  outcome: z.enum(["success", "failure"]),
});

export const metricCardSchema = z.object({
  label: z.string(),
  value: z.string(),
  note: z.string().optional(),
});

export const helpdeskTicketSchema = z.object({
  id: z.string(),
  subject: z.string(),
  priority: z.enum(["Low", "Medium", "High", "Critical"]),
  status: z.enum(["Open", "In Progress", "Resolved", "Closed"]),
  dueDate: z.string().optional(),
  escalatedAt: z.string().optional(),
  slaStatus: z.enum(["within_sla", "at_risk", "breached"]).optional(),
  assignee: z.string().optional(),
  ticketNo: z.string().optional(),
  createdAt: z.string().optional(),
  description: z.string().optional(),
});

export const slaQueueSchema = z.object({
  queue: z.string(),
  targetDisplay: z.string(),
  breachedCount: z.number().int().nonnegative(),
});

export const paymentSummarySchema = z.object({
  // Backend row id (UUID). Optional so partial/legacy payloads still satisfy
  // the schema; the real query (payments/queries.ts's listPayments) always
  // sets it. Without this field, .parse() silently stripped `id` off every
  // response, leaving the frontend's payment-detail link dead even though
  // PaymentsTable.tsx already reads `p.id` to build it.
  id: z.string().optional(),
  referenceId: z.string(),
  beneficiary: z.string(),
  amountDisplay: z.string(),
  // GAP-FINANCE-PAYMENTS-05: exact paise string; optional for legacy payloads.
  amountMinor: z.string().optional(),
  status: z.enum(["Queued", "Released", "Pending Approval", "Failed"]),
});

export const employeeSummarySchema = z.object({
  id: z.string(),
  employeeNo: z.string().optional(),
  name: z.string(),
  department: z.string(),
  employeeType: z.string().optional(),
  status: z.string(),
  // GAP-HR-DIRECTORY-01/04: designation/grade (hrmsDesignations join) and
  // work email (a non-PII-masked column, GAP-HR-DIRECTORY-04's decision) --
  // all optional since not every employee has a resolvable designation or
  // an email on file. No `location`/`extension`: no such column exists yet
  // (see queries.ts's listEmployees doc comment and docs/SECURITY.md).
  designation: z.string().optional(),
  grade: z.string().optional(),
  email: z.string().optional(),
  // GAP-HR-DASHBOARD-04: real column (hrms_employees.date_of_joining, NOT
  // NULL in the DB) -- optional here only because this schema also backs
  // narrower/legacy payload shapes that may omit it.
  dateOfJoining: z.string().optional(),
  // S8 G5: contract/project read-model columns for the directory (present only for tenants that opted in).
  contractEndDate: z.string().optional(),
  contractStatus: z.string().optional(),
  projectCode: z.string().optional(),
  projectName: z.string().optional(),
});

export const leaveRequestSchema = z.object({
  id: z.string(),
  employee: z.string(),
  leaveType: z.string(),
  status: z.enum(["Pending", "Approved", "Rejected"]),
});

export const attendanceSummarySchema = z.object({
  date: z.string(),
  presentCount: z.number().int().nonnegative(),
  absentCount: z.number().int().nonnegative(),
  lateCount: z.number().int().nonnegative(),
});

export const vendorSummarySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string(),
  category: z.string(),
  ratingDisplay: z.string(),
  // D4c #22: scorecard score out of 100 + band; null when the vendor is not scored yet.
  performanceScore: z.number().int().min(0).max(100).nullable().optional(),
  performanceBand: z.enum(["A", "B", "C", "D"]).nullable().optional(),
  gstin: z.string().optional(),
  kycStatus: z.string().optional(),
  kycVerifiedAt: z.string().nullable().optional(),
  // GAP-PROCUREMENT-VENDORS-03/05 + RFQ-NEW-02: these two were emitted by the
  // list query but stripped here (schema.parse drops unknown keys), so the web
  // list could never tell an empanelled vendor from a merely registered one and
  // the RFQ invite list never saw the blacklisted flag.
  vendorType: z.enum(["registered", "empanelled", "blacklisted"]).optional(),
  blacklisted: z.boolean().optional(),
  bankAccount: z.string().optional(),
  ifsc: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  pan: z.string().optional(),
  contactPerson: z.string().optional(),
  address: z.string().optional(),
});

/**
 * UAT-P1A-02: every status procurement-service stores on a PO --
 * po.procurement_pos_status_check (migration 0008: draft, pending, approved,
 * rejected, gem_placed, dispatched, closed, cancelled) plus the GRN-progress
 * states the web derives (partial_grn, fully_received). procurement-service
 * validates GET /v1/procurement/pos against posListResponseSchema, so a value
 * missing here (e.g. 'closed', written by the amendment consumer on PO
 * closure) turned the whole list into 400 VALIDATION_FAILED.
 */
export const PURCHASE_ORDER_STATUSES = [
  "draft",
  "pending",
  "approved",
  "rejected",
  "gem_placed",
  "dispatched",
  "partial_grn",
  "fully_received",
  "closed",
  "cancelled",
] as const;
export const purchaseOrderStatusSchema = z.enum(PURCHASE_ORDER_STATUSES);

export const purchaseOrderSchema = z.object({
  id: z.string(),
  poNo: z.string().optional(),
  vendor: z.string(),
  amountDisplay: z.string(),
  totalMinor: z.string().optional(),
  orderDate: z.string().optional(),
  deliveryDate: z.string().nullable().optional(),
  grnStatus: z.string().optional(),
  status: purchaseOrderStatusSchema,
});

export const approvalSummarySchema = z.object({
  id: z.string(),
  referenceId: z.string(),
  owner: z.string(),
  dueDisplay: z.string(),
  // GAP-PROCUREMENT-APPROVALS-04: optional ISO due timestamp for date-based
  // overdue computation (the UI must not substring-match dueDisplay).
  dueAt: z.string().optional(),
  refType: z.enum(["procurement_indent", "procurement_po"]).optional(),
});

export const tenantUserSchema = z.object({
  name: z.string(),
  role: z.string(),
  status: z.enum(["Active", "Suspended", "Invited"]),
});

export const roleAssignmentSchema = z.object({
  key: z.string(),
  assignedUsers: z.number().int().nonnegative(),
});

export const tenantSettingSchema = z.object({
  name: z.string(),
  // GAP-TENANT-ADMIN-SETTINGS-01: present on GET /v1/admin/tenant/modules?detail=1.
  moduleKey: z.string().optional(),
  moduleName: z.string().optional(),
  enabled: z.boolean().optional(),
  enabledAt: z.string().optional(),
});

export const auditEventApiSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  type: z.string(),
  actor: z.record(z.unknown()),
  target: z.string().nullable(),
  payload: z.record(z.unknown()),
  severity: z.string(),
  occurredAt: z.string(),
});

export const auditEventsListSchema = z.array(auditEventApiSchema);
export const paymentsListSchema = paginatedSchema(paymentSummarySchema);
export const ticketsListSchema = paginatedSchema(helpdeskTicketSchema);
export const employeesListSchema = paginatedSchema(employeeSummarySchema);
export const vendorsListSchema = paginatedSchema(vendorSummarySchema);
export const payrollRunSchema = z.object({
  month: z.string(),
  grossDisplay: z.string(),
  status: z.enum(["In Processing", "Completed", "Failed"]),
});

export const dataListSchema = <T extends z.ZodTypeAny>(item: T) => z.object({ data: z.array(item) });

export const metricsListResponseSchema = dataListSchema(metricCardSchema);
export const slaListResponseSchema = dataListSchema(slaQueueSchema);
export const leaveListResponseSchema = dataListSchema(leaveRequestSchema);
export const payrollRunsResponseSchema = dataListSchema(payrollRunSchema);
export const posListResponseSchema = dataListSchema(purchaseOrderSchema);
export const vendorListResponseSchema = dataListSchema(vendorSummarySchema);
export const approvalsListResponseSchema = dataListSchema(approvalSummarySchema);
export const tenantModulesResponseSchema = dataListSchema(tenantSettingSchema);
export const attendanceSummaryResponseSchema = dataListSchema(attendanceSummarySchema);
export const roleListResponseSchema = z.array(z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  status: z.string(),
  version: z.number().int(),
}));

export const crmContactApiSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  company: z.string().nullable(),
  status: z.string(),
  // LQ-003 classification / segmentation (optional; older services omit them).
  leadStatus: z.string().nullish(),
  temperature: z.string().nullish(),
  priority: z.string().nullish(),
  segment: z.string().nullish(),
  product: z.string().nullish(),
  region: z.string().nullish(),
  expectedValueDisplay: z.string().nullish(),
});

export const crmDealApiSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  stage: z.enum(["Lead", "Proposal", "Negotiation", "Won", "Lost"]),
  valueDisplay: z.string(),
});

export const crmActivityApiSchema = z.object({
  id: z.string().uuid(),
  actorName: z.string(),
  text: z.string(),
  createdAt: z.string(),
});

export const crmAccountApiSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  industry: z.string().nullable(),
  website: z.string().nullable(),
  parentId: z.string().uuid().nullable(),
  contactCount: z.number().int(),
  // F5-01/F5-02: optional owner + last-contact context. Optional so older
  // servers that don't send them still validate.
  ownerId: z.string().uuid().nullable().optional(),
  lastContactAt: z.string().nullable().optional(),
});

// GAP-CRM-ACCOUNTS-DETAIL-01: GET /v1/crm/accounts/:id -- the list row plus the number
// of active sub-accounts below the account (drives the "moves N sub-accounts" confirm).
export const crmAccountDetailApiSchema = crmAccountApiSchema.extend({
  descendantCount: z.number().int().nonnegative().optional(),
});

export const crmAccountHierarchyNodeSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
});

const chatHandoffContextSchema = z.object({
  conversationId: z.string(),
  language: z.string(),
  reasonCode: z.enum(["requested", "low_confidence", "guardrail", "agent_initiated"]),
  note: z.string().nullable(),
  summary: z.object({
    messageCount: z.number().int(),
    userMessages: z.number().int(),
    assistantMessages: z.number().int(),
    systemMessages: z.number().int(),
    totalTokens: z.number().int(),
    lastRole: z.string().nullable(),
  }),
  recentTurns: z.array(z.object({ role: z.string(), content: z.string() })),
});

const chatConversationApiSchema = z.object({
  id: z.string().uuid(),
  channelId: z.string(),
  profileId: z.string().nullable(),
  status: z.string(),
  language: z.string(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  // Handoff fields normalise a missing key to null so a conversation written
  // before the handoff migration still parses instead of blanking the screen,
  // while the parsed value stays non-optional for consumers.
  handedOffAt: z.string().nullish().transform((v) => v ?? null),
  handoffReason: z.string().nullish().transform((v) => v ?? null),
  handoffNote: z.string().nullish().transform((v) => v ?? null),
  handoffQueue: z.string().nullish().transform((v) => v ?? null),
  handoffContext: chatHandoffContextSchema.nullish().transform((v) => v ?? null),
  version: z.number().int(),
});

export const chatConversationsListSchema = z.object({
  data: z.array(chatConversationApiSchema),
});

// GAP-AI-CHAT-DETAIL-03: the single-conversation read (GET /v1/ai/chat/:id)
// returns one conversation under `data`, not an array.
export const chatConversationItemSchema = z.object({
  data: chatConversationApiSchema,
});

// GAP-AI-CHAT-03: the list endpoint reports an accurate `meta.total` (a server
// COUNT), so stat cards can show the true number of conversations rather than
// min(100, n) from one fetched page. Only `meta.total` is needed here.
export const chatConversationsCountSchema = z.object({
  meta: z.object({ total: z.number().int().nonnegative() }),
});

export const chatTranscriptSchema = z.object({
  data: z.array(z.object({
    id: z.string().uuid(),
    conversationId: z.string().uuid(),
    role: z.string(),
    content: z.string(),
    tokens: z.number().nullable(),
    createdAt: z.string(),
  })),
});

/**
 * Citation fields are all optional: the column is jsonb and older rows were
 * written by earlier retrievers, so a strict shape would blank the whole screen
 * over one legacy row.
 */
const copilotCitationApiSchema = z.object({
  // UAT-P1A-03: legacy rows store explicit nulls (e.g. url: null for an
  // internal document); null reads as absent instead of failing the screen.
  id: z.string().nullish().transform((v) => v ?? undefined),
  title: z.string().nullish().transform((v) => v ?? undefined),
  url: z.string().nullish().transform((v) => v ?? undefined),
  score: z.number().nullish().transform((v) => v ?? undefined),
});

const copilotTurnApiSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().nullable(),
  prompt: z.string(),
  response: z.string().nullable(),
  sourceCitations: z.array(copilotCitationApiSchema).nullable(),
  model: z.string().nullable(),
  tokens: z.number().nullable(),
  latencyMs: z.number().nullable(),
  createdAt: z.string(),
  version: z.number().int(),
});

export const copilotTurnsListSchema = z.object({
  data: z.array(copilotTurnApiSchema),
  /** GAP-AI-COPILOT-04: the service sends meta; optional so older snapshots don't break. */
  meta: z.object({
    page: z.number().int().optional(),
    pageSize: z.number().int().optional(),
    total: z.number().int().optional(),
  }).optional(),
});

export const copilotTurnDetailSchema = z.object({
  data: copilotTurnApiSchema.extend({
    latencyBucket: z.enum(["fast", "normal", "slow"]).nullable().optional(),
  }),
});

const healthBandSchema = z.enum(["critical", "at_risk", "healthy", "thriving"]);

export const accountHealthEntryApiSchema = z.object({
  accountId: z.string().uuid(),
  score: z.number(),
  band: healthBandSchema,
  computedAt: z.string(),
});

export const accountHealthWatchlistSchema = z.object({
  data: z.array(accountHealthEntryApiSchema),
});

export const accountHealthBreakdownSchema = z.object({
  data: z.object({
    accountId: z.string().uuid(),
    score: z.number(),
    storedScore: z.number(),
    band: healthBandSchema,
    contributingFactors: z.array(z.object({
      signal: z.string(),
      value: z.number(),
      weight: z.number(),
      contribution: z.number(),
      clamped: z.boolean(),
    })),
    computedAt: z.string(),
    version: z.number().int(),
  }),
});

export const crmForecastStageApiSchema = z.object({
  stageId: z.string().min(1),
  stageName: z.string(),
  probability: z.number(),
  /** bigint paise serialised as a string */
  weightedTotal: z.string(),
});

export const crmForecastSchema = z.object({
  data: z.object({
    /** bigint paise serialised as a string */
    totalForecast: z.string(),
    dealCount: z.number().int(),
    stages: z.array(crmForecastStageApiSchema),
  }),
});

/**
 * Voice-of-Customer aggregate (P2-6). `truncated` is nullish-tolerant so an older
 * service that predates the flag reads as "the window was complete" rather than
 * failing the whole response.
 */
export const crmVocSummarySchema = z.object({
  data: z.object({
    total: z.number().int(),
    byPolarity: z.object({
      positive: z.number().int(),
      neutral: z.number().int(),
      negative: z.number().int(),
    }),
    averageScore: z.number(),
    negativeShare: z.number(),
    topThemes: z.array(z.object({
      theme: z.string(),
      count: z.number().int(),
      negativeCount: z.number().int(),
    })),
    truncated: z.boolean().nullish().transform((v) => v ?? false),
  }),
});

/**
 * Campaign ROI (P1-6). crm-service serialises every money figure as a bigint
 * paise string and ROI as basis points, so the schema keeps them as strings —
 * coercing to number here would reintroduce the float rounding the service
 * deliberately avoids.
 */
const crmCampaignRoiFiguresSchema = z.object({
  costMinor: z.string(),
  revenueMinor: z.string(),
  netMinor: z.string(),
  responses: z.number().int(),
  roiBasisPoints: z.string().nullable(),
  roiPercent: z.string().nullable(),
  costPerResponseMinor: z.string().nullable(),
});

export const crmCampaignRoiSummarySchema = z.object({
  data: z.array(
    crmCampaignRoiFiguresSchema.extend({
      campaignId: z.string(),
      name: z.string().optional(),
      currency: z.string(),
      periods: z.number().int(),
    }),
  ),
  // GAP-CRM-CAMPAIGNS-03: the service reports the full distinct-campaign count
  // in meta.total alongside the (page-limited) data rows, so the UI can tell
  // when the portfolio totals it folds are only a partial (first-page) view.
  meta: z
    .object({
      total: z.number().int().optional(),
      page: z.number().int().optional(),
      pageSize: z.number().int().optional(),
    })
    .optional(),
});

export const crmCampaignRoiSchema = z.object({
  data: crmCampaignRoiFiguresSchema.extend({
    campaignId: z.string(),
    name: z.string().optional(),
    currency: z.string(),
    periods: z.array(
      crmCampaignRoiFiguresSchema.extend({
        periodStart: z.string().nullable(),
        periodEnd: z.string().nullable(),
      }),
    ),
  }),
});

/**
 * CDP golden profile (P1-14). `attributes` is an open bag by design — a tenant
 * decides what it stores on a profile — so it is passed through unvalidated
 * rather than pinned to a shape the service does not enforce either.
 */
const cdpProfileLineageEntrySchema = z.object({
  source: z.string(),
  sourceId: z.string(),
  timestamp: z.string(),
  attributes: z.array(z.string()).optional(),
});

const cdpProfileApiSchema = z.object({
  id: z.string(),
  profileType: z.string(),
  attributes: z.record(z.unknown()).default({}),
  sourceLineage: z.array(cdpProfileLineageEntrySchema).default([]),
  mergedFromIds: z.array(z.string()).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number().int(),
});

export const cdpProfileSchema = z.object({ data: cdpProfileApiSchema });
// GAP-CDP-PROFILES-04: the service reports the full distinct-profile count in
// meta.total alongside the (limit-capped) data rows, so the list can show
// "N of M" instead of presenting a capped page as the whole set. Optional and
// additive — existing callers that read only `data` are unaffected.
export const cdpProfileListSchema = z.object({
  data: z.array(cdpProfileApiSchema),
  meta: z
    .object({
      total: z.number().int().optional(),
      page: z.number().int().optional(),
      pageSize: z.number().int().optional(),
    })
    .optional(),
});

export const cdpIdentityLinkListSchema = z.object({
  data: z.array(z.object({
    id: z.string(),
    profileId: z.string(),
    identifierType: z.string(),
    confidence: z.number(),
    createdAt: z.string(),
  })),
});

export const cdpProfileEventListSchema = z.object({
  data: z.array(z.object({
    id: z.string(),
    profileId: z.string(),
    eventType: z.string(),
    occurredAt: z.string(),
  })),
});

export const crmLeadCaptureFormSchema = z.object({
  data: z.array(z.object({
    id: z.string(),
    tenantId: z.string(),
    formKey: z.string(),
    name: z.string(),
    enabled: z.boolean(),
    requireConsent: z.boolean(),
    allowedOrigins: z.array(z.string()),
    defaultLeadSource: z.string().nullable(),
    campaignId: z.string().nullable(),
    maxPerMinute: z.number().int(),
    version: z.number().int(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })),
});

export const crmControlTowerSchema = z.object({
  data: z.object({
    regions: z.array(z.object({
      region: z.string(),
      dealCount: z.number().int(),
      pipelineMinor: z.string(),
    })),
    exceptions: z.array(z.object({
      id: z.string(),
      kind: z.enum(["overdue_follow_up", "dormant_account", "aged_lead"]),
      label: z.string(),
      severity: z.enum(["high", "medium"]),
      href: z.string(),
      count: z.number().int(),
    })),
    drillDown: z.object({
      regionReport: z.string(),
      ageingReport: z.string(),
      accounts: z.string(),
    }),
  }),
});

export const notificationExperimentListSchema = z.object({
  data: z.array(z.object({
    id: z.string(),
    name: z.string(),
    status: z.string(),
    winnerVariantId: z.string().nullable(),
    winnerVariantKey: z.string().nullable().optional(),
    winnerMarginPct: z.number().nullable(),
    concludedAt: z.string().nullable(),
  })),
});




export const crmContactsListSchema = paginatedSchema(crmContactApiSchema);
export const crmAccountsListSchema = z.object({
  data: z.array(crmAccountApiSchema),
  // GAP-CRM-ACCOUNTS-02: tenant-wide active-account total, so the list page can
  // show "Showing N of M". Optional for backward compatibility.
  meta: z.object({ total: z.number().int().nonnegative() }).optional(),
});
export const crmAccountDetailSchema = z.object({ data: crmAccountDetailApiSchema });
export const crmAccountHierarchyListSchema = z.object({ data: z.array(crmAccountHierarchyNodeSchema) });
export const crmDealsListSchema = paginatedSchema(crmDealApiSchema);
export const crmActivitiesListSchema = paginatedSchema(crmActivityApiSchema);
export const userListResponseSchema = z.array(z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  email: z.string().email(),
  name: z.string(),
  empCode: z.string().nullable(),
  status: z.string(),
  mfaEnabled: z.boolean(),
  version: z.number().int(),
}));

// Finance schemas
export const FinanceDashboardSchema = z.object({
  // null when there is no sanctioned budget on record for this tenant/FY —
  // deliberately NOT `.default(0)`: that would silently turn "missing" back
  // into a fabricated real-looking 0% (UX-006), the exact bug this type is
  // fixing. See finance-service's dashboard/queries.ts.
  budgetUtilisationPct: z.number().nullable(),
  pendingSanctions: z.number().default(0),
  paymentsThisMonth: z.number().default(0),
  totalExpenditure: z.number().default(0),
  // Total budget estimate (BE only, no RE) in minor units, as a bigint-safe decimal
  // string (GAP-FINANCE-DASHBOARD-04). Optional so an older API still parses.
  sanctionedMinor: z.string().regex(/^\d+$/).optional(),
  // GAP-FINANCE-DASHBOARD-01: expenditure split by category, AS REPORTED by finance-service (never derived or
  // estimated on the client). Each amount is minor units (paise) as a base-10 string. Optional: finance-service does
  // not send it yet (what a "category" is, and which spend counts as expenditure, is an owner decision), and the
  // dashboard says "Category breakdown not available" until it does.
  categoryBreakdown: z.array(z.object({
    label: z.string().trim().min(1).max(120),
    amountMinor: z.string().regex(/^\d+$/),
  })).max(50).optional(),
});

// Bigint-safe strings, not z.number(): budget/queries.ts's listBudgetSummaries
// returns sanctionedAmount/releasedAmount/expenditure/balance via .toString()
// (H3: paise can exceed 2^53) — a plain z.number() here means sendValidated()
// throws a ZodError (-> 400 VALIDATION_FAILED) the instant a tenant has one
// real non-zero budget row. Same fix already applied to BillSummarySchema
// above; this mirrors it for Budget/Sanctions, which had been missed.
export const BudgetSummarySchema = z.object({
  id: z.string(),
  majorHead: z.string(),
  subHead: z.string().optional(),
  sanctionedAmount: zMoneyMinorString,
  releasedAmount: zMoneyMinorString,
  expenditure: zMoneyMinorString,
  balance: zMoneyMinorString,
  beMinor: z.string(),
  reMinor: z.string(),
  status: z.string(),
  financialYear: z.string(),
});
export const BudgetSummaryListSchema = z.array(BudgetSummarySchema);

export const SanctionSummarySchema = z.object({
  id: z.string(),
  sanctionNo: z.string(),
  subject: z.string(),
  // Bigint-safe string: budget/queries.ts sends row.amountMinor.toString()
  // (H3: avoid 2^53 precision loss on large government sanction amounts).
  amount: zMoneyMinorString,
  sanctionedBy: z.string(),
  date: z.string(),
  status: z.enum(["approved", "pending", "rejected"]),
  majorHead: z.string(),
});
export const SanctionSummaryListSchema = z.array(SanctionSummarySchema);

export const SanctionDetailSchema = SanctionSummarySchema.extend({
  lineItems: z.array(z.object({
    description: z.string(),
    amount: zMoneyMinorString,
    head: z.string(),
  })).default([]),
  remarks: z.string().optional(),
  approvalTrail: z.array(z.object({
    actor: z.string(),
    // UX-R5: the actor id behind `actor` (optional for older servers).
    actorId: z.string().optional(),
    action: z.string(),
    timestamp: z.string(),
    // UAT bundle 22 (W2): the checker's reason on a rejected step.
    remarks: z.string().optional(),
  })).default([]),
  // UX-R5: the maker id behind `sanctionedBy` (optional for older servers).
  sanctionedById: z.string().optional(),
  // GAP-FINANCE-BUDGET-SANCTIONS-DETAIL-01: an eOffice file is deciding this sanction
  // (set on submit-approval, cleared by the decision). Optional for older servers.
  efileInFlight: z.boolean().optional(),
  efileFileNo: z.string().optional(),
});

export const BillSummarySchema = z.object({
  id: z.string(),
  billNo: z.string(),
  vendor: z.string(),
  // Bigint-safe string, not z.number(): payments/queries.ts's listBillSummaries
  // and getBillDetail return row.netMinor.toString() (paise can exceed 2^53),
  // so a plain z.number() here made GET /v1/finance/bills 400 on every call.
  amount: zMoneyMinorString,
  amountDisplay: z.string().optional(),
  submittedDate: z.string(),
  dueDate: z.string().optional(),
  // Mirrors finance-service payments/queries.ts mapBillStatus (what the API actually
  // emits): draft maps to pending, approved to passed. The DB CHECK allows
  // draft/pending/passed/paid/rejected/on_hold/under_review. "approved" is kept
  // as a legacy value only so older fixtures/clients still parse.
  status: z.enum(["pending", "passed", "approved", "paid", "rejected", "on_hold", "under_review"]),
  poRef: z.string().optional(),
  // GAP-FINANCE-EXPENDITURE-BILLS-06: the human PO number (e.g. "PO-2026-014") snapshotted from the GRN the bill was
  // drafted from. Absent on hand-lodged and older bills, which fall back to the id form of poRef.
  poNumber: z.string().optional(),
  // The list emits "na"; the detail query emits matched | pending | na.
  threeWayMatch: z.enum(["matched", "pending", "partial", "unmatched", "na"]).default("na"),
  // GAP-FINANCE-PAYMENTS-01: actor ids (not names) of the bill's creator and, while it is
  // passed, its passer. The payment UI hides "Release payment" from either of them; the
  // server's segregation-of-duties check is the authority. Optional for older servers.
  createdBy: z.string().optional(),
  passedBy: z.string().optional(),
  // D-F3: who performed each stage, recorded permanently (ids only; the web resolves names). Optional for older servers.
  sectionPassedBy: z.string().optional(),
  sectionPassedAt: z.string().optional(),
  accountsPassedBy: z.string().optional(),
  accountsPassedAt: z.string().optional(),
  releasedBy: z.string().optional(),
  releasedAt: z.string().optional(),
});
export const BillSummaryListSchema = z.array(BillSummarySchema);

export const BillDetailSchema = BillSummarySchema.extend({
  lineItems: z.array(z.object({
    description: z.string(),
    quantity: z.number(),
    unitPrice: z.number(),
    // Same bigint-safe-string convention as BillSummarySchema.amount above
    // (money is integer-minor-unit strings throughout this codebase).
    amount: zMoneyMinorString,
    taxCode: z.string().optional(),
  })).default([]),
  grnRef: z.string().optional(),
  invoiceNo: z.string().optional(),
  paymentRef: z.string().optional(),
  // UX-R5: the payee id behind `vendor` (optional for older servers).
  vendorId: z.string().optional(),
  // GAP-FINANCE-EXPENDITURE-BILLS-DETAIL-03: who lodged the bill and (while it is passed) who passed it, so the page can
  // withhold the maker-checker actions the server would refuse. User ids, never names; the server stays the authority.
  createdBy: z.string().optional(),
  passedBy: z.string().optional(),
});

export const AdvanceSummarySchema = z.object({
  id: z.string(),
  advanceNo: z.string(),
  beneficiary: z.string(),
  type: z.enum(["employee", "vendor", "other"]),
  purpose: z.string().optional(),
  // Bigint-safe strings, not z.number(): payments/queries.ts's listAdvances
  // returns amount/adjustedAmount/balance via .toString() (H3: paise can
  // exceed 2^53), which a plain z.number() here would 400 on real data (it
  // only passed before because the advances table was empty).
  // C25: null (with balancesMasked) when the caller's role may not see a personal advance's figures; never a fake 0.
  amount: zMoneyMinorString.nullable(),
  disbursedDate: z.string(),
  dueDate: z.string().optional(),
  adjustedAmount: zMoneyMinorString.nullable().default(0),
  balance: zMoneyMinorString.nullable(),
  balancesMasked: z.boolean().optional(),
  status: z.enum(["active", "adjusted", "overdue", "closed"]),
  // GAP-FINANCE-EXPENDITURE-ADVANCES-NEW-01: who sanctioned the advance and why.
  sanctionAuthority: z.string().optional(),
  reason: z.string().optional(),
  // C25: how the advance is recovered; absent when not recorded.
  recoveryMode: z.enum(["salary", "cash", "adjust_against_bill"]).optional(),
});
export const AdvanceSummaryListSchema = z.array(AdvanceSummarySchema);

export const UCSummarySchema = z.object({
  id: z.string(),
  ucNo: z.string(),
  grantRef: z.string().optional(),
  // The Scheme Tracking code (finance_schemes.code) the certificate was raised against; absent on older certificates.
  schemeCode: z.string().optional(),
  grantee: z.string(),
  // Bigint-safe string, not z.number(): payments/queries.ts's listUCs
  // returns row.amountMinor.toString() (H3: paise can exceed 2^53), so a
  // plain z.number() here 400s GET /v1/finance/utilization-certificates on
  // any real UC data (it only passed before because the UC table was
  // empty). Same convention as BillSummarySchema.amount / AdvanceSummarySchema.amount above.
  amount: zMoneyMinorString,
  periodFrom: z.string(),
  periodTo: z.string(),
  submittedDate: z.string().optional(),
  status: z.enum(["pending", "submitted", "verified", "rejected"]),
  // fp-finance-01: verification outcome and the certifier's declaration.
  rejectionReason: z.string().optional(),
  declarationAccepted: z.boolean().optional(),
  resubmitCount: z.number().optional(),
  createdBy: z.string().optional(),
});
export const UCSummaryListSchema = z.array(UCSummarySchema);

export const GLEntrySummarySchema = z.object({
  id: z.string(),
  voucherNo: z.string(),
  date: z.string(),
  accountCode: z.string(),
  accountName: z.string(),
  // Minor units (paise) as a bigint-safe decimal string, e.g. "500000" for
  // ₹5,000.00 — NOT rupees, NOT a float. Consumers pass this straight to
  // formatMoney(); do not divide by 100 or coerce with Number() anywhere in
  // this pipeline (see gl/queries.ts listJournalEntries for why that broke).
  debit: z.string().default("0"),
  credit: z.string().default("0"),
  narration: z.string().optional(),
  referenceNo: z.string().optional(),
  // BUG FIX (accounting-critical #3): this was a closed z.enum(["payment",
  // "receipt", "journal", "budget"]) missing "contra" — a valid write-side
  // journal type (gl/validators.ts postJournalBody's z.enum, ~line 19)
  // created whenever a journal is reversed (gl/commands.ts reverseJournal ->
  // gl/consumer.ts finance.gl.reverse posts the reversing entry with
  // type: "contra"). Once any reversal existed in a tenant's history, GET
  // /v1/finance/journals 400'd for every subsequent caller/role, permanently,
  // since listJournalEntries returns every journal's lines including the
  // reversing one.
  //
  // Widened to a plain string rather than enumerating "contra" plus the
  // exact 4 original values: live-verified against a real running stack that
  // several OTHER automated postings already write types this enum never
  // covered either — depreciation and asset_disposal (gl/consumer.ts),
  // payroll_settlement (gl/consumer.ts), payroll_accrual
  // (integrations/consumer.ts), and asset_acquisition/asset_impairment/
  // asset_revaluation/asset_maintenance (the full set fixed-asset/routes.ts
  // itself already queries finance_journals.type for). finance_journals.type
  // is an unconstrained varchar(32) at the DB layer (see gl/schema.ts) with
  // new values added by any consumer module over time; a closed read-side
  // enum here re-creates the exact same "one caller's legitimate write 400s
  // the list for everyone" failure mode for the NEXT new type, not just this
  // one. This is a display/filter field only (GLTable.tsx does a plain
  // equality filter, no exhaustive switch), so widening it carries no
  // authorization or correctness risk on the read side.
  type: z.string().optional(),
  // Additive: lets the ledger gate Reverse (posted, not itself a reversal, not the viewer's own journal).
  status: z.string().optional(),
  reversesId: z.string().optional(),
  createdBy: z.string().optional(),
});
export const GLEntrySummaryListSchema = z.array(GLEntrySummarySchema);

export const FinancialStatementSummarySchema = z.object({
  id: z.string(),
  head: z.string(),
  // GAP-FINANCE-ACCOUNTING-FINANCIAL-STATEMENTS-03: every balance is MINOR
  // units (paise) as a bigint-safe decimal string, e.g. "150050" for
  // Rs 1,500.50 -- NOT rupees and NOT a JSON number (a double loses precision
  // above 2^53 and a rupee float read as paise is 100x off). Strict on
  // purpose: a number or a non-numeric string fails the schema.
  openingBalance: zMoneyMinorStrict,
  receipts: zMoneyMinorStrict,
  payments: zMoneyMinorStrict,
  // credits - debits; negative for a debit-normal head.
  closingBalance: zMoneyMinorStrict,
  type: z.enum(["asset", "liability", "income", "expenditure"]),
});
export const FinancialStatementSummaryListSchema = z.array(FinancialStatementSummarySchema);

// HR schemas
export const HRDashboardSchema = z.object({
  headcount: z.number().default(0),
  headcountLastMonth: z.number().default(0),
  // GAP-HR-DASHBOARD-07: nullable -- a zero-attendance-feed tenant (no
  // hrms_attendance rows synced for today yet) must read as "we don't know"
  // (null), never a fabricated 0%. `.default(0)` still covers a payload that
  // omits the field entirely (undefined), not one that explicitly sends null.
  attendanceTodayPct: z.number().nullable().default(0),
  pendingLeaves: z.number().default(0),
  onLeave: z.number().default(0),
  payrollDue: z.number().default(0),
  departmentBreakdown: z.array(z.object({ name: z.string(), count: z.number() })).default([]),
  employeeTypeBreakdown: z.array(z.object({ name: z.string(), count: z.number() })).default([]),
  // Count of this tenant's leave applications stuck in "routing_failed" —
  // their workflow.instance.create request came back rejected (e.g. a
  // missing workflow.definitions row for "leave_approval") and so were
  // never routed to anyone for approval. Zero for tenants unaffected;
  // `.default(0)` keeps every pre-existing caller/fixture that doesn't know
  // about this field (e.g. HR_DASHBOARD_EMPTY / DASH_OK in page.test.tsx)
  // parsing exactly as before.
  routingFailedCount: z.number().default(0),
  // GAP-HR-DASHBOARD-08: what the figures cover (see hrms-service
  // dashboard/routes.ts resolveDashboardScope). Defaults to organisation so
  // an older service that never sends it reads exactly as before.
  scope: z.enum(["organisation", "direct_reports"]).default("organisation"),
  // GAP-HR-DASHBOARD-06: real count of this tenant's hrms_departments rows --
  // distinct from departmentBreakdown.length, which is capped to a top-6-
  // plus-"Others" bucket and understates the true department count.
  totalDepartments: z.number().default(0),
  // GAP-HR-EMPLOYEES-01: tenant-wide count of currently-serving employees
  // (probation/confirmed/deputation). null = backend did not report it (older
  // service) -- consumers must show "—", never a computed guess.
  servingCount: z.number().nullable().default(null),
});

export const AttendanceSummaryItemSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  department: z.string(),
  date: z.string(),
  checkIn: z.string().optional(),
  checkOut: z.string().optional(),
  status: z.enum(["present", "absent", "half_day", "on_leave", "holiday"]),
  hoursWorked: z.number().optional(),
});
export const AttendanceSummaryListSchema = z.array(AttendanceSummaryItemSchema);

export const AttendanceRegularisationSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  date: z.string(),
  reason: z.string(),
  requestedStatus: z.string(),
  status: z.enum(["pending", "approved", "rejected"]),
  requestedAt: z.string(),
});
export const AttendanceRegularisationListSchema = z.array(AttendanceRegularisationSchema);

// GAP-HR-SF-17a: typed response schemas for the request lists that now
// resolve names in-process (one batched, tenant-scoped lookup per page).
// employeeName is always a display name (or "Unknown employee"), never an id.
export const ShiftRequestRowSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  approverName: z.string().nullable(),
  currentShift: z.string(),
  requestedShift: z.string(),
  effectiveDate: z.string(),
  reason: z.string().nullable(),
  status: z.string(),
  createdAt: z.string(),
});
export const ShiftRequestListResponseSchema = z.object({ data: z.array(ShiftRequestRowSchema) });

export const WfhRequestRowSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  approverName: z.string().nullable(),
  fromDate: z.string(),
  toDate: z.string(),
  reason: z.string().nullable(),
  status: z.string(),
  rejectionReason: z.string().nullable(),
  createdAt: z.string(),
});
export const WfhRequestListResponseSchema = z.object({ data: z.array(WfhRequestRowSchema) });

export const LeaveRequestDetailSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  leaveType: z.string(),
  fromDate: z.string(),
  toDate: z.string(),
  days: z.number(),
  reason: z.string().optional(),
  // W8: the approver's reason, only on rejected rows; absent/null for pre-deploy rejections.
  rejectionReason: z.string().nullish(),
  approver: z.string().optional(),
  // routing_failed: see hrms-service leave/domain.ts's transition map and
  // leave/consumer.ts's WORKFLOW_INSTANCE_REJECTED subscriber — a request
  // whose workflow instance was rejected (e.g. the tenant has no active
  // "leave_approval" workflow.definitions row) so it was never actually
  // routed to anyone for approval. Added here, not just in application
  // code, because sendValidated() throws on an unrecognized enum member —
  // without this, a single such row 400s this endpoint's ENTIRE response.
  status: z.enum(["pending", "approved", "rejected", "cancelled", "routing_failed"]),
  appliedAt: z.string(),
});
export const LeaveRequestDetailListSchema = z.array(LeaveRequestDetailSchema);

// GAP-HR-LEAVE-03: GET /v1/hrms/leave-requests?withMeta=1 -- one page of the
// caller's visible requests plus the real total and per-status counts over the
// WHOLE visible set (mapped statuses, same vocabulary as the rows), so the HR
// leave page can show "Showing 1-100 of 340" and true stat tiles instead of
// counting only the rows that came back. Same `meta` shape as
// /v1/hrms/leave/applications. The bare-array response above is unchanged for
// every caller that does not ask for meta.
export const LeaveRequestPageSchema = z.object({
  data: LeaveRequestDetailListSchema,
  meta: z.object({
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    hasMore: z.boolean(),
    statusCounts: z.record(z.string(), z.number().int().nonnegative()),
  }),
});

export const PayrollRunDetailSchema = z.object({
  id: z.string(),
  runDate: z.string(),
  payPeriod: z.string(),
  employeeCount: z.number(),
  grossAmount: z.number(),
  netAmount: z.number(),
  deductions: z.number(),
  // GAP-PAYROLL-DISBURSEMENT-08: authoritative integer-paise totals (bigint
  // strings). Optional so a payload from an older payroll-service still validates.
  grossMinor: z.string().regex(/^-?\d+$/).optional(),
  netMinor: z.string().regex(/^-?\d+$/).optional(),
  deductionsMinor: z.string().regex(/^-?\d+$/).optional(),
  // GAP-PAYROLL-HOME-03: payroll_runs.run_type (regular | supplementary |
  // arrears | pensioner). Optional so a payload from an older payroll-service
  // still validates (the web then treats the run as regular). Deliberately a
  // plain string, not an enum: sendValidated() throws on an unrecognised enum
  // member, which would 400 the whole run list because of one row.
  runType: z.string().min(1).max(16).optional(),
  // payroll-critical fix: 'failed' added as a real, distinct status -- it
  // used to be silently remapped to 'draft' server-side (payroll-service's
  // queries.ts mapRunStatus), making a run whose async processing genuinely
  // threw indistinguishable from a healthy new one. failureReason carries
  // the recorded cause when available (migration 0046 payroll_runs.last_error);
  // null for every other status or when no reason was recorded.
  // UAT L2-N3: computed = slips calculated, awaiting approval ("processing" is
  // the computation still running; only a computed run can be approved).
  status: z.enum(["draft", "processing", "computed", "completed", "paid", "failed", "cancelled"]),
  failureReason: z.string().nullable().optional(),
});
export const PayrollRunDetailListSchema = z.array(PayrollRunDetailSchema);

export const PayrollRunFullDetailSchema = PayrollRunDetailSchema.extend({
  // GAP-PAYROLL-DETAIL-02: the run's maker and checker (user ids only). Optional
  // so a payload from an older payroll-service still validates; approvedBy is
  // null until the run is approved.
  createdBy: z.string().nullable().optional(),
  approvedBy: z.string().nullable().optional(),
  // PR #2454 delta review: processing with no update for the stuck threshold
  // (the web offers "Mark stuck run as failed" only then). Optional for older services.
  stuck: z.boolean().optional(),
  salarySlips: z.array(z.object({
    id: z.string(),
    employeeId: z.string(),
    employeeName: z.string(),
    gross: z.number(),
    deductions: z.number(),
    net: z.number(),
    // GAP-PAYROLL-HOME-01: integer-paise strings (see PayrollRunDetailSchema).
    grossMinor: z.string().regex(/^-?\d+$/).optional(),
    deductionsMinor: z.string().regex(/^-?\d+$/).optional(),
    netMinor: z.string().regex(/^-?\d+$/).optional(),
    status: z.string(),
    // GAP-PAYROLL-DETAIL-05: issue codes (MISSING_PAN, INVALID_PAN,
    // MISSING_BANK_ACCOUNT, INVALID_IFSC) -- never the PAN / account number.
    issues: z.array(z.string()).default([]),
  })).default([]),
  // FR 53: pay-suspended employees in this run (subsistence allowance paid,
  // or pay withheld and flagged for HR). Amounts in rupees like the rest.
  suspendedEmployees: z.array(z.object({
    employeeId: z.string(),
    employeeNo: z.string(),
    treatment: z.enum(["subsistence", "withheld"]),
    suspensionFrom: z.string().nullable(),
    suspensionTo: z.string().nullable(),
    regularDays: z.number().int(),
    subsistenceDays: z.number().int(),
    subsistenceAllowance: z.number(),
    subsistenceDa: z.number(),
    revisedPct: z.number().nullable(),
    flags: z.array(z.string()),
  })).default([]),
});

export const SalarySlipSummarySchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  department: z.string(),
  payPeriod: z.string(),
  gross: z.number(),
  deductions: z.number(),
  net: z.number(),
  status: z.enum(["draft", "finalized", "paid", "computed"]),
});
export const SalarySlipSummaryListSchema = z.array(SalarySlipSummarySchema);

export const SlipComponentSchema = z.object({
  code: z.string(),
  name: z.string(),
  type: z.string(),
  amountMinor: z.number().int(),
});

/**
 * GET /v1/payroll/slips/:id's real response shape -- GAP-PAYROLL-SALARY-SLIPS-DETAIL-01
 * / GAP-PAYROLL-SLIPS-DETAIL-03. Two frontend pages (hr/payroll/salary-slips/[id] and
 * hr/payroll/slips/[id]) each read this one endpoint through their own private, divergent
 * type (one assumed *Minor + components[], the other assumed unsuffixed names + a
 * nonexistent earnings/deductionItems/statutory shape that payroll-service never sends).
 * This is the single source of truth both pages should validate against instead.
 *
 * payPeriod/paidDate/bankAccountLast4 are nullable: queries.ts's getSlip() only resolves
 * them when the slip's run can be found (and, for the bank tail, when HRMS has a bank
 * account on file) -- see that function's own comments for the fail-open contract.
 */
export const SalarySlipDetailSchema = SalarySlipSummarySchema.extend({
  // getSlip() returns payroll_slips.status RAW (unlike listSalarySlips, which
  // narrows it). The DB CHECK (payroll_slips_status_check) allows
  // computed | approved | paid | held | exception -- consumer.ts inserts
  // "exception" for any negative-net slip. Inheriting the list schema's
  // narrower enum made every such real slip fail validation and render the
  // retryable-error branch instead of the slip. Accept every real DB value
  // (plus the list's draft/finalized); print gating stays on
  // isPrintableSlipStatus, which is unaffected.
  status: z.enum(["draft", "finalized", "paid", "computed", "approved", "held", "exception", "excluded"]),
  employeeNo: z.string(),
  payPeriod: z.string().nullable(),
  paidDate: z.string().nullable(),
  basicMinor: z.number().int(),
  grossMinor: z.number().int(),
  totalDeductionsMinor: z.number().int(),
  netMinor: z.number().int(),
  bankAccountLast4: z.string().nullable(),
  components: z.array(SlipComponentSchema).default([]),
  // Real payroll_slips columns (queries.ts getSlip now converts these from
  // drizzle bigint to number -- see that function's own comment on why).
  // GAP-PAYROLL-SLIPS-DETAIL-03's "statutory" card used to read a shape
  // (stat.pfEmployee/esiEmployee/esiEmployer/...) this endpoint never sent;
  // these are the fields that actually exist.
  pfEmployeeMinor: z.number().int(),
  pfEmployerMinor: z.number().int(),
  gpfMinor: z.number().int(),
  npsEmployeeMinor: z.number().int(),
  npsEmployerMinor: z.number().int(),
  esiMinor: z.number().int(),
  tdsMinor: z.number().int(),
});

export const JobOpeningSummarySchema = z.object({
  id: z.string(),
  // GAP-RECRUITMENT-DETAIL-01: optional so older cached list payloads still validate.
  refNo: z.string().optional(),
  // GAP-RECRUITMENT-HOME-05: optional so older cached list payloads still validate.
  advertisementNo: z.string().nullable().optional(),
  vacancyType: z.enum(["regular", "internship", "apprenticeship", "volunteership", "contractual", "deputation"]).optional(),
  jobTitle: z.string(),
  department: z.string(),
  vacancies: z.number(),
  applicationDeadline: z.string().optional(),
  status: z.enum(["open", "closed", "on_hold"]),
  applicationsReceived: z.number().default(0),
  postedDate: z.string(),
  // CRITICAL fix: this field was entirely absent, so the job-opening detail
  // page's Published/Not Published badge always read `undefined` (-> always
  // "Not published") regardless of the real hrms_job_openings.is_published
  // value, and there was no way for the frontend to know a publish action
  // had taken effect. queries.ts's listJobOpenings now includes it.
  isPublished: z.boolean().default(false),
  // GAP-RECRUITMENT-HOME-05: optional so older cached list payloads still validate.
  rosterStatus: z.string().optional(),
  // bigint paise as a decimal string, or null when no fee is configured.
  feesMinor: z.string().nullable().optional(),
});
export const JobOpeningSummaryListSchema = z.array(JobOpeningSummarySchema);

// hrms_appraisals.status is written by TWO route modules sharing one column
// (see services/hrms-service/src/modules/appraisals/routes.ts's header
// comment): this module's own 5-stage APPRAISAL_STAGES (self_pending ->
// reporting_officer -> reviewing_officer -> accepting_authority ->
// completed) and apar/routes.ts's 7-stage APAR_STAGES, which continues on
// to disclosed -> representation -> finalised. Historical rows can also
// still carry the pre-workflow values (pending/in_review/completed).
//
// CRITICAL fix: this enum used to be just the 3 legacy values. sendValidated
// (packages/schemas/src/validate.ts) runs schema.parse() on the WHOLE
// array returned by GET /v1/hrms/appraisals, and Zod fails the entire parse
// if even ONE row's status doesn't match -- so any tenant with a single
// real in-progress or APAR row (e.g. status "accepting_authority") 400ed on
// this endpoint for every caller, permanently. This list MUST stay the full
// union of both modules' vocabularies (plus the legacy values) or that
// regression comes back. Keep in sync with the DB CHECK constraint
// (services/hrms-service/migrations -- currently 0111_apar_status_check.sql)
// and with APPRAISAL_STAGES/APAR_STAGES in the two route files above.
export const APPRAISAL_STATUS_VALUES = [
  "pending", "in_review", "completed",
  "self_pending", "reporting_officer", "reviewing_officer", "accepting_authority",
  "disclosed", "representation", "finalised",
] as const;

export const AppraisalSummarySchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  department: z.string(),
  appraisalPeriod: z.string(),
  rating: z.number().optional(),
  status: z.enum(APPRAISAL_STATUS_VALUES),
  reviewerName: z.string().optional(),
});
export const AppraisalSummaryListSchema = z.array(AppraisalSummarySchema);

export const TrainingProgramSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  // GAP-HR-TRAINING-02/NEW-02 (migration 0162): real value or null -- a
  // z.object() strips unknown keys by default, so these must be declared
  // here or sendValidated would silently drop them before they reach the
  // client.
  category: z.string().nullable(),
  mode: z.string().nullable(),
  enrollmentDeadline: z.string().nullable(),
  trainerName: z.string().optional(),
  startDate: z.string(),
  endDate: z.string(),
  venue: z.string().optional(),
  enrolledCount: z.number().default(0),
  maxCapacity: z.number().optional(),
  status: z.enum(["upcoming", "ongoing", "completed", "cancelled"]),
});
export const TrainingProgramSummaryListSchema = z.array(TrainingProgramSummarySchema);

export const EmployeeDetailSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  name: z.string(),
  email: z.string().optional(),
  phone: z.string().optional(),
  department: z.string(),
  designation: z.string(),
  grade: z.string().optional(),
  joiningDate: z.string(),
  status: z.string(),
  reportingTo: z.string().optional(),
  postingLocation: z.string().optional(),
  // Masked at the source (shared/pii-mask.ts) before this ever leaves
  // hrms-service — always present (null when not on file yet), not omitted
  // like the optional fields above; see hrms-service's
  // modules/employee/queries.ts getEmployeeDetail.
  bankAccountNo: z.string().nullable(),
  bankIfsc: z.string().nullable(),
  pan: z.string().nullable(),
  // Real FK (hrms_employees.manager_id) backing "reporting officer" —
  // distinct from reportingTo above, which only carries the manager's name.
  managerId: z.string().optional(),
  // GAP-HR-EMPLOYEES-DETAIL-EDIT-04 / GAP-HR-SF-06 (EntityPicker): real FK
  // (hrms_employees.pay_structure_id) -- without also declaring it here,
  // apps/web's loader (which validates the response against this exact
  // schema) would silently strip it back out before EditEmployeeForm.tsx
  // ever saw it, exactly like managerId above before that field was added.
  payStructureId: z.string().optional(),
  // GAP-HR-EMPLOYEES-NEW-02: basic pay in paise. Sent ONLY to the HR roles that
  // can create the record with it (hrms-service's GET /v1/hrms/employees/:id
  // gates it); absent for everyone else. Declared here or apps/web's loader
  // would strip it before the profile page could show it.
  basicMinor: z.number().int().nonnegative().optional(),
  // S8 G5: contract + project snapshot (read-model; present only for tenants that opted in).
  contractId: z.string().optional(),
  contractStartDate: z.string().optional(),
  contractEndDate: z.string().optional(),
  contractStatus: z.string().optional(),
  contractRenewalCount: z.number().int().optional(),
  primaryProjectId: z.string().optional(),
  projectCode: z.string().optional(),
  projectName: z.string().optional(),
  projectManagerId: z.string().optional(),
  // Statutory identifiers -- not masked (see hrms-service's shared/pii-mask.ts
  // PII_FIELDS, which deliberately excludes these three), unlike
  // bankAccountNo/bankIfsc/pan above. FINDING-3 (HRMS role-based review):
  // hrms-service's getEmployeeDetail now populates these when present, but
  // without also declaring them here, apps/web's loader (which validates the
  // response against this exact schema) would silently strip them back out
  // before EditEmployeeForm.tsx ever saw them.
  uanNumber: z.string().optional(),
  // UAT b18: recorded pension scheme + missing statutory ids for it (e.g. ["UAN_MISSING"]).
  pensionScheme: z.string().optional(),
  statutoryIncomplete: z.array(z.string()).optional(),
  esicIpNumber: z.string().optional(),
  pran: z.string().optional(),
  // GAP-HR-EMPLOYEES-NEW-01 (migration 0178): profile fields the Add Employee
  // wizard collects. Declared here or apps/web's loader (which validates the
  // response against this schema) would strip them.
  serviceGrade: z.string().optional(),
  maritalStatus: z.string().optional(),
  bloodGroup: z.string().optional(),
  shift: z.string().optional(),
  costCenterId: z.string().optional(),
  // State of employment (ISO 3166-2:IN code); professional tax is levied per state. hrms migration 0198.
  workStateCode: z.string().optional(),
});

type OrgChartNodeType = {
  id: string;
  name: string;
  designation: string;
  department: string;
  reportsTo?: string | null | undefined;
  children?: OrgChartNodeType[];
};

export const OrgChartNodeSchema: z.ZodType<OrgChartNodeType> = z.lazy(() =>
  z.object({
    id: z.string(),
    name: z.string(),
    designation: z.string(),
    department: z.string(),
    reportsTo: z.string().nullable().optional(),
    children: z.array(OrgChartNodeSchema).optional(),
  })
) as z.ZodType<OrgChartNodeType>;
export const OrgChartSchema = z.array(OrgChartNodeSchema);

// Procurement schemas
export const ProcurementDashboardSchema = z.object({
  pendingIndents: z.number().default(0),
  activePOs: z.number().default(0),
  grnsThisMonth: z.number().default(0),
  // GAP-PROCUREMENT-DASHBOARD-05: null = not available from procurement-service
  // (contract data lives in contract-service) - never a fabricated 0.
  contractRenewalsDue: z.number().nullable().default(null),
});

export const IndentSummarySchema = z.object({
  id: z.string(),
  indentNo: z.string(),
  requestedBy: z.string(),
  department: z.string(),
  itemCount: z.number(),
  estimatedAmount: z.number(),
  requestDate: z.string(),
  requiredByDate: z.string().optional(),
  status: z.enum(["draft", "pending_approval", "tender_required", "approved", "rejected", "converted_to_po", "closed"]),
});
export const IndentSummaryListSchema = z.array(IndentSummarySchema);

export const IndentDetailSchema = IndentSummarySchema.extend({
  // GAP-PROCUREMENT-INDENTS-DETAIL-02: justification shown on the detail page.
  purpose: z.string().optional(),
  lineItems: z.array(z.object({
    itemCode: z.string(),
    itemName: z.string(),
    quantity: z.number(),
    unit: z.string(),
    estimatedUnitPrice: z.number(),
    totalPrice: z.number(),
  })).default([]),
  approvalTrail: z.array(z.object({
    actor: z.string(),
    action: z.string(),
    timestamp: z.string(),
    remarks: z.string().optional(),
  })).default([]),
  approvalTrailAvailable: z.boolean().optional(),
});

export const VendorDetailSchema = z.object({
  id: z.string(),
  vendorCode: z.string(),
  name: z.string(),
  gstin: z.string().optional(),
  panNo: z.string().optional(),
  category: z.string(),
  empanelmentStatus: z.enum(["empanelled", "provisional", "blacklisted", "not_empanelled"]),
  rating: z.number().min(0).max(5).optional(),
  contactPerson: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  bankAccountNo: z.string().optional(),
  ifscCode: z.string().optional(),
  kycStatus: z.string().optional(),
  kycVerifiedAt: z.string().nullable().optional(),
  empanelmentValidTill: z.string().nullable().optional(),
  empanelmentLapsed: z.boolean().optional(),
});
export const VendorDetailListSchema = z.array(VendorDetailSchema);

export const RFQSummarySchema = z.object({
  id: z.string(),
  rfqNo: z.string(),
  title: z.string(),
  indentRef: z.string().optional(),
  vendorsInvited: z.number().default(0),
  responsesReceived: z.number().default(0),
  closingDate: z.string(),
  status: z.enum(["draft", "issued", "closed", "cancelled", "awarded"]),
});
export const RFQSummaryListSchema = z.array(RFQSummarySchema);

export const RFQDetailSchema = RFQSummarySchema.extend({
  description: z.string().optional(),
  // GAP-PROCUREMENT-RFQ-DETAIL-01: surfaced so the detail page can gate the
  // Award action on the real winner (and show which response won).
  awardedResponseId: z.string().nullable().optional(),
  lineItems: z.array(z.object({
    // GAP-PROCUREMENT-RFQ-DETAIL-02: itemId so the comparative statement can
    // join each vendor's per-line rate back to the RFQ line it quoted against.
    itemId: z.string().optional(),
    itemName: z.string(),
    quantity: z.number(),
    unit: z.string(),
  })).default([]),
  responses: z.array(z.object({
    vendorId: z.string(),
    vendorName: z.string(),
    responseId: z.string(),
    // GAP-PROCUREMENT-RFQ-DETAIL-03/-06: amount is WITHHELD (undefined) while
    // the RFQ is still open for responses; `sealed` says which.
    totalAmountMinor: z.string().regex(/^\d+$/).optional(),
    sealed: z.boolean().default(false),
    // GAP-PROCUREMENT-RFQ-DETAIL-02: per-line rates for the comparative
    // statement; empty while sealed.
    lineRates: z.array(z.object({
      itemId: z.string().optional(),
      itemName: z.string().optional(),
      unitPriceMinor: z.string().regex(/^\d+$/),
    })).default([]),
    submittedAt: z.string(),
    status: z.string(),
  })).default([]),
});

export const GRNSummarySchema = z.object({
  id: z.string(),
  grnNo: z.string(),
  poRef: z.string(),
  // GAP2-PROCUREMENT-GRN-DETAIL-06: server-resolved PO uuid (for linking) and
  // human PO number (for display), so the web never renders the opaque
  // `procurement_po:<uuid>` composite. Optional for an unresolvable/absent ref.
  poId: z.string().optional(),
  poNo: z.string().optional(),
  vendor: z.string(),
  receivedDate: z.string(),
  receivedBy: z.string(),
  itemCount: z.number(),
  totalValue: z.number(),
  status: z.enum(["draft", "under_inspection", "received", "quality_check", "accepted", "partially_rejected", "rejected"]),
  threeWayMatch: z.boolean().optional(),
});
export const GRNSummaryListSchema = z.array(GRNSummarySchema);

// GAP-PROCUREMENT-TENDERS-02 / DETAIL-02: the two evaluation phases are now
// surfaced distinctly ("technical_evaluation" / "financial_evaluation") so the
// register and detail page can show which stage a tender is in and gate the
// Open-financial / Award actions on the real phase. The legacy collapsed
// "evaluation" value is KEPT in the union so any older cached payload (or a
// consumer that still groups both) still parses — new payloads send the
// specific phase. All five remain backward compatible.
export const TenderSummarySchema = z.object({
  id: z.string(),
  tenderNo: z.string(),
  title: z.string(),
  type: z.enum(["open", "limited", "single_source", "gem"]),
  estimatedValue: z.number(),
  publishDate: z.string().optional(),
  bidClosingDate: z.string(),
  openingDate: z.string().optional(),
  status: z.enum([
    "draft", "published", "evaluation",
    "technical_evaluation", "financial_evaluation",
    "awarded", "cancelled",
  ]),
  bidsReceived: z.number().default(0),
  // UAT Phase 2 C4: the real number of bid rows (bidsReceived is a stale counter).
  // Optional so an older procurement-service still parses.
  bidCount: z.number().int().nonnegative().optional(),
});
export const TenderSummaryListSchema = z.array(TenderSummarySchema);

export const TenderDetailSchema = TenderSummarySchema.extend({
  scope: z.string().optional(),
  eligibilityCriteria: z.string().optional(),
  // GAP-PROCUREMENT-TENDERS-DETAIL-05: EMD (earnest money deposit) captured on
  // create but previously never surfaced on the detail page. Minor units
  // (paise) as a number; optional so an older procurement-service still parses.
  emdAmountMinor: z.number().optional(),
  // GAP-PROCUREMENT-TENDERS-DETAIL-03: identities for the UI-side maker-checker
  // gate (Award disabled for the creator / technical evaluator). The server
  // remains the authority (award consumer re-checks SoD in-txn). Optional so
  // older payloads parse.
  createdBy: z.string().optional(),
  techEvaluatedBy: z.string().nullable().optional(),
  // GAP-PROCUREMENT-TENDERS-DETAIL-05: NIT presence so Publish can be gated and
  // a NIT-missing cue shown. Optional for backward compatibility.
  hasNit: z.boolean().optional(),
  documentCount: z.number().optional(),
  // GAP-PROCUREMENT-TENDERS-NEW-01/02: indent link + single-source justification
  // surfaced on the detail page. All optional (only single_source carries them).
  indentRef: z.string().optional(),
  justificationCategory: z.string().optional(),
  justification: z.string().optional(),
  approvingAuthority: z.string().optional(),
  bids: z.array(z.object({
    // CRITICAL fix: bidAmount was required (no .optional()), but
    // procurement-service's queries.ts getTenderDetail deliberately sends
    // `bidAmount: undefined` for any bid whose financial envelope hasn't been
    // opened yet ("SEALING GUARD: financial value only surfaced once the
    // envelope is opened") — the two-envelope sealing property this module
    // exists to enforce. Because sendValidated() does a strict
    // TenderDetailSchema.parse(detail) server-side before every response,
    // GET /v1/procurement/tenders/:id threw a ZodError (-> 400
    // VALIDATION_FAILED) for ANY tender with at least one bid still sealed —
    // i.e. essentially every real tender between first-bid-submitted and
    // financial-open. The tender detail page was unreachable for that entire
    // window, not as an edge case but as the common case.
    bidAmount: z.number().optional(),
    // bidId: needed by the tender lifecycle UI to submit per-bid technical
    // evaluation results (POST /v1/procurement/tenders/:id/technical-evaluation
    // takes { results: [{ bidId, qualified, score }] }) — vendorId alone can't
    // stand in for it (a vendor's identity, not the bid row itself).
    // Optional so any other consumer relying on the previous shape can't break.
    bidId: z.string().optional(),
    vendorId: z.string(),
    vendorName: z.string(),
    technicalScore: z.number().optional(),
    financialScore: z.number().optional(),
    // GAP-PROCUREMENT-TENDERS-DETAIL-02: whether this bid's sealed financial
    // envelope has been opened. The lifecycle UI uses this (not a guess from
    // whether bidAmount happens to be present) to decide when to reveal Award.
    // Optional so older payloads parse.
    financialOpened: z.boolean().optional(),
    status: z.string(),
  })).default([]),
});

export const PurchaseOrderListItemSchema = z.object({
  id: z.string(),
  poNo: z.string(),
  vendor: z.string(),
  amount: z.number(),
  orderDate: z.string(),
  deliveryDate: z.string().optional(),
  grnStatus: z.string().optional(),
  status: purchaseOrderStatusSchema,
});
export const PurchaseOrderListItemListSchema = z.array(PurchaseOrderListItemSchema);

export const PODetailSchema = z.object({
  id: z.string(),
  poNo: z.string(),
  vendor: z.string(),
  vendorId: z.string().optional(),
  orderDate: z.string(),
  deliveryDate: z.string().optional(),
  totalAmount: z.number(),
  status: purchaseOrderStatusSchema,
  lineItems: z.array(z.object({
    itemCode: z.string(),
    itemName: z.string(),
    quantity: z.number(),
    unit: z.string(),
    unitPrice: z.number(),
    totalPrice: z.number(),
    grnQty: z.number().default(0),
  })).default([]),
});

// CRM + Helpdesk + Citizen schemas

export const CRMDashboardSchema = z.object({
  totalContacts: z.number().default(0),
  openDeals: z.number().default(0),
  activitiesToday: z.number().default(0),
  pipelineValue: z.number().default(0),
});

export const DealSummarySchema = z.object({
  id: z.string(),
  dealName: z.string(),
  contactId: z.string().optional(),
  contactName: z.string().optional(),
  stage: z.enum(["prospecting", "qualification", "proposal", "negotiation", "closed_won", "closed_lost"]),
  amount: z.number(),
  owner: z.string(),
  closeDate: z.string().optional(),
  probability: z.number().min(0).max(100).default(0),
  status: z.enum(["open", "won", "lost"]),
});
export const DealSummaryListSchema = z.array(DealSummarySchema);

export const ContactDetailSchema = z.object({
  id: z.string(),
  name: z.string(),
  organization: z.string().optional(),
  // GAP-CRM-CONTACTS-NEW-02: the linked account id so the edit form can seed an
  // account EntityPicker and preserve the account link on save.
  accountId: z.string().uuid().nullish(),
  email: z.string().optional(),
  phone: z.string().optional(),
  designation: z.string().optional(),
  city: z.string().optional(),
  lastActivityDate: z.string().optional(),
  leadStatus: z.string().optional(),
  marketingConsent: z.boolean().optional(),
  // GAP-CRM-CONTACTS-DETAIL-EDIT-07: DPDP consent record + editable identifiers
  // seeded into the edit form so they can be reviewed/changed, not just captured
  // once at creation.
  consentPurpose: z.string().nullish(),
  consentChannel: z.string().nullish(),
  consentDate: z.string().nullish(),
  consentUpdatedAt: z.string().nullish(),
  gstin: z.string().nullish(),
  pan: z.string().nullish(),
  pincode: z.string().nullish(),
  leadSource: z.string().nullish(),
  temperature: z.string().nullish(),
  priority: z.string().nullish(),
  segment: z.string().nullish(),
  product: z.string().nullish(),
  region: z.string().nullish(),
  expectedValueMinor: z.string().nullish(),
  expectedValueDisplay: z.string().nullish(),
  tags: z.array(z.string()).default([]),
  deals: z.array(z.object({
    id: z.string(),
    dealName: z.string(),
    stage: z.string(),
    amount: z.number(),
  })).default([]),
  activityTimeline: z.array(z.object({
    id: z.string(),
    type: z.string(),
    subject: z.string(),
    dueDate: z.string().optional(),
    completedAt: z.string().optional(),
    status: z.string(),
  })).default([]),
});

export const CRMActivityEntrySchema = z.object({
  id: z.string(),
  type: z.enum(["call", "meeting", "email", "task", "note", "appointment", "reminder", "complaint"]),
  subject: z.string(),
  relatedTo: z.string().optional(),
  relatedType: z.enum(["contact", "deal", "other"]).optional(),
  dueDate: z.string().optional(),
  completedAt: z.string().optional(),
  owner: z.string(),
  status: z.enum(["open", "overdue", "completed", "cancelled"]),
});
export const CRMActivityEntryListSchema = z.array(CRMActivityEntrySchema);

/**
 * Wire shape of one row of GET /v1/crm/activities (scoped feed: no subjectType/subjectId),
 * shared by crm-service (response validation) and the web loader/contract tests. "overdue" is
 * derived server-side (open + past due in IST); `owner` is the resolved display name.
 */
export const crmActivityFeedItemSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  actorName: z.string(),
  text: z.string(),
  contactId: z.string().uuid().nullable().optional(),
  dealId: z.string().uuid().nullable().optional(),
  accountId: z.string().uuid().nullable().optional(),
  type: z.string(),
  subject: z.string().nullable().optional(),
  status: z.enum(["open", "overdue", "completed", "cancelled"]),
  dueDate: z.string().nullable().optional(),
  remindAt: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  ownerId: z.string().uuid().nullable(),
  owner: z.string(),
  relatedType: z.enum(["contact", "deal", "other"]).nullable(),
  relatedTo: z.string().nullable(),
});
export const crmActivityFeedListSchema = paginatedSchema(crmActivityFeedItemSchema);

export const TicketDetailSchema = z.object({
  id: z.string(),
  ticketNo: z.string(),
  subject: z.string(),
  description: z.string().optional(),
  requesterName: z.string(),
  requesterEmail: z.string().optional(),
  assignedTo: z.string().optional(),
  priority: z.enum(["low", "medium", "high", "critical"]),
  slaStatus: z.enum(["within_sla", "due_soon", "breached"]),
  status: z.enum(["open", "in_progress", "pending", "resolved", "closed"]),
  channel: z.enum(["web", "email", "phone", "walk_in"]).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  resolvedAt: z.string().optional(),
  comments: z.array(z.object({
    id: z.string(),
    author: z.string(),
    content: z.string(),
    createdAt: z.string(),
    isInternal: z.boolean().default(false),
  })).default([]),
});
export const TicketDetailListSchema = z.array(TicketDetailSchema);

export const TicketAnalyticsSchema = z.object({
  totalTickets: z.number().default(0),
  openTickets: z.number().default(0),
  resolvedThisMonth: z.number().default(0),
  slaBreachedCount: z.number().default(0),
  avgResolutionHours: z.number().default(0),
  byPriority: z.array(z.object({
    priority: z.string(),
    count: z.number(),
    pct: z.number(),
  })).default([]),
  byChannel: z.array(z.object({
    channel: z.string(),
    count: z.number(),
    pct: z.number(),
  })).default([]),
});

export const CitizenRequestSummarySchema = z.object({
  id: z.string(),
  requestNo: z.string(),
  serviceType: z.string(),
  citizenName: z.string(),
  citizenPhone: z.string().optional(),
  submittedAt: z.string(),
  expectedResolutionDate: z.string().optional(),
  status: z.enum(["submitted", "under_review", "in_progress", "resolved", "rejected"]),
  remarks: z.string().optional(),
});
export const CitizenRequestSummaryListSchema = z.array(CitizenRequestSummarySchema);

export const RTISummarySchema = z.object({
  id: z.string(),
  rtiNo: z.string(),
  applicantName: z.string(),
  subject: z.string(),
  publicAuthority: z.string().optional(),
  filedDate: z.string(),
  deadlineDate: z.string().optional(),
  transferredTo: z.string().optional(),
  status: z.enum(["received", "forwarded", "under_review", "replied", "appeal", "closed"]),
  isFirstAppeal: z.boolean().default(false),
  /** RTI Act 2005 §7: true when 30-day deadline has passed with no response */
  isOverdue: z.boolean().default(false),
});
export const RTISummaryListSchema = z.array(RTISummarySchema);

// Projects schemas
export const ProjectsDashboardSchema = z.object({
  totalProjects: z.number().default(0),
  onTrackPct: z.number().default(0),
  delayed: z.number().default(0),
  totalOutlay: z.number().default(0),
});

export const ProjectSummarySchema = z.object({
  id: z.string(),
  projectCode: z.string(),
  name: z.string(),
  scheme: z.string().optional(),
  department: z.string().optional(),
  startDate: z.string(),
  expectedEndDate: z.string().optional(),
  totalBudget: z.number(),
  expenditure: z.number().default(0),
  completionPct: z.number().default(0),
  status: z.enum(["planning", "active", "on_hold", "completed", "cancelled", "delayed"]),
  rag: z.enum(["green", "amber", "red"]).default("green"),
});
export const ProjectSummaryListSchema = z.array(ProjectSummarySchema);

export const ProjectDetailSchema = ProjectSummarySchema.extend({
  description: z.string().optional(),
  milestones: z.array(z.object({
    id: z.string(),
    title: z.string(),
    dueDate: z.string(),
    completedDate: z.string().optional(),
    status: z.enum(["pending", "completed", "delayed"]),
  })).default([]),
  fundReleases: z.array(z.object({
    id: z.string(),
    releaseDate: z.string(),
    amount: z.number(),
    remarks: z.string().optional(),
  })).default([]),
});

export const MilestoneSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  title: z.string(),
  dueDate: z.string(),
  completedDate: z.string().optional(),
  status: z.enum(["pending", "completed", "delayed"]),
  remarks: z.string().optional(),
});
export const MilestoneSummaryListSchema = z.array(MilestoneSummarySchema);

export const FundReleaseSummarySchema = z.object({
  id: z.string(),
  releaseNo: z.string(),
  projectId: z.string(),
  schemeId: z.string().optional(),
  projectName: z.string(),
  amount: z.number(),
  releaseDate: z.string(),
  releasedBy: z.string().optional(),
  installmentNo: z.number().optional(),
  remarks: z.string().optional(),
  status: z.enum(["pending", "sanctioned", "returned", "released", "utilized"]),
});
export const FundReleaseSummaryListSchema = z.array(FundReleaseSummarySchema);

export const SchemeSummarySchema = z.object({
  id: z.string(),
  schemeCode: z.string(),
  name: z.string(),
  ministry: z.string().optional(),
  department: z.string().optional(),
  fundingType: z.enum(["central", "state", "centrally_sponsored", "external"]),
  // GAP2-PROJECTS-SCHEMES-MONEY-04: money is bigint MINOR units (paise) as a
  // string end to end, matching getSchemeDetail and grant-service. The list
  // previously returned whole-rupee numbers (minorToAmount), a 100x hazard
  // vs the detail endpoint; both now use the same unit + formatMoney.
  totalAllocation: zMoneyMinorString,
  releasedAmount: zMoneyMinorString,
  projectCount: z.number().default(0),
  status: z.enum(["active", "completed", "cancelled"]),
});
export const SchemeSummaryListSchema = z.array(SchemeSummarySchema);

// COMP-016: GET /v1/projects/schemes/:id response shape. See
// packages/types/src/index.ts's SchemeDetail for why this is not just
// SchemeSummarySchema.extend({...}) -- different money-unit convention
// (minor-unit strings, not converted rupee numbers).
export const SchemeDetailProjectSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  status: z.string(),
  budgetMinor: z.string(),
});
export const SchemeDetailSchema = z.object({
  id: z.string(),
  schemeCode: z.string(),
  name: z.string(),
  fundingType: z.enum(["central", "state", "centrally_sponsored", "external"]),
  fundingPattern: z.string(),
  sanctionRef: z.string().optional(),
  totalOutlayMinor: z.string(),
  releasedMinor: z.string(),
  utilisedMinor: z.string(),
  utilisationPct: z.number(),
  status: z.enum(["active", "completed", "cancelled"]),
  projects: z.array(SchemeDetailProjectSchema),
  // COMP-016 follow-up (migration 0021): see SchemeDetail in
  // packages/types/src/index.ts for why these 5 are optional, not nullable.
  nodalOfficer: z.string().optional(),
  department: z.string().optional(),
  beneficiaries: z.number().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

// Grants schemas
export const GrantsDashboardSchema = z.object({
  totalGrants: z.number().default(0),
  disbursedAmount: z.number().default(0),
  pendingUCs: z.number().default(0),
  totalGrantees: z.number().default(0),
  /** G-03 compliance monitoring: number of approved grants past their reporting deadline */
  overdueGrants: z.number().default(0),
  overdueGrantIds: z.array(z.string()).default([]),
});

export const GrantSummarySchema = z.object({
  id: z.string(),
  grantNo: z.string(),
  title: z.string(),
  grantor: z.string().optional(),
  granteeId: z.string().optional(),
  granteeName: z.string().optional(),
  /** GAP-GRANTS-LIST-03: beneficiary type and whether granteeName is the server-masked form (natural persons). */
  granteeType: z.string().optional(),
  granteeNameMasked: z.boolean().optional(),
  totalAmount: z.number(),
  disbursedAmount: z.number().default(0),
  pendingAmount: z.number().default(0),
  sanctionDate: z.string(),
  purpose: z.string().optional(),
  status: z.enum(["active", "completed", "suspended", "cancelled"]),
});
export const GrantSummaryListSchema = z.array(GrantSummarySchema);

export const GrantDetailSchema = GrantSummarySchema.extend({
  conditions: z.string().optional(),
  installments: z.array(z.object({
    id: z.string(),
    installmentNo: z.number(),
    amount: z.number(),
    scheduledDate: z.string(),
    releasedDate: z.string().optional(),
    status: z.enum(["pending", "released", "utilized"]),
  })).default([]),
  ucs: z.array(z.object({
    id: z.string(),
    ucNo: z.string(),
    amount: z.number(),
    period: z.string(),
    status: z.string(),
  })).default([]),
});

export const GranteeSummarySchema = z.object({
  id: z.string(),
  granteeCode: z.string(),
  name: z.string(),
  type: z.enum(["individual", "institution", "society", "mission"]),
  registrationNo: z.string().optional(),
  panNo: z.string().optional(),
  contactPerson: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  activeGrants: z.number().default(0),
  totalGrantsReceived: z.number().default(0),
  ucCompliancePct: z.number().default(0),
});
export const GranteeSummaryListSchema = z.array(GranteeSummarySchema);

// GAP-GRANTS-GRANTEES-04: single-grantee read for the grantee detail route.
export const GranteeDetailSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(["individual", "institution", "society", "mission"]),
  category: z.string().nullish(),
  geography: z.string().nullish(),
  status: z.string(),
  incomeAnnualMinor: z.string().nullish(),
  registrationNo: z.string().nullish(),
  panNo: z.string().nullish(),
});

export const GrantInstallmentSummarySchema = z.object({
  id: z.string(),
  grantId: z.string(),
  grantNo: z.string(),
  /** null when the grantee could not be resolved (never a placeholder string). */
  granteeName: z.string().nullable(),
  installmentNo: z.number(),
  /** Minor units (paise). */
  amount: z.number(),
  scheduledDate: z.string(),
  releasedDate: z.string().optional(),
  status: z.enum(["pending", "released", "utilized"]),
  /** GAP-GRANTS-INSTALLMENTS-03: release eligibility of the grant (application + scheme). Absent on older services. */
  grantStatus: z.enum(["active", "completed", "suspended", "cancelled"]).optional(),
  /** GAP-GRANTS-INSTALLMENTS-03: last 4 digits of the payee's registered account; null when none is registered. */
  payeeAccountLast4: z.string().nullable().optional(),
  payeeIfsc: z.string().nullable().optional(),
});
export const GrantInstallmentSummaryListSchema = z.array(GrantInstallmentSummarySchema);

export const GrantReleaseSchema = z.object({
  id: z.string(),
  releaseNo: z.string(),
  grantId: z.string(),
  grantNo: z.string(),
  granteeName: z.string().nullable(),
  amount: z.number(),
  releaseDate: z.string(),
  bankRef: z.string().optional(),
  status: z.enum(["pending", "processed", "credited"]),
});
export const GrantReleaseListSchema = z.array(GrantReleaseSchema);

export const GrantUtilizationSchema = z.object({
  id: z.string(),
  ucNo: z.string(),
  grantId: z.string(),
  grantNo: z.string(),
  granteeName: z.string(),
  amount: z.number(),
  periodFrom: z.string(),
  periodTo: z.string(),
  submittedDate: z.string().optional(),
  verifiedDate: z.string().optional(),
  status: z.enum(["pending", "submitted", "verified", "rejected"]),
});
export const GrantUtilizationListSchema = z.array(GrantUtilizationSchema);

// Establishment schemas
export const EstabDashboardSchema = z.object({
  // Neither count defaults here: a default would turn "this service did not send the field" into
  // a numeric 0 before the web mapper runs, so its filesPending -> filesActive fallback could never
  // fire (new web, estab-service not yet redeployed, would show 0 Active Files). The mapper
  // (apps/web/src/app/_data/loaders.ts mapEstabDashboard) resolves filesActive ?? filesPending ?? 0.
  filesActive: z.number().optional(),
  /** Deprecated alias of filesActive (same value), kept so older clients keep working. */
  filesPending: z.number().optional(),
  meetingsToday: z.number().default(0),
  vehiclesInUse: z.number().default(0),
  complianceItemsDue: z.number().default(0),
  slaBreached: z.number().default(0),
  dakPending: z.number().default(0),
  avgPendencyDays: z.number().default(0),
  // GAP-ESTAB-DASHBOARD-05: the pendency snapshot's own figures (not repeats of a stat tile).
  /** Files open at any stage: every status except closed, archived and disposed. */
  openFiles: z.number().default(0),
  /** Whole IST days since creation of the oldest open file; 0 when none is open. */
  oldestPendencyDays: z.number().default(0),
});

export const EstabFileSummarySchema = z.object({
  id: z.string(),
  fileNo: z.string(),
  subject: z.string(),
  classification: z.enum(["top_secret", "secret", "confidential", "restricted", "unclassified"]),
  department: z.string().optional(),
  createdBy: z.string(),
  createdDate: z.string(),
  currentHolder: z.string().optional(),
  status: z.enum(["draft", "active", "pending", "closed", "transferred", "archived", "disposed"]),
  tags: z.array(z.string()).default([]),
});
export const EstabFileSummaryListSchema = z.array(EstabFileSummarySchema);

/**
 * GET /v1/estab/files/:id as estab-service actually sends it (FileDetailDto in
 * services/estab-service/src/modules/files/queries.ts). This is the WIRE contract, not the
 * mapped EstabFileDetail the pages read: it used to extend EstabFileSummarySchema, which
 * describes the mapped shape (a required createdBy/createdDate that the service never sends,
 * a classification enum without "public", a status enum without "closed"/"draft", a
 * non-null officer name), so every real payload failed the gate and the page showed its load
 * error. Fields the mapper reads (mapEstabFileDetail) must be declared here: zod strips the
 * rest, which is how noteType, noteStatus, eSigned, signedAt, dakNo, dueBy and the movement
 * trail were being dropped before they reached the page (GAP-ESTAB-FILES-DETAIL-05/06).
 * Officer names are null when the service cannot resolve them (the web shows the localised
 * "Unknown employee"), so they are nullable here. Status and classification stay open
 * strings: the mapper normalises the vocabulary and a new server value must not blank the page.
 */
export const EstabFileDetailSchema = z.object({
  id: z.string(),
  fileNo: z.string(),
  subject: z.string(),
  classification: z.string().default("public"),
  status: z.string().default("active"),
  dept: z.string().nullish(),
  department: z.string().nullish(),
  createdAt: z.string().nullish(),
  createdDate: z.string().nullish(),
  createdByName: z.string().nullish(),
  currentWith: z.string().nullish(),
  currentHolder: z.string().nullish(),
  dakNo: z.string().nullish(),
  dueBy: z.string().nullish(),
  dueDate: z.string().nullish(),
  noteSheets: z.array(z.object({
    id: z.string(),
    author: z.string().nullish(),
    content: z.string(),
    timestamp: z.string(),
    type: z.enum(["note", "order", "remark"]).default("note"),
    noteType: z.string().nullish(),
    noteStatus: z.string().nullish(),
    eSigned: z.boolean().default(false),
    signedAt: z.string().nullish(),
  })).default([]),
  movementHistory: z.array(z.object({
    id: z.string(),
    fromOfficerId: z.string().nullish(),
    toOfficerId: z.string(),
    action: z.string().nullish(),
    remarks: z.string().nullish(),
    status: z.string().nullish(),
    movedAt: z.string(),
  })).default([]),
  dispatchHistory: z.array(z.object({
    id: z.string(),
    dispatchedTo: z.string(),
    dispatchedBy: z.string().nullish(),
    timestamp: z.string(),
    remarks: z.string().nullish(),
  })).default([]),
  attachments: z.array(z.object({
    id: z.string(),
    fileName: z.string(),
    fileType: z.string(),
    size: z.number(),
    uploadedAt: z.string(),
  })).default([]),
});

export const MeetingSummarySchema = z.object({
  id: z.string(),
  meetingNo: z.string(),
  title: z.string(),
  type: z.enum(["cabinet", "committee", "department", "review", "external"]),
  scheduledDate: z.string(),
  scheduledTime: z.string().optional(),
  venue: z.string().optional(),
  chairperson: z.string().optional(),
  attendeesCount: z.number().default(0),
  agendaItemsCount: z.number().default(0),
  status: z.enum(["scheduled", "in_progress", "completed", "cancelled", "postponed"]),
});
export const MeetingSummaryListSchema = z.array(MeetingSummarySchema);

export const MeetingDetailSchema = MeetingSummarySchema.extend({
  // Owner decision #30: the meeting-service meeting whose minutes workflow produces this meeting's MOM.
  governanceMeetingId: z.string().uuid().nullable().optional(),
  agenda: z.array(z.object({
    id: z.string(),
    itemNo: z.number(),
    title: z.string(),
    description: z.string().optional(),
    decision: z.string().optional(),
  })).default([]),
  minutes: z.string().optional(),
  attendees: z.array(z.object({
    name: z.string(),
    designation: z.string().optional(),
    present: z.boolean().default(true),
  })).default([]),
  actionPoints: z.array(z.object({
    id: z.string(),
    description: z.string(),
    assignedTo: z.string(),
    dueDate: z.string().optional(),
    status: z.enum(["pending", "completed"]),
  })).default([]),
});

/**
 * GAP-ESTAB-VEHICLES-NEW-01: the request contract of POST /v1/estab/vehicles, shared by the
 * estab-service validator and the web "Add vehicle" form so the two cannot drift apart.
 * `ev` is how an electric vehicle is stored and posted; the summary below reports it as "electric".
 */
export const ESTAB_VEHICLE_FUEL_TYPES = ["petrol", "diesel", "cng", "ev"] as const;
export const EstabCreateVehicleBodySchema = z.object({
  regNo:       z.string().min(1),
  makeModel:   z.string().min(1),
  fuelType:    z.enum(ESTAB_VEHICLE_FUEL_TYPES).default("petrol"),
  allocatedTo: z.string().uuid().optional(),
});
export type EstabCreateVehicleBody = z.infer<typeof EstabCreateVehicleBodySchema>;

export const VehicleSummarySchema = z.object({
  id: z.string(),
  vehicleNo: z.string(),
  make: z.string(),
  model: z.string(),
  type: z.enum(["sedan", "suv", "bus", "van", "truck", "ambulance", "other"]),
  assignedTo: z.string().optional(),
  // GAP-ESTAB-VEHICLES-02: best-effort display name for `assignedTo` (an hrms
  // employee id), resolved server-side via the estab→hrms employee-summaries
  // enrichment (same pattern as quarter-allotments' employeeName). Optional:
  // absent when the directory lookup fails, so the UI falls back to "—"
  // (never the raw UUID).
  assignedToName: z.string().optional(),
  driverName: z.string().optional(),
  fuelType: z.enum(["petrol", "diesel", "cng", "electric"]),
  status: z.enum(["available", "in_use", "maintenance", "reserved", "disposed"]),
  lastServiceDate: z.string().optional(),
  nextServiceDue: z.string().optional(),
  odometerKm: z.number().default(0),
});
export const VehicleSummaryListSchema = z.array(VehicleSummarySchema);

export const GuesthouseBookingSummarySchema = z.object({
  id: z.string(),
  bookingNo: z.string(),
  guestName: z.string(),
  designation: z.string().optional(),
  department: z.string().optional(),
  checkInDate: z.string(),
  checkOutDate: z.string(),
  roomType: z.string().optional(),
  roomNo: z.string().optional(),
  purposeOfVisit: z.string().optional(),
  status: z.enum(["pending", "confirmed", "checked_in", "checked_out", "cancelled", "rejected"]),
  /** Officer who raised the booking (maker); the approver must be someone else. */
  requestedBy: z.string().optional(),
  decisionReason: z.string().optional(),
});
export const GuesthouseBookingSummaryListSchema = z.array(GuesthouseBookingSummarySchema);

export const LibraryBookSummarySchema = z.object({
  id: z.string(),
  accessionNo: z.string(),
  title: z.string(),
  author: z.string().optional(),
  isbn: z.string().optional(),
  category: z.string().optional(),
  copiesTotal: z.number(),
  copiesAvailable: z.number(),
  status: z.enum(["available", "unavailable", "withdrawn"]),
});
export const LibraryBookSummaryListSchema = z.array(LibraryBookSummarySchema);

export const LibraryIssueSummarySchema = z.object({
  id: z.string(),
  bookId: z.string(),
  bookTitle: z.string().optional(),
  borrowerRef: z.string(),
  issuedAt: z.string(),
  dueAt: z.string(),
  returnedAt: z.string().optional(),
  status: z.enum(["issued", "returned", "overdue"]),
  // Owner decision #29 (GAP-ESTAB-LIBRARY-ISSUES-05): renewals and the condition a book came back in.
  renewalCount: z.number().int().nonnegative().optional(),
  returnCondition: z.enum(["good", "fair", "damaged"]).optional(),
  returnNotes: z.string().optional(),
});
export const LibraryIssueSummaryListSchema = z.array(LibraryIssueSummarySchema);

export const ComplianceSummarySchema = z.object({
  id: z.string(),
  complianceCode: z.string(),
  title: z.string(),
  category: z.string(),
  frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "annual", "one_time"]),
  dueDate: z.string(),
  assignedTo: z.string().optional(),
  // GAP-ESTAB-COMPLIANCE-04: best-effort display name for `assignedTo` (an hrms
  // employee id), resolved server-side. Absent when unresolvable; the web shows
  // "Unknown employee", never the id.
  assignedToName: z.string().optional(),
  status: z.enum(["pending", "complied", "overdue", "not_applicable"]),
  lastCompliedDate: z.string().optional(),
  remarks: z.string().optional(),
});
export const ComplianceSummaryListSchema = z.array(ComplianceSummarySchema);

// Asset schemas
// GAP-ASSETS-DASHBOARD-03: paise on the wire are a digit string (a JS number
// loses precision above 2^53); a plain number is still accepted for older payloads.
const AssetMinorSchema = z.union([z.string().regex(/^\d+$/), z.number()]);
export const AssetDashboardSchema = z.object({
  totalAssets: z.number().default(0),
  fixedAssets: z.number().default(0),
  infraAssets: z.number().default(0),
  underMaintenance: z.number().default(0),
  dueForDisposal: z.number().default(0),
  taggedAssets: z.number().default(0),
  netBlock: AssetMinorSchema.default("0"),
  recentGrnAssets: z.array(z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    acquisitionDate: z.string(),
    acquisitionCost: AssetMinorSchema,
  })).default([]),
});

export const AssetSummarySchema = z.object({
  id: z.string(),
  assetCode: z.string(),
  name: z.string(),
  category: z.string(),
  type: z.enum(["fixed", "infra", "movable", "it", "vehicle", "other"]),
  purchaseDate: z.string(),
  purchaseCost: z.number(),
  currentValue: z.number(),
  location: z.string().optional(),
  assignedTo: z.string().optional(),
  department: z.string().optional(),
  status: z.enum(["active", "in_use", "maintenance", "disposed", "condemned"]),
  condition: z.enum(["excellent", "good", "fair", "poor"]).optional(),
});
export const AssetSummaryListSchema = z.array(AssetSummarySchema);

export const AssetDetailSchema = AssetSummarySchema.extend({
  description: z.string().optional(),
  serialNo: z.string().optional(),
  warrantyExpiry: z.string().optional(),
  depreciationSchedule: z.array(z.object({
    year: z.number(),
    openingValue: z.number(),
    depreciationAmount: z.number(),
    closingValue: z.number(),
    rate: z.number(),
  })).default([]),
  maintenanceHistory: z.array(z.object({
    id: z.string(),
    date: z.string(),
    type: z.string(),
    description: z.string(),
    cost: z.number(),
    vendor: z.string().optional(),
  })).default([]),
});

export const MaintenanceSummarySchema = z.object({
  id: z.string(),
  assetId: z.string(),
  assetCode: z.string(),
  assetName: z.string(),
  maintenanceType: z.enum(["preventive", "corrective", "amc", "breakdown"]),
  scheduledDate: z.string(),
  completedDate: z.string().optional(),
  vendor: z.string().optional(),
  estimatedCost: z.number().default(0),
  actualCost: z.number().default(0),
  status: z.enum(["scheduled", "in_progress", "completed", "cancelled", "overdue"]),
  remarks: z.string().optional(),
});
export const MaintenanceSummaryListSchema = z.array(MaintenanceSummarySchema);

// Stock schemas
export const StockDashboardSchema = z.object({
  totalSKUs: z.number().default(0),
  lowStockAlerts: z.number().default(0),
  // GAP-STOCK-DASHBOARD-04: real stock-out count from the dashboard query.
  stockOuts: z.number().default(0),
  grnsThisMonth: z.number().default(0),
  // GAP2-STOCK-DASHBOARD-01: inventory valuation is a bigint-paise string
  // (money is bigint minor units end-to-end). Carrying it as a float lost
  // precision past Number.MAX_SAFE_INTEGER paise. formatMoney() accepts strings.
  inventoryValue: z.string().default("0"),
});

export const StockItemSummarySchema = z.object({
  id: z.string(),
  itemCode: z.string(),
  name: z.string(),
  category: z.string(),
  unit: z.string(),
  currentStock: z.number(),
  minStockLevel: z.number().default(0),
  maxStockLevel: z.number().optional(),
  unitCost: z.number(),
  totalValue: z.number(),
  warehouseLocation: z.string().optional(),
  isLowStock: z.boolean().default(false),
  lastReceivedDate: z.string().optional(),
  lastIssuedDate: z.string().optional(),
});
export const StockItemSummaryListSchema = z.array(StockItemSummarySchema);

export const StockItemDetailSchema = StockItemSummarySchema.extend({
  description: z.string().optional(),
  hsnCode: z.string().optional(),
  gstRate: z.number().optional(),
  stockLedger: z.array(z.object({
    id: z.string(),
    date: z.string(),
    type: z.enum(["receipt", "issue", "transfer", "adjustment", "other"]),
    quantity: z.number(),
    direction: z.enum(["in", "out"]).default("in"),
    signedQuantity: z.number().default(0),
    unitCost: z.number(),
    totalValue: z.number(),
    referenceNo: z.string().optional(),
    party: z.string().optional(),
    balance: z.number(),
  })).default([]),
});

export const StockLedgerEntrySchema = z.object({
  id: z.string(),
  itemCode: z.string(),
  itemName: z.string(),
  date: z.string(),
  type: z.enum(["receipt", "issue", "transfer", "adjustment", "other"]),
  quantity: z.number(),
  direction: z.enum(["in", "out"]).default("in"),
  signedQuantity: z.number().default(0),
  unitCost: z.number(),
  totalValue: z.number(),
  referenceNo: z.string().optional(),
  party: z.string().optional(),
  warehouseLocation: z.string().optional(),
  balance: z.number(),
});

// ── Audit schemas ─────────────────────────────────────────────────────────────

export const AuditDashboardSchema = z.object({
  openObservations: z.number().default(0),
  riskRegisterItems: z.number().default(0),
  cagParas: z.number().default(0),
  compliancePct: z.number().default(0),
});

export const AuditObservationSummarySchema = z.object({
  id: z.string(),
  observationNo: z.string(),
  title: z.string(),
  type: z.enum(["internal", "cag", "statutory", "concurrent"]),
  severity: z.enum(["critical", "major", "minor", "observation"]),
  department: z.string().optional(),
  auditPeriod: z.string().optional(),
  raisedDate: z.string(),
  dueDate: z.string().optional(),
  status: z.enum(["open", "replied", "partially_closed", "closed", "compliance_pending"]),
  para: z.string().optional(),
  // Money value in minor units (paise) — the formatMoney() contract. Without this
  // key zod strips it from the list response.
  amount: z.number().optional(),
});
export const AuditObservationSummaryListSchema = z.array(AuditObservationSummarySchema);

export const AuditObservationDetailSchema = AuditObservationSummarySchema.extend({
  description: z.string().optional(),
  amount: z.number().optional(),
  recommendations: z.string().optional(),
  replies: z.array(z.object({
    id: z.string(),
    repliedBy: z.string(),
    content: z.string(),
    repliedAt: z.string(),
    acceptedByAuditor: z.boolean().optional(),
  })).default([]),
  closureDetails: z.string().optional(),
});

export const RiskSummarySchema = z.object({
  id: z.string(),
  riskCode: z.string(),
  title: z.string(),
  category: z.enum(["financial", "operational", "compliance", "reputational", "strategic", "it"]),
  likelihood: z.enum(["rare", "unlikely", "possible", "likely", "almost_certain"]),
  impact: z.enum(["negligible", "minor", "moderate", "major", "catastrophic"]),
  riskScore: z.number(),
  owner: z.string().optional(),
  mitigationStatus: z.enum(["not_started", "in_progress", "implemented", "accepted"]),
  reviewDate: z.string().optional(),
  status: z.enum(["open", "mitigated", "closed", "escalated"]),
});
export const RiskSummaryListSchema = z.array(RiskSummarySchema);

export const AuditPlanItemSchema = z.object({
  id: z.string(),
  auditUnit: z.string(),
  department: z.string(),
  type: z.enum(["routine", "special", "compliance", "performance"]),
  // GAP-AUDIT-PLAN-01 / PLAN-03: the parent audit_plans row carries the
  // planner-entered plan number, title and chosen risk level. These are
  // projected via a join in audit-service queries.listPlanItems. Optional so
  // the contract stays backward-compatible with any producer that does not
  // yet join to the parent plan.
  planNo: z.string().optional(),
  title: z.string().optional(),
  riskLevel: z.enum(["low", "medium", "high"]).optional(),
  // GAP-AUDIT-PLAN-05: parent plan id for the plan-level defer/complete actions.
  planId: z.string().optional(),
  plannedFrom: z.string(),
  plannedTo: z.string(),
  auditorTeam: z.string().optional(),
  status: z.enum(["planned", "in_progress", "completed", "deferred"]),
});
export const AuditPlanListSchema = z.array(AuditPlanItemSchema);

export const AuditComplianceItemSchema = z.object({
  id: z.string(),
  lawOrRule: z.string(),
  section: z.string().optional(),
  requirement: z.string(),
  frequency: z.string(),
  dueDate: z.string(),
  department: z.string().optional(),
  status: z.enum(["complied", "pending", "overdue", "na"]),
  evidence: z.string().optional(),
});
export const AuditComplianceListSchema = z.array(AuditComplianceItemSchema);

export const AuditExportJobSchema = z.object({
  id: z.string(),
  jobType: z.string(),
  requestedBy: z.string(),
  requestedAt: z.string(),
  completedAt: z.string().optional(),
  format: z.enum(["pdf", "xlsx", "csv"]),
  status: z.enum(["queued", "processing", "completed", "failed"]),
  downloadUrl: z.string().optional(),
  // GAP-AUDIT-EXPORTS-04: optional distinguishing metadata (additive).
  periodFrom: z.string().optional(),
  periodTo: z.string().optional(),
  rowCount: z.number().nullable().optional(),
  includesPii: z.boolean().optional(),
});
export const AuditExportJobListSchema = z.array(AuditExportJobSchema);

export const CagParaSummarySchema = z.object({
  id: z.string(),
  // GAP-AUDIT-CAG-04: display fields are nullish — a para row need not carry a
  // human report year / department name; GAP-AUDIT-CAG-01: totals optional.
  reportYear: z.string().nullish(),
  paraNo: z.string().optional(),
  department: z.string().nullish(),
  totalParas: z.number().optional(),
  settled: z.number().optional(),
  pending: z.number().optional(),
  // GAP-AUDIT-CAG-03: a missing status is mapped to "unknown" by the loader, not a payload failure.
  status: z.string().nullish(),
});
export const CagParaSummaryListSchema = z.array(CagParaSummarySchema);

export const VigilanceCaseSummarySchema = z.object({
  id: z.string(),
  caseNo: z.string(),
  officer: z.string(),
  charges: z.string(),
  // GAP-AUDIT-VIGILANCE-04: accept any (or missing) stage/outcome at the
  // boundary; the loader maps unrecognised or null values to "unknown" and keeps
  // the raw string, instead of one new backend stage failing the whole payload.
  inquiryStatus: z.string().nullish(),
  outcome: z.string().nullish(),
});
export const VigilanceCaseSummaryListSchema = z.array(VigilanceCaseSummarySchema);

export const InvestigationSummarySchema = z.object({
  id: z.string(),
  caseId: z.string(),
  subject: z.string(),
  assignedTo: z.string(),
  started: z.string(),
  findings: z.string(),
  // GAP-AUDIT-INVESTIGATION-04: accept any status string at the boundary; the
  // loader normalizes unmodelled values to "unknown" instead of letting a new
  // backend status (e.g. on_hold) fail the entire payload into an error state.
  status: z.string(),
  closeOutcome: z.string().nullish(),
  closeReason: z.string().nullish(),
  closedAt: z.string().nullish(),
});
export const InvestigationSummaryListSchema = z.array(InvestigationSummarySchema);

// ── Legal schemas ─────────────────────────────────────────────────────────────

export const LegalDashboardSchema = z.object({
  activeCases: z.number().default(0),
  hearingsThisWeek: z.number().default(0),
  ordersPending: z.number().default(0),
  // null = "cannot be computed from recorded data" (the web renders a dash).
  opinionsDue: z.number().nullable().default(null),
  disposedCases: z.number().default(0),
  totalCases: z.number().default(0),
});

// The service omits unset fields, but a null from any producer must not fail the
// whole payload: normalise null -> undefined so consumers see the typed shape.
const optText = z.string().nullish().transform((v) => v ?? undefined);

export const LegalCaseSummarySchema = z.object({
  id: z.string(),
  caseNo: z.string(),
  title: z.string(),
  court: z.string(),
  type: z.enum(["civil", "criminal", "arbitration", "tribunal", "writ", "appeal", "other"]),
  // GAP-LEGAL-CASES-NEW-01: free-text dispute description; optional so legacy rows
  // without a subject still parse cleanly.
  subject: optText,
  filedDate: z.string(),
  department: optText,
  petitioner: optText,
  respondent: optText,
  advocateName: optText,
  nextHearingDate: optText,
  // The service persists pending | disposed | appealed | stayed | settled; the
  // remaining values are kept for older producers.
  status: z.enum(["pending", "active", "disposed", "stayed", "transferred", "dismissed", "settled", "appealed"]),
});
export const LegalCaseSummaryListSchema = z.array(LegalCaseSummarySchema);

export const LegalCaseDetailSchema = LegalCaseSummarySchema.extend({
  description: optText,
  // Owner decision #12 (F3): privileged/confidential flag. Absent on older producers => not privileged.
  privileged: z.boolean().default(false),
  // Owner decision #10 (F3): false = the court was typed as "Other" (unverified). Left undefined (unknown)
  // when a producer does not send it, so a legacy payload never shows a false "Unverified court" marker.
  courtVerified: z.boolean().optional(),
  // Owner decision #14: the linked empanelled-advocate id (advocateName already carries the display name).
  advocateId: optText,
  hearings: z.array(z.object({
    id: z.string(),
    date: z.string(),
    court: z.string(),
    purpose: optText,
    outcome: optText,
    nextDate: optText,
  })).default([]),
  orders: z.array(z.object({
    id: z.string(),
    date: z.string(),
    orderNo: optText,
    // GAP-LEGAL-CASES-DETAIL-01: pass orderType through so the detail page can
    // separate affidavit filings from court orders.
    orderType: optText,
    summary: z.string(),
    complianceRequired: z.boolean().default(false),
    complianceDeadline: optText,
    status: z.enum(["pending", "complied", "appealed"]),
  })).default([]),
});

export const HearingSummarySchema = z.object({
  id: z.string(),
  caseId: z.string(),
  caseNo: z.string(),
  caseTitle: z.string(),
  court: z.string(),
  date: z.string(),
  time: z.string().optional(),
  purpose: z.string().optional(),
  outcome: z.string().optional(),
  nextDate: z.string().optional(),
  status: z.enum(["scheduled", "completed", "adjourned", "cancelled"]),
});
export const HearingSummaryListSchema = z.array(HearingSummarySchema);

export const CourtOrderSummarySchema = z.object({
  id: z.string(),
  caseId: z.string(),
  caseNo: z.string(),
  court: z.string(),
  orderDate: z.string(),
  orderNo: z.string().optional(),
  orderType: z.string().optional(),
  summary: z.string(),
  complianceRequired: z.boolean().default(false),
  complianceDeadline: z.string().optional(),
  department: z.string().optional(),
  status: z.enum(["pending", "complied", "appealed", "stayed"]),
});
export const CourtOrderSummaryListSchema = z.array(CourtOrderSummarySchema);

// GAP2-LEGAL-COURT-ORDERS-10: page-aware court-order response. `total` is the
// true tenant count and `stats` are computed server-side over the full set so
// the "Contempt Risk" tile is not derived from a 50-row page slice.
export const CourtOrderStatsSchema = z.object({
  total: z.number().int().nonnegative(),
  pendingCompliance: z.number().int().nonnegative(),
  complied: z.number().int().nonnegative(),
  contemptRisk: z.number().int().nonnegative(),
});
export const CourtOrderPageSchema = z.object({
  items: CourtOrderSummaryListSchema,
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  stats: CourtOrderStatsSchema,
});

export const LegalOpinionSummarySchema = z.object({
  id: z.string(),
  opinionNo: z.string(),
  subject: z.string(),
  requestedBy: z.string(),
  requestDate: z.string(),
  dueDate: z.string().optional(),
  advisorName: z.string().optional(),
  status: z.enum(["pending", "draft", "issued", "revised"]),
  issuedDate: z.string().optional(),
});
export const LegalOpinionSummaryListSchema = z.array(LegalOpinionSummarySchema);
export const StockLedgerEntryListSchema = z.array(StockLedgerEntrySchema);

// ── Admin / Platform schemas ───────────────────────────────────────────────────

export const SessionSummarySchema = z.object({
  id: z.string(),
  userId: z.string(),
  userEmail: z.string(),
  userName: z.string().optional(),
  ipAddress: z.string().optional(),
  userAgent: z.string().optional(),
  createdAt: z.string(),
  lastActiveAt: z.string(),
  expiresAt: z.string(),
  mfaVerified: z.boolean().default(false),
  status: z.enum(["active", "expired", "revoked"]),
});
export const SessionSummaryListSchema = z.array(SessionSummarySchema);

// GAP-TENANT-ADMIN-SESSIONS-DETAIL-01: the raw single-session view returned by
// identity-service GET /identity/sessions/:id (SessionView in that service's
// sessions/domain.ts). Distinct from SessionSummary (the list projection):
// this is the by-id shape, with ip/device/mfaMethod/startedAt rather than the
// list's ipAddress/userAgent/mfaVerified. Optional fields are tolerant so the
// page never crashes if a field is absent.
export const SessionDetailSchema = z.object({
  id: z.string(),
  tenantId: z.string().optional(),
  userId: z.string(),
  userEmail: z.string(),
  userName: z.string().nullable().optional(),
  ip: z.string().nullable().optional(),
  device: z.string().nullable().optional(),
  userAgent: z.string().nullable().optional(),
  mfaMethod: z.string().nullable().optional(),
  trusted: z.boolean().optional(),
  status: z.enum(["active", "expired", "revoked"]),
  lastActiveAt: z.string(),
  startedAt: z.string().optional(),
  expiresAt: z.string().optional(),
});

export const BreakglassSummarySchema = z.object({
  id: z.string(),
  actor: z.string(),
  actorEmail: z.string(),
  reason: z.string(),
  resourceAccessed: z.string().optional(),
  startedAt: z.string(),
  endedAt: z.string().optional(),
  approvedBy: z.string().optional(),
  status: z.enum(["active", "ended", "auto_expired"]),
});
export const BreakglassSummaryListSchema = z.array(BreakglassSummarySchema);

export const APIKeySummarySchema = z.object({
  id: z.string(),
  keyName: z.string(),
  keyPrefix: z.string(),
  createdBy: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().optional(),
  expiresAt: z.string().optional(),
  scopes: z.array(z.string()).default([]),
  status: z.enum(["active", "expired", "revoked"]),
});
export const APIKeySummaryListSchema = z.array(APIKeySummarySchema);

export const InstallStepSummarySchema = z.object({
  id: z.string(),
  stepNo: z.number(),
  title: z.string(),
  description: z.string().optional(),
  isRequired: z.boolean().default(true),
  status: z.enum(["pending", "in_progress", "completed", "failed", "skipped"]),
  completedAt: z.string().optional(),
  errorMessage: z.string().optional(),
});
export const InstallStepSummaryListSchema = z.array(InstallStepSummarySchema);

export const NotificationPrefSummarySchema = z.object({
  id: z.string(),
  eventType: z.string(),
  module: z.string(),
  label: z.string(),
  emailEnabled: z.boolean().default(false),
  smsEnabled: z.boolean().default(false),
  inAppEnabled: z.boolean().default(true),
  webhookEnabled: z.boolean().default(false),
});
export const NotificationPrefSummaryListSchema = z.array(NotificationPrefSummarySchema);

export const UserDetailSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().optional(),
  // GAP-TENANT-ADMIN-USERS-DETAIL-04: surface the employee code the invite
  // dialog collects, when the backend returns it. Nullable + optional so
  // existing payloads without it still validate.
  empCode: z.string().nullable().optional(),
  roles: z.array(z.string()).default([]),
  mfaEnabled: z.boolean().default(false),
  lastLoginAt: z.string().optional(),
  // UAT-P1A-04: users.users_status_check (identity 0027) also allows
  // 'locked' and 'deactivated'; the older literals stay for compatibility.
  status: z.enum(["active", "inactive", "suspended", "pending_verification", "locked", "deactivated"]),
  // identity-service GET /identity/users/:id does not return createdAt;
  // requiring it failed every user detail page. Absent renders as "—".
  createdAt: z.string().optional(),
  sessions: z.array(z.object({
    id: z.string(),
    ipAddress: z.string().optional(),
    createdAt: z.string(),
    lastActiveAt: z.string(),
    status: z.string(),
  })).default([]),
});

export const RoleDetailSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  isSystemRole: z.boolean().default(false),
  permissions: z.array(z.object({
    module: z.string(),
    action: z.string(),
    resource: z.string().optional(),
    allowed: z.boolean(),
  })).default([]),
  userCount: z.number().default(0),
  // UAT-P1A-04: policy-service GET /policy/roles/:id does not return createdAt.
  createdAt: z.string().optional(),
});

export const SubscriptionSummarySchema = z.object({
  id: z.string(),
  plan: z.string(),
  status: z.enum(["active", "past_due", "cancelled", "trial", "suspended"]),
  // Nullable: the billing service has no real period/usage data yet and must
  // not fabricate it (null = unknown, rendered as an em dash).
  currentPeriodStart: z.string().nullable(),
  currentPeriodEnd: z.string().nullable(),
  userLimit: z.number().optional(),
  activeUsers: z.number().nullable(),
  moduleAccess: z.array(z.string()).default([]),
  billingEmail: z.string().optional(),
  amount: z.number().optional(),
  currency: z.string().nullable(),
  // GAP-BILLING-SUBSCRIPTIONS-03: plan name, subscription start, scheduled renewal (end) and the
  // plan price in paise as a string. Optional + nullable: unknown is null, never invented.
  planName: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
  renewalDate: z.string().nullable().optional(),
  amountMinor: z.string().nullable().optional(),
});

export const TenantModuleSchema = z.object({
  moduleKey: z.string(),
  moduleName: z.string(),
  enabled: z.boolean().default(true),
  enabledAt: z.string().optional(),
});
export const TenantModuleListSchema = z.array(TenantModuleSchema);

export const AdminUserSummarySchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().optional(),
  roles: z.array(z.string()).default([]),
  mfaEnabled: z.boolean().default(false),
  lastLoginAt: z.string().optional(),
  status: z.string(),
  createdAt: z.string(),
});
export const AdminUserSummaryListSchema = z.array(AdminUserSummarySchema);

export const AdminRoleSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  isSystemRole: z.boolean().default(false),
  userCount: z.number().default(0),
  // UAT-P1A-04: policy-service GET /policy/roles does not return createdAt.
  createdAt: z.string().optional(),
});
export const AdminRoleSummaryListSchema = z.array(AdminRoleSummarySchema);

export const TenantAuditEventSchema = z.object({
  id: z.string(),
  actor: z.string(),
  action: z.string(),
  resource: z.string().optional(),
  outcome: z.string(),
  timestamp: z.string(),
  ipAddress: z.string().optional(),
});
export const TenantAuditEventListSchema = z.array(TenantAuditEventSchema);

// ── Analytics / Reports schemas ───────────────────────────────────────────────

export const ReportDashboardItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  module: z.string(),
  value: z.number().optional(),
  unit: z.string().optional(),
  changePct: z.number().optional(),
  changeDirection: z.enum(["up", "down", "neutral"]).optional(),
});
export const ReportDashboardSchema = z.object({
  kpis: z.array(ReportDashboardItemSchema).default([]),
  summary: z.string().optional(),
});

export const ReportJobSummarySchema = z.object({
  id: z.string(),
  reportName: z.string(),
  module: z.string(),
  requestedBy: z.string(),
  requestedAt: z.string(),
  completedAt: z.string().optional(),
  format: z.enum(["pdf", "xlsx", "csv", "html"]),
  status: z.enum(["queued", "running", "completed", "failed"]),
  downloadUrl: z.string().optional(),
  rowCount: z.number().optional(),
});
export const ReportJobSummaryListSchema = z.array(ReportJobSummarySchema);

export const ReportJobDetailSchema = ReportJobSummarySchema.extend({
  parameters: z.record(z.string()).optional(),
  columns: z.array(z.string()).default([]),
  rows: z.array(z.record(z.string())).default([]),
  totalCount: z.number().default(0),
});

export const KPISummarySchema = z.object({
  id: z.string(),
  kpiName: z.string(),
  module: z.string(),
  targetValue: z.number(),
  currentValue: z.number(),
  unit: z.string(),
  achievementPct: z.number(),
  period: z.string(),
  trend: z.enum(["up", "down", "stable"]),
  status: z.enum(["on_track", "at_risk", "off_track"]),
});
export const KPISummaryListSchema = z.array(KPISummarySchema);

export const MISSummarySchema = z.object({
  module: z.string(),
  metrics: z.array(z.object({
    label: z.string(),
    value: z.string(),
    unit: z.string().optional(),
    change: z.string().optional(),
  })),
});
export const MISSummaryListSchema = z.array(MISSummarySchema);

// ── Knowledge / DMS schemas ───────────────────────────────────────────────────

export const KnowledgeDocSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  author: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
  tags: z.array(z.string()).default([]),
  status: z.enum(["draft", "under_review", "approved", "archived"]),
  accessLevel: z.enum(["public", "internal", "restricted", "confidential"]),
  fileType: z.string().optional(),
  fileSize: z.number().optional(),
  version: z.string().default("1.0"),
});
export const KnowledgeDocSummaryListSchema = z.array(KnowledgeDocSummarySchema);

// GAP2-KNOWLEDGE-DASHBOARD-CAP-01: repository-wide document aggregate (not
// page-capped) powering the dashboard StatCards + category chart.
export const KnowledgeDocsSummarySchema = z.object({
  total: z.number(),
  byStatus: z.record(z.string(), z.number()).default({}),
  byCategory: z.array(z.object({ category: z.string(), count: z.number() })).default([]),
  circulars: z.number(),
  active: z.number(),
  archived: z.number(),
});

export const KnowledgeRecordSchema = z.object({
  id: z.string(),
  recordNo: z.string(),
  title: z.string(),
  type: z.enum(["file", "correspondence", "register", "other"]),
  department: z.string().optional(),
  createdDate: z.string(),
  retentionPeriod: z.string().optional(),
  disposalDueDate: z.string().optional(),
  status: z.enum(["active", "inactive", "disposed", "transferred"]),
});
export const KnowledgeRecordListSchema = z.array(KnowledgeRecordSchema);

export const KnowledgeSearchResultSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  excerpt: z.string().optional(),
  relevanceScore: z.number().optional(),
  documentType: z.string().optional(),
  createdAt: z.string(),
  url: z.string().optional(),
});
export const KnowledgeSearchResultListSchema = z.array(KnowledgeSearchResultSchema);

// ── Notification schemas (enhanced) ──────────────────────────────────────────

export const NotificationItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  message: z.string(),
  module: z.string(),
  eventType: z.string(),
  recipient: z.string(),
  channel: z.enum(["email", "sms", "in_app", "webhook"]),
  status: z.enum(["sent", "pending", "failed", "read"]),
  createdAt: z.string(),
  readAt: z.string().optional(),
});
export const NotificationItemListSchema = z.array(NotificationItemSchema);

export const NotificationDeliverySchema = z.object({
  id: z.string(),
  notificationId: z.string(),
  notificationTitle: z.string(),
  recipient: z.string(),
  channel: z.enum(["email", "sms", "in_app", "webhook"]),
  attemptCount: z.number().default(1),
  deliveredAt: z.string().optional(),
  failureReason: z.string().optional(),
  status: z.enum(["pending", "delivered", "failed", "bounced"]),
});
export const NotificationDeliveryListSchema = z.array(NotificationDeliverySchema);

export const PayrollStructureListSchema = z.array(z.object({ id: z.string(), name: z.string() }));

// ── Finance schemas (extended — data-layer type-safety pass) ────────────────
// Mirrors the types of the same name in @civitasone/types — see that file's
// header comment for the confidence/evidence notes per type.

export const FinancePaymentDetailSchema = z.object({
  id: z.string(),
  billId: z.string(),
  amountMinor: z.string(),
  // GAP-FINANCE-PAYMENTS-DETAIL-06: same reference the register shows (optional: older payloads).
  eftRef: z.string().nullable().optional(),
  utr: z.string().nullable().optional(),
  mode: z.enum(["NEFT", "RTGS", "IMPS", "DBT", "PFMS", "cheque"]),
  status: z.string(),
  currency: z.string(),
  createdBy: z.string(),
  createdAt: z.string(),
});

export const FinanceInstrumentSummarySchema = z.object({
  id: z.string(),
  instrumentType: z.string(),
  instrumentNo: z.string(),
  bankAccountId: z.string().nullable(),
  bankName: z.string(),
  // Last four digits of the drawn-on account (GAP-FINANCE-TREASURY-CHEQUES-05);
  // never the full number. Present on the list route only.
  accountNoLast4: z.string().nullable().optional(),
  payee: z.string(),
  amountMinor: z.string(),
  currency: z.string(),
  issueDate: z.string(),
  status: z.enum(["issued", "presented", "cleared", "bounced", "cancelled", "stale"]),
  presentedAt: z.string().nullable(),
  clearedAt: z.string().nullable(),
  bouncedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  bounceReason: z.string().nullable(),
  // fp-finance-02: per-transition actors + lifecycle extras (optional: older payloads omit them).
  issuedBy: z.string().nullable().optional(),
  presentedBy: z.string().nullable().optional(),
  clearedBy: z.string().nullable().optional(),
  bouncedBy: z.string().nullable().optional(),
  cancelledBy: z.string().nullable().optional(),
  cancelReason: z.string().nullable().optional(),
  representCount: z.number().optional(),
  lastRepresentedAt: z.string().nullable().optional(),
  lastRepresentedBy: z.string().nullable().optional(),
  representReason: z.string().nullable().optional(),
  staledAt: z.string().nullable().optional(),
  staledBy: z.string().nullable().optional(),
  validUntil: z.string().nullable().optional(),
});
export const FinanceInstrumentSummaryListSchema = z.array(FinanceInstrumentSummarySchema);

export const BudgetOutcomeSummarySchema = z.object({
  id: z.string(),
  headId: z.string(),
  fy: z.string(),
  allocationId: z.string().nullable(),
  schemeId: z.string().nullable(),
  outputDesc: z.string(),
  outcomeDesc: z.string(),
  indicator: z.string(),
  unit: z.string(),
  polarity: z.string().optional(),
  baselineValue: z.string(),
  targetValue: z.string(),
  achievedValue: z.string(),
  achievementBps: z.string(),
  allocatedMinor: z.string(),
  currency: z.string(),
  status: z.string(),
  evaluationRating: z.string().nullable(),
  evaluationNote: z.string().nullable(),
  evaluatedBy: z.string().nullable(),
  evaluatedAt: z.string().nullable(),
  effectiveFrom: z.string(),
});
export const BudgetOutcomeSummaryListSchema = z.array(BudgetOutcomeSummarySchema);

export const AllocationDistributionSummarySchema = z.object({
  id: z.string(),
  allocationId: z.string(),
  fy: z.string(),
  headId: z.string(),
  fromOfficeId: z.string(),
  toOfficeId: z.string(),
  amountMinor: z.string(),
  currency: z.string(),
  conditions: z.string().nullable(),
  status: z.string(),
  effectiveFrom: z.string(),
  issuedBy: z.string().nullable(),
  acknowledgedBy: z.string().nullable(),
  acknowledgeNote: z.string().nullable(),
  // GAP-FINANCE-BUDGET-FUND-RELEASES-01: names from the finance office directory (null = not in it).
  fromOfficeName: z.string().nullable().optional(),
  toOfficeName: z.string().nullable().optional(),
  version: z.number(),
});
export const AllocationDistributionSummaryListSchema = z.array(AllocationDistributionSummarySchema);

// `enforce` was deliberately removed on the backend (DB column dropped in
// migrations/0067_drop_allocation_enforce.sql; allocation-routes.ts's own
// comment calls it a "misleading dead flag" that never worked as advertised)
// but this schema still required it — since GET /v1/finance/budget-allocations
// sends a plain 200 (no server-side sendValidated), the mismatch wasn't a
// 400: the frontend's own responseSchema.safeParse silently rejected every
// real row instead, collapsing the Allocation list to {data: [], source:
// "error"} the instant a tenant has real data.
export const FinanceBudgetAllocationSummarySchema = z.object({
  id: z.string(),
  headId: z.string(),
  // GAP-FINANCE-BUDGET-ALLOCATION-01: server-joined head label (null when the
  // head no longer resolves). Optional so an older finance-service still parses.
  headCode: z.string().nullable().optional(),
  headName: z.string().nullable().optional(),
  fy: z.string(),
  allocatedMinor: z.string(),
  committedMinor: z.string(),
  actualMinor: z.string(),
  availableMinor: z.string(),
});
export const FinanceBudgetAllocationSummaryListSchema = z.array(FinanceBudgetAllocationSummarySchema);

export const BudgetMonitoringTotalsSchema = z.object({
  count: z.number(),
  allocatedMinor: z.string(),
  committedMinor: z.string(),
  actualMinor: z.string(),
  availableMinor: z.string(),
  forecastYearEndMinor: z.string(),
  exceptions: z.record(z.string(), z.number()),
});

export const BudgetMonitoringSummarySchema = z.object({
  fy: z.string(),
  fractionElapsedBps: z.string(),
  totals: BudgetMonitoringTotalsSchema,
});

export const BudgetMonitoringLineSchema = z.object({
  id: z.string(),
  headId: z.string(),
  // GAP-FINANCE-BUDGET-MONITORING-02: server-joined head label.
  headCode: z.string().nullable().optional(),
  headName: z.string().nullable().optional(),
  fy: z.string(),
  allocatedMinor: z.string(),
  committedMinor: z.string(),
  actualMinor: z.string(),
  availableMinor: z.string(),
  burnRateBps: z.string(),
  utilisationBps: z.string(),
  forecastYearEndMinor: z.string(),
  exception: z.enum(["on_track", "over_committed", "under_utilised", "projected_overspend"]),
});
export const BudgetMonitoringLineListSchema = z.array(BudgetMonitoringLineSchema);

export const BudgetMonitoringLinesResponseSchema = z.object({
  fy: z.string(),
  asOf: z.string(),
  fractionElapsedBps: z.string(),
  totals: BudgetMonitoringTotalsSchema,
  lines: BudgetMonitoringLineListSchema,
});

export const VendorTdsEntrySchema = z.object({
  id: z.string(),
  vendor_id: z.string(),
  vendor_name: z.string(),
  pan: z.string().nullable(),
  bill_id: z.string().nullable(),
  payment_id: z.string().nullable(),
  section: z.string(),
  gross_amount_minor: z.string(),
  tds_rate_pct: z.string(),
  tds_amount_minor: z.string(),
  surcharge_minor: z.string(),
  cess_minor: z.string(),
  net_payment_minor: z.string(),
  deduction_date: z.string(),
  deposit_date: z.string().nullable(),
  challan_no: z.string().nullable(),
  quarter: z.enum(["Q1", "Q2", "Q3", "Q4"]),
  fy: z.string(),
  status: z.enum(["deducted", "deposited", "filed"]),
  created_at: z.string(),
});
export const VendorTdsEntryListSchema = z.array(VendorTdsEntrySchema);

// DEF-39: TDS section->rate reference with CA-verification state (GET /v1/finance/tds/section-rates).
export const TdsSectionRateSlabSchema = z.object({
  ratePct: z.number(),
  effectiveFrom: z.string(),
  effectiveTo: z.string().nullable(),
  note: z.string().nullable(),
  caVerified: z.boolean(),
  caVerifiedBy: z.string().nullable(),
  caVerifiedAt: z.string().nullable(),
  caReference: z.string().nullable(),
});
export const TdsSectionRateSchema = z.object({
  section: z.string(),
  label: z.string(),
  slabs: z.array(TdsSectionRateSlabSchema),
});
export const TdsSectionRateListSchema = z.array(TdsSectionRateSchema);

export const PfmsBatchSummarySchema = z.object({
  id: z.string(),
  pfmsId: z.string(),
  type: z.string(),
  amountMinor: z.string(),
  agencyCode: z.string().nullable(),
  schemeCode: z.string().nullable(),
  ddoCode: z.string().nullable(),
  submissionStatus: z.string(),
  signedAt: z.string().nullable(),
});
export const PfmsBatchSummaryListSchema = z.array(PfmsBatchSummarySchema);

export const CashBookEntrySchema = z.object({
  id: z.string(),
  entry_date: z.string(),
  voucher_type: z.string(),
  voucher_no: z.string(),
  particulars: z.string(),
  receipt_minor: z.string(),
  payment_minor: z.string(),
  balance_minor: z.string(),
  bank_or_cash: z.string(),
  reference: z.string().nullable(),
  created_at: z.string(),
  journal_id: z.string().nullable().optional(),
});
export const CashBookEntryListSchema = z.array(CashBookEntrySchema);

export const FinanceChallanSummarySchema = z.object({
  id: z.string(),
  challanNo: z.string(),
  receiptHeadId: z.string(),
  // LMMHA code + name of the receipt head (GAP-FINANCE-REVENUE-CHALLANS-02);
  // optional so a payload from before the join still validates.
  receiptHeadCode: z.string().nullable().optional(),
  receiptHeadName: z.string().nullable().optional(),
  depositor: z.string(),
  amountMinor: z.string(),
  currency: z.string(),
  grnNo: z.string().nullable(),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export const FinanceChallanSummaryListSchema = z.array(FinanceChallanSummarySchema);

export const FinanceDepositSummarySchema = z.object({
  id: z.string(),
  pdNo: z.string(),
  type: z.string(),
  administrator: z.string(),
  balanceMinor: z.string(),
  currency: z.string(),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export const FinanceDepositSummaryListSchema = z.array(FinanceDepositSummarySchema);

// GAP2-FINANCE-PAYMENTS-TOTALS-03 / SANCTIONS-TOTALS-04 / TREASURY-DEPOSITS-TOTALS-06:
// server-side register totals, aggregated in the DB so the stat cards reflect
// EVERY row — never a capped (default-50) page summed on the client.
export const PaymentsSummarySchema = z.object({
  total: z.number().int().nonnegative(),
  released: z.number().int().nonnegative(),
  pendingApproval: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});

export const SanctionsSummarySchema = z.object({
  total: z.number().int().nonnegative(),
  active: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  approved: z.number().int().nonnegative(),
  // Bigint-safe paise string: SUM of amount_minor over APPROVED sanctions only.
  approvedMinor: zMoneyMinorString,
});

export const FinanceDepositsSummarySchema = z.object({
  total: z.number().int().nonnegative(),
  active: z.number().int().nonnegative(),
  refunded: z.number().int().nonnegative(),
  forfeited: z.number().int().nonnegative(),
  // Bigint-safe paise string: SUM of balance_minor over ACTIVE deposits.
  activeBalanceMinor: zMoneyMinorString,
});

export const FinanceGuaranteeSummarySchema = z.object({
  id: z.string(),
  entity: z.string(),
  type: z.string(),
  amountMinor: z.string(),
  currency: z.string(),
  feePct: z.string(),
  status: z.string(),
  // GAP-FINANCE-EXPENDITURE-GUARANTEES-01/-02: validity, beneficiary, linked bill/contract.
  validUntil: z.string().nullable().optional(),
  beneficiary: z.string().nullable().optional(),
  linkedRef: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export const FinanceGuaranteeSummaryListSchema = z.array(FinanceGuaranteeSummarySchema);

export const FinanceDebtSummarySchema = z.object({
  id: z.string(),
  instrument: z.string(),
  source: z.string(),
  amountMinor: z.string(),
  currency: z.string(),
  maturity: z.string().nullable(),
  status: z.string(),
  // GAP-FINANCE-DEBT-01: lender, terms and repayment position (null on legacy rows).
  lender: z.string().nullable().optional(),
  interestRateBps: z.number().nullable().optional(),
  tenureMonths: z.number().nullable().optional(),
  outstandingMinor: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export const FinanceDebtSummaryListSchema = z.array(FinanceDebtSummarySchema);

export const FinanceDebtEmiSchema = z.object({
  installmentNo: z.number(),
  dueDate: z.string(),
  principalMinor: z.string(),
  interestMinor: z.string(),
  totalMinor: z.string(),
  status: z.enum(["due", "paid"]),
  paidOn: z.string().nullable(),
  paymentRef: z.string().nullable(),
  /** "posted" once the GL journal exists, "pending" while it is queued, null for a due instalment. */
  glStatus: z.enum(["posted", "pending"]).nullable().optional(),
});
export const FinanceDebtDetailSchema = z.object({
  id: z.string(),
  instrument: z.string(),
  source: z.string(),
  lender: z.string().nullable(),
  principalMinor: z.string(),
  currency: z.string(),
  interestRateBps: z.number().nullable(),
  tenureMonths: z.number().nullable(),
  firstEmiDate: z.string().nullable(),
  maturity: z.string().nullable(),
  status: z.string(),
  outstandingMinor: z.string().nullable(),
  receiptGlStatus: z.enum(["posted", "pending"]).nullable().optional(),
  schedule: z.array(FinanceDebtEmiSchema),
});

// fp-finance-01: maker-checker change requests and per-tenant finance settings.
export const FinanceChangeRequestSchema = z.object({
  id: z.string(),
  // fx-p3: period_reopen = reopening a hard-closed accounting period (payload { period }).
  kind: z.enum(["fiscal_year_activate", "opening_balances_enter", "hoa_change", "settings_relax", "period_reopen", "ar_opening_balance"]),
  subjectKey: z.string(),
  payload: z.record(z.unknown()),
  reason: z.string(),
  status: z.enum(["pending", "approved", "rejected", "cancelled"]),
  requestedBy: z.string(),
  requestedAt: z.string(),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
  version: z.number(),
});
export const FinanceChangeRequestListSchema = z.object({
  data: z.array(FinanceChangeRequestSchema),
  total: z.number(),
  limit: z.number(),
  offset: z.number(),
});
export const FinanceSettingsSchema = z.object({
  makerCheckerEnabled: z.boolean(),
  blockFyActivationOpenPeriods: z.boolean(),
  requireOpeningBalancesForActivation: z.boolean(),
  fyCreateAsDraft: z.boolean(),
  debtLoanLiabilityHeadId: z.string().nullable(),
  debtInterestExpenseHeadId: z.string().nullable(),
  debtBankHeadId: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const FinanceSchemeSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  outlayMinor: z.string(),
  utilisedMinor: z.string(),
  currency: z.string(),
  funding: z.string().nullable(),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export const FinanceSchemeSummaryListSchema = z.array(FinanceSchemeSummarySchema);

export const FinanceDemandSummarySchema = z.object({
  id: z.string(),
  demandNo: z.string(),
  service: z.string(),
  amountMinor: z.string(),
  currency: z.string(),
  class: z.string(),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export const FinanceDemandSummaryListSchema = z.array(FinanceDemandSummarySchema);

export const FinanceAuditParaSummarySchema = z.object({
  id: z.string(),
  paraNo: z.string(),
  source: z.string(),
  dept: z.string(),
  departmentId: z.string().nullable(),
  moneyValueMinor: z.string(),
  currency: z.string(),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export const FinanceAuditParaSummaryListSchema = z.array(FinanceAuditParaSummarySchema);

export const DisciplinaryCaseDetailSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  employeeId: z.string(),
  caseNo: z.string(),
  proceedingType: z.string(),
  status: z.string(),
  allegation: z.string(),
  chargeMemoRef: z.string().nullable(),
  chargeMemoDate: z.string().nullable(),
  inquiryOfficerId: z.string().nullable(),
  inquiryOfficerName: z.string().nullable(),
  inquiryAppointedDate: z.string().nullable(),
  finding: z.string().nullable(),
  findingNotes: z.string().nullable(),
  findingDate: z.string().nullable(),
  penaltyClass: z.string().nullable(),
  penaltyType: z.string().nullable(),
  penaltyDetail: z.string().nullable(),
  penaltyDate: z.string().nullable(),
  appealFiledDate: z.string().nullable(),
  appealAuthority: z.string().nullable(),
  appealOutcome: z.string().nullable(),
  appealDecidedDate: z.string().nullable(),
  closedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  createdBy: z.string(),
  updatedBy: z.string(),
  version: z.number(),
});

// GAP-HR-DISCIPLINARY-DETAIL-03: state-transition history for the case
// detail page's status-history timeline (backend: GET /v1/hrms/
// disciplinary-cases/:caseId/events, already-existing route, not newly
// added -- see disciplinary/routes.ts and disciplinary/repo.ts's
// listEvents, which was built but never called from the web app).
export const DisciplinaryCaseEventSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  caseId: z.string(),
  fromStatus: z.string().nullable(),
  toStatus: z.string(),
  action: z.string(),
  notes: z.string().nullable(),
  occurredAt: z.string(),
  actorId: z.string(),
});
export const DisciplinaryCaseEventListSchema = z.array(DisciplinaryCaseEventSchema);

export const FinanceVendorBillHistoryEntrySchema = z.object({
  id: z.string(),
  billNo: z.string(),
  date: z.string(),
  amount: z.string(),
  tds: z.string(),
  status: z.string(),
});

export const FinanceVendorDetailSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  status: z.string(),
  pan: z.string(),
  gstin: z.string().nullable(),
  address: z.string(),
  contactPerson: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  bankName: z.string(),
  ifsc: z.string(),
  bankAccount: z.string(),
  isActive: z.boolean(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  createdBy: z.string().nullable().optional(),
  approvedBy: z.string().nullable().optional(),
  approvedAt: z.string().nullable().optional(),
  decisionReason: z.string().nullable().optional(),
  pendingBankChange: z.object({
    id: z.string(),
    proposedBy: z.string(),
    proposedAt: z.string(),
    bankName: z.string(),
    ifsc: z.string(),
    accountMasked: z.string(),
    reason: z.string(),
  }).nullable().optional(),
  // Vendor<->bills rollup for the [id] page's Total Bills/Total Paid/TDS
  // Deducted stat cards + Bill History table (masters/routes.ts's
  // toVendorBillHistory()). Defaults to [] so a POST/PATCH echo (which never
  // looks bills up) still satisfies this schema.
  bills: z.array(FinanceVendorBillHistoryEntrySchema).default([]),
});

export const FinanceVendorSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  pan: z.string(),
  gstin: z.string().nullable(),
  status: z.string(),
  ratingDisplay: z.string(),
});
export const FinanceVendorSummaryListSchema = z.array(FinanceVendorSummarySchema);

// ---------------------------------------------------------------------------
// GAP-CATALOGUE-PRODUCTS-01: typed zod schema for the catalogue-service
// GET /v1/catalogue/products list response.
// Fields match catalogue-service/src/modules/products/schema.ts exactly.
// Variant count and price are NOT in the flat list — those require the tree
// and rates APIs respectively (surfaced in categories and rates pages).
// ---------------------------------------------------------------------------
export const catalogueProductRowSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable().optional(),
  lifecycleStatus: z.string(),
  productCode: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  /** Tax rate in basis points: 1200 = 12.00%. Zero = exempt / not set. */
  taxRateBps: z.number().int().default(0),
  effectiveFrom: z.string().nullable().optional(),
  effectiveTo: z.string().nullable().optional(),
});

export const catalogueProductListSchema = z.object({
  data: z.array(catalogueProductRowSchema),
  meta: z.object({ page: z.number(), pageSize: z.number(), total: z.number() }).optional(),
});

export type CatalogueProductRow = z.infer<typeof catalogueProductRowSchema>;

/**
 * GET /v1/tenants (tenant-service, super_admin/platform_admin only): the
 * platform-admin tenant directory behind the /admin/tenants screen. `users` is
 * null because user counts live in identity-service, not tenant.*.
 */
export const adminTenantDirectoryRowSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  domain: z.string(),
  edition: z.string(),
  status: z.string(),
  region: z.string(),
  residency: z.string(),
  isolationTier: z.string(),
  createdDate: z.string().datetime(),
  users: z.number().int().nonnegative().nullable(),
});
export const adminTenantDirectoryResponseSchema = z.object({
  data: z.array(adminTenantDirectoryRowSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});

// Citizen engagement screens (/citizen/alerts, /citizen/notices, /citizen/surveys).
// Row shapes are the exact objects the screens read (loaders.ts CitizenAlert /
// CitizenNotice, lib/citizenSurveys.ts CitizenSurvey). citizen-service answers
// `{ data: [...] }`; a bare array is accepted too, matching getArrayPayload().
export const CitizenAlertSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  publishedDate: z.string(),
  targetAudience: z.string(),
  status: z.string(),
});
export const CitizenNoticeSchema = z.object({
  id: z.string(),
  noticeNo: z.string(),
  subject: z.string(),
  department: z.string(),
  published: z.string(),
  expiry: z.string(),
  type: z.string(),
  /** D1: document-service file id, null when the notice has no attachment. */
  documentId: z.string().nullable().optional(),
  status: z.string(),
});
export const CitizenSurveySchema = z.object({
  id: z.string(),
  surveyName: z.string(),
  responses: z.number(),
  completion: z.string(),
  period: z.string(),
  status: z.string(),
});
const listEnvelope = <T extends z.ZodTypeAny>(row: T) =>
  z.union([z.array(row), z.object({ data: z.array(row) }).passthrough()]);
export const CitizenAlertListSchema = listEnvelope(CitizenAlertSchema);
export const CitizenNoticeListSchema = listEnvelope(CitizenNoticeSchema);
export const CitizenSurveyListSchema = listEnvelope(CitizenSurveySchema);

// ── Tenant admin: IdP / SSO provider registry + security overview ─────────────
// One contract shared by admin-service (sendValidated) and the web loaders
// (apps/web/src/app/_data/loaders.ts: getIdpProviders / getSsoProviders /
// getSecurityOverview). Client secrets are write-only and never appear here.

export const AdminIdpProviderSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  protocol: z.string(),
  status: z.string(),
  usersSynced: z.number().int().nonnegative(),
  lastSync: z.string().nullable(),
  endpoint: z.string(),
  hasClientSecret: z.boolean(),
});
export const AdminIdpProviderListSchema = z.object({
  data: z.array(AdminIdpProviderSchema),
  meta: z.object({ page: z.number(), pageSize: z.number(), total: z.number() }),
});

export const AdminSsoProviderSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  protocol: z.string(),
  entityId: z.string(),
  status: z.string(),
  lastSync: z.string().nullable(),
  hasClientSecret: z.boolean(),
});
export const AdminSsoProviderListSchema = z.object({
  data: z.array(AdminSsoProviderSchema),
  meta: z.object({ page: z.number(), pageSize: z.number(), total: z.number() }),
});

export const AdminSecurityEventSchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  type: z.string(),
  actor: z.string(),
  ipAddress: z.string(),
  outcome: z.string(),
});
export const AdminSecurityOverviewSchema = z.object({
  activeSessions: z.number().int().nonnegative(),
  failedLogins24h: z.number().int().nonnegative(),
  /** Whole-number percentage 0-100 of active users with MFA enabled. */
  mfaAdoptionRate: z.number().min(0).max(100),
  trustedDevices: z.number().int().nonnegative(),
  events: z.array(AdminSecurityEventSchema),
});
