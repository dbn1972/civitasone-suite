// Vol 3: every entity must carry tenant_id, timestamps, actor fields
export interface BaseEntity {
  id: string;
  tenantId: string;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
  updatedBy: string;
  version: number;
}

// Vol 4: standard error envelope for every API response
export interface ApiError {
  code: string;
  message: string;
  detail?: string;
  correlationId: string;
  retryable: boolean;
  fieldErrors?: FieldError[];
}

export interface FieldError {
  field: string;
  message: string;
}

// Vol 4: standard paginated response
export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    cursor?: string;
    hasMore: boolean;
    total?: number;
    pageSize: number;
  };
}

// Vol 6: audit event structure — immutable, tenant-scoped
export interface AuditEvent {
  id: string;
  tenantId: string;
  actorId: string;
  actorType: 'user' | 'service_account' | 'system' | 'support';
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: 'success' | 'failure';
  correlationId: string;
  timestamp: Date;
  metadata?: Record<string, unknown>;
}

// Vol 1: tenant lifecycle states (Vol 2 §9.1)
export type TenantStatus =
  | 'draft'
  | 'active'
  | 'suspended'
  | 'restricted'
  | 'offboarding'
  | 'archived';

// Vol 2: plan and entitlement are separate concerns
export interface TenantPlan {
  planId: string;
  planName: string;
  entitlements: string[];
  quotas: Record<string, number>;
}

// Vol 4: API request context — resolved by gateway before every handler
export interface RequestContext {
  tenantId: string;
  actorId: string;
  actorType: 'user' | 'service_account';
  roles: string[];
  correlationId: string;
  sessionId?: string;
  /** District org-model claims (EPIC-2). Populated from the caller's active
   * posting when present in the token; absent for non-office principals. These
   * let RLS/ABAC fence access by office, position and jurisdiction rather than
   * by tenant + role alone. */
  officeId?: string;
  positionId?: string;
  deptCode?: string;
  hierarchyDomain?: string;
  jurisdictionUnitIds?: string[];
  clearanceLevel?: string;
  /** EVT-4 (04-T4): client-supplied idempotency key (x-idempotency-key header).
   * Sensitive write commands derive a deterministic messageId from it so a
   * double-submit dedupes at the consumer instead of creating two events. */
  idempotencyKey?: string;
}

// Vol 7: plugin manifest
export interface PluginManifest {
  name: string;
  publisher: string;
  version: string;
  supportedProductVersions: string[];
  permissions: string[];
  extensionPoints: string[];
  configSchema?: Record<string, unknown>;
  tenantScope: 'tenant' | 'platform';
}

// Vol 7: theme manifest
export interface ThemeManifest {
  name: string;
  publisher: string;
  version: string;
  supportedProductVersions: string[];
  tokens: Record<string, string>;
  assets?: string[];
  configSchema?: Record<string, unknown>;
  tenantScope: 'tenant' | 'platform' | 'public_site';
}

// Web summary models: shared lightweight contracts used by module landing screens
export interface NavTile {
  title: string;
  href: string;
  description?: string;
  section?: string;
  /** Optional explicit icon override, checked before LinkTiles' own
   * title/href-based inference (see LinkTiles.tsx's tileIcon()). */
  icon?: string;
  /**
   * Optional live count/status chip shown on the tile (e.g. "12 low"). `text`
   * is rendered as-is -- use "—" for a count that failed to load, never 0.
   */
  badge?: { text: string; tone?: 'warn' | 'info' };
  /**
   * Optional role allow-list for this tile. When present, a hub should only
   * render the tile for a session holding at least one of these roles (plus
   * super_admin, which always sees everything). The server route remains the
   * authority; this only decides whether the tile is offered as navigation
   * (GAP-PROCUREMENT-HOME-01).
   */
  roles?: string[];
}

export interface MetricCard {
  label: string;
  value: string;
  note?: string;
}

export interface CRMDealSummary {
  id: string;
  name: string;
  stage: 'Lead' | 'Proposal' | 'Negotiation' | 'Won' | 'Lost';
  valueDisplay: string;
}

/**
 * One assistant chat conversation. `status` is left as a string rather than a
 * union so a new status added by ai-agent-service does not fail validation and
 * blank the screen.
 */
/** Why a chat conversation was escalated from the bot to a person. */
export type ChatHandoffReason =
  | "requested"
  | "low_confidence"
  | "guardrail"
  | "agent_initiated";

/**
 * Transcript snapshot handed to the receiving human agent. Guardrail-sanitised
 * text only — raw personal data is never persisted (DPDP Act 2023).
 */
export interface ChatHandoffContext {
  conversationId: string;
  language: string;
  reasonCode: ChatHandoffReason;
  note: string | null;
  summary: {
    messageCount: number;
    userMessages: number;
    assistantMessages: number;
    systemMessages: number;
    totalTokens: number;
    lastRole: string | null;
  };
  recentTurns: { role: string; content: string }[];
}

export interface ChatConversation {
  id: string;
  channelId: string;
  profileId: string | null;
  /** active | handed_off | ended */
  status: string;
  language: string;
  startedAt: string;
  endedAt: string | null;
  handedOffAt: string | null;
  handoffReason: string | null;
  handoffNote: string | null;
  handoffQueue: string | null;
  handoffContext: ChatHandoffContext | null;
  version: number;
}

/** One message in a chat transcript. */
export interface ChatMessage {
  id: string;
  conversationId: string;
  role: string;
  content: string;
  tokens: number | null;
  createdAt: string;
}

/** A retrieved document cited by a copilot answer. */
export interface CopilotCitation {
  id: string;
  title?: string;
  url?: string;
  /** Retrieval relevance, when the retriever reported one. */
  score?: number;
}

/**
 * One copilot question and its answer. `response` is null until the consumer
 * has produced the answer — the ask endpoint returns 202, not the answer.
 */
export interface CopilotTurn {
  id: string;
  userId: string | null;
  prompt: string;
  response: string | null;
  sourceCitations: CopilotCitation[];
  model: string | null;
  tokens: number | null;
  latencyMs: number | null;
  createdAt: string;
  version: number;
  /** Latency band as classified by ai-agent-service; only on the detail read. */
  latencyBucket?: 'fast' | 'normal' | 'slow' | null;
}

/** Health bands owned by recommendation-service scoring. */
export type HealthBand = 'critical' | 'at_risk' | 'healthy' | 'thriving';

/** One account on the health watchlist. */
export interface AccountHealthEntry {
  accountId: string;
  /** Integer 0–100. */
  score: number;
  band: HealthBand;
  computedAt: string;
}

/** One weighted signal behind an account's health score. */
export interface AccountHealthFactor {
  signal: string;
  value: number;
  weight: number;
  contribution: number;
  /** True when the upstream signal was out of range and was clamped. */
  clamped: boolean;
}

/** Full health breakdown for a single account. */
export interface AccountHealthBreakdown {
  accountId: string;
  /** Score recomputed from the signals below — always agrees with `band`. */
  score: number;
  /** Score as persisted; may lag `score` until the next recompute. */
  storedScore: number;
  band: HealthBand;
  contributingFactors: AccountHealthFactor[];
  computedAt: string;
  version: number;
}

/** One stage's contribution to the weighted revenue forecast. */
export interface CRMForecastStage {
  stageId: string;
  stageName: string;
  /** Win probability for the stage, 0–100. */
  probability: number;
  /** Weighted value in bigint minor units (paise), as a string. */
  weightedTotalMinor: string;
}

/** Weighted revenue forecast computed from active deals in a pipeline. */
export interface CRMForecast {
  /** Total weighted value in bigint minor units (paise), as a string. */
  totalForecastMinor: string;
  dealCount: number;
  stages: CRMForecastStage[];
}

/**
 * Money and return figures for a campaign or one of its reporting periods (P1-6).
 * Every money field is bigint minor units (paise) carried as a string, and ROI is
 * an integer basis-point string — never a float, because a percentage double
 * silently rounds crore-scale paise.
 */
export interface CRMCampaignRoiFigures {
  costMinor: string;
  revenueMinor: string;
  /** revenue - cost; negative when the campaign lost money. */
  netMinor: string;
  responses: number;
  /** Basis points (1 bp = 0.01%), or null when no spend was recorded. */
  roiBasisPoints: string | null;
  /** Basis points rendered to two decimals, or null when ROI is undefined. */
  roiPercent: string | null;
  costPerResponseMinor: string | null;
}

/** One campaign's aggregated performance across all its reporting periods. */
export interface CRMCampaignRoiSummaryRow extends CRMCampaignRoiFigures {
  campaignId: string;
  /**
   * Human campaign name so a marketing officer can tell campaigns apart
   * instead of reading raw UUIDs (GAP-CRM-CAMPAIGNS-01). Optional: supplied by
   * the backend once roi-summary joins the campaign name; the UI falls back to
   * the id until then.
   */
  name?: string;
  currency: string;
  /** How many reporting periods were folded into these figures. */
  periods: number;
}

/** One reporting period's performance within a campaign. */
export interface CRMCampaignRoiPeriod extends CRMCampaignRoiFigures {
  periodStart: string | null;
  /** Null for an open-ended period that is still running. */
  periodEnd: string | null;
}

/** A campaign's totals plus its per-period breakdown. */
export interface CRMCampaignRoi extends CRMCampaignRoiFigures {
  campaignId: string;
  /** Human campaign name (GAP-CRM-CAMPAIGNS-01); optional until the backend joins it. */
  name?: string;
  currency: string;
  periods: CRMCampaignRoiPeriod[];
}

/**
 * The campaign ROI summary response: the page-limited rows plus the service's
 * full distinct-campaign count (GAP-CRM-CAMPAIGNS-03). `total` lets the UI warn
 * that the portfolio figures it folds are only the first page for a large tenant.
 */
export interface CRMCampaignRoiSummary {
  rows: CRMCampaignRoiSummaryRow[];
  /** Total distinct campaigns server-side; may exceed `rows.length`. */
  total: number;
}

/**
 * One entry in a golden profile's append-only provenance trail (P1-14).
 * `attributes` is optional: a trail written before attribute-level provenance
 * existed names no keys, and the Customer 360 view reads those as unattributed
 * rather than crediting them to the most recent contributor.
 */
export interface CDPProfileLineageEntry {
  source: string;
  sourceId: string;
  /** ISO 8601, stamped by the service. */
  timestamp: string;
  attributes?: string[];
}

/** A CDP golden profile as returned by cdp-service. */
export interface CDPProfile {
  id: string;
  profileType: string;
  attributes: Record<string, unknown>;
  sourceLineage: CDPProfileLineageEntry[];
  mergedFromIds: string[];
  createdAt: string;
  updatedAt: string;
  version: number;
}

/** A resolved identifier linked to a golden profile. Values are stored hashed. */
export interface CDPIdentityLink {
  id: string;
  profileId: string;
  identifierType: string;
  /** Match confidence, 0-100. */
  confidence: number;
  createdAt: string;
}

/** One interaction event on a profile's timeline. */
export interface CDPProfileEvent {
  id: string;
  profileId: string;
  eventType: string;
  occurredAt: string;
}

/** Admin view of a public website lead-capture form (P1-7 / LM-002). */
export interface CRMLeadCaptureForm {
  id: string;
  tenantId: string;
  formKey: string;
  name: string;
  enabled: boolean;
  requireConsent: boolean;
  allowedOrigins: string[];
  defaultLeadSource: string | null;
  campaignId: string | null;
  maxPerMinute: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** P2-8 control tower GIS cell. */
export interface CRMControlTowerRegion {
  region: string;
  dealCount: number;
  pipelineMinor: string;
}

/** P2-8 control tower exception row with drill-down href. */
export interface CRMControlTowerException {
  id: string;
  kind: "overdue_follow_up" | "dormant_account" | "aged_lead";
  label: string;
  severity: "high" | "medium";
  href: string;
  count: number;
}

export interface CRMControlTower {
  regions: CRMControlTowerRegion[];
  exceptions: CRMControlTowerException[];
  drillDown: { regionReport: string; ageingReport: string; accounts: string };
}

/** Notification A/B-MVT experiment summary (P2-9). */
export interface NotificationExperiment {
  id: string;
  name: string;
  status: string;
  winnerVariantId: string | null;
  /**
   * GAP-NOTIFICATIONS-EXPERIMENTS-04: the human-readable key of the winning
   * variant (e.g. "B"), resolved server-side from winnerVariantId so approvers
   * see which variant won rather than an opaque uuid. Null when no winner is
   * set or the variant could not be resolved. Optional for backward
   * compatibility with older payloads that predate this field.
   */
  winnerVariantKey?: string | null;
  winnerMarginPct: number | null;
  concludedAt: string | null;
}





/** A recurring subject in customer interactions, with how often it turned sour. */
export interface CRMVocTheme {
  theme: string;
  count: number;
  negativeCount: number;
}

/** Voice-of-Customer aggregate over scored interactions (P2-6). */
export interface CRMVocSummary {
  total: number;
  byPolarity: { positive: number; neutral: number; negative: number };
  /** Mean sentiment score, -100 (worst) to 100 (best). */
  averageScore: number;
  /** Percentage of interactions that were negative, 0-100. */
  negativeShare: number;
  themes: CRMVocTheme[];
  /** True when the scan hit its row cap, so the figures cover a partial window. */
  truncated: boolean;
}

export interface CRMContactSummary {
  id?: string;
  name: string;
  account: string;
  email: string;
  phone: string;
  leadStatus?: string;
  tags?: string[];
  lastActivity?: string;
  /** LQ-003 classification / segmentation. */
  temperature?: string;
  priority?: string;
  segment?: string;
  product?: string;
  region?: string;
  /** Pre-formatted expected value for display (e.g. "₹1,50,000"). */
  expectedValueDisplay?: string;
}

/** CRM account (organisation) row for the accounts list + hierarchy screens. */
export interface CRMAccountSummary {
  id: string;
  name: string;
  industry: string | null;
  website: string | null;
  parentId: string | null;
  contactCount: number;
  /** F5-01: the account owner (an opaque user id, resolved to a name in the UI). */
  ownerId?: string | null;
  /** F5-02: ISO timestamp of the latest activity linked to the account. */
  lastContactAt?: string | null;
  /**
   * Active sub-accounts anywhere below this account. Only the by-id endpoint
   * (GET /v1/crm/accounts/:id) returns it; list rows omit it.
   */
  descendantCount?: number;
}

/** Minimal account node used for hierarchy breadcrumbs and child lists. */
export interface CRMAccountNode {
  id: string;
  name: string;
}

export interface ActivitySummary {
  id: string;
  actor: string;
  text: string;
  timeAgo: string;
}

/** Generic row for module list screens (prompt 14 expansion). */
export interface ModuleRowSummary {
  id: string;
  label: string;
  sublabel?: string;
  status?: string;
  meta?: string;
  /**
   * GAP-CATALOGUE-CATEGORIES-01: 0-based depth of this row within a flattened
   * hierarchy tree (0 = root). Optional and additive: every existing
   * ModuleListPage consumer omits it and renders unchanged. ModuleListTable
   * indents the Name cell by `depth` when present.
   */
  depth?: number;
  /**
   * GAP-CATALOGUE-CATEGORIES-01: label of this row's parent in a flattened
   * tree, for an optional "Parent" hint. Optional/additive.
   */
  parentLabel?: string;
  /**
   * GAP-CATALOGUE-{BUNDLES,CATEGORIES,PRODUCTS,RATES}-0x: a human-facing code
   * (e.g. "SVC-BPA-01") kept distinct from `id` so the ID column never
   * truncates a non-UUID code. Optional/additive.
   */
  code?: string;
  /**
   * GAP-FIELD-{AGENTS,ROUTES,SYNC,TASKS}-0x (UUID theme): how `meta` should be
   * rendered. "date" means `meta` is an ISO timestamp that ModuleListTable
   * formats with formatIndianDate at render time (so a raw
   * "2026-09-27T09:14:00.000Z" never reaches the screen); omitted/"text"
   * keeps the existing verbatim rendering. Additive and optional, so every
   * existing loader/consumer of ModuleRowSummary is unaffected.
   */
  /** GAP-FIELD-SYNC-03: "datetime" uses formatIndianDateTime (date+IST time). */
  metaKind?: "date" | "datetime" | "text";
}

export interface PurchaseOrderSummary {
  id: string;
  vendor: string;
  amountDisplay: string;
  status: 'Pending' | 'Approved' | 'Review' | 'Rejected';
}

export interface VendorSummary {
  name: string;
  category: string;
  ratingDisplay: string;
}

export interface ApprovalSummary {
  id: string;
  referenceId: string;
  owner: string;
  dueDisplay: string;
  /**
   * ISO-8601 due timestamp, when the source row carries one. Lets the UI
   * compute "overdue"/"due today" by comparing dates rather than
   * substring-matching the localised `dueDisplay` string
   * (GAP-PROCUREMENT-APPROVALS-04). Optional: some approvals have no due date.
   */
  dueAt?: string;
  /**
   * Kind of document the row is, so the register can link its reference to the
   * right detail route (GAP-PROCUREMENT-APPROVALS-04). Optional for older payloads.
   */
  refType?: "procurement_indent" | "procurement_po";
}

export interface EmployeeSummary {
  id: string;
  employeeNo?: string;
  name: string;
  department: string;
  // GAP-HR-EMPLOYEES-05: already validated by @civitasone/schemas/web's
  // employeeSummarySchema and already returned by hrms-service's
  // queries.listEmployees -- just never declared on this type, so
  // apps/web's mapEmployees() dropped it while re-mapping the row.
  employeeType?: string;
  status: string;
  // GAP-HR-DASHBOARD-04: real columns (hrms_employees.date_of_joining /
  // hrms_designations.pay_grade via employee/queries.ts's listEmployees),
  // both optional since not every employee resolves a designation/grade.
  // `payGrade` (not `grade`) to match the pre-existing hr/dashboard
  // page.tsx EmpRow contract this loader feeds; see mapEmployees in
  // loaders.ts for the grade->payGrade rename.
  dateOfJoining?: string;
  payGrade?: string;
}

export interface AttendanceSummary {
  date: string;
  presentCount: number;
  absentCount: number;
  lateCount: number;
}

export interface LeaveRequestSummary {
  id: string;
  employee: string;
  leaveType: string;
  status: 'Pending' | 'Approved' | 'Rejected';
}

export interface PayrollRunSummary {
  month: string;
  grossDisplay: string;
  status: 'In Processing' | 'Completed' | 'Failed';
}

export interface AccountSummary {
  /** Head id (uuid) -- present on the live accounts feed; lets callers resolve parentId links. */
  id?: string;
  /** Parent head id, or null/absent for a top-level head. A head that is some other head's parent is a non-postable group head. */
  parentId?: string | null;
  /** Position in the chart: 0 = major head, 1 = minor head, 2 = sub-minor head (absent on older feeds). */
  level?: 0 | 1 | 2;
  /** Sub-ledger-controlled account: not postable from a manual journal (GAP-FINANCE-JOURNAL-ENTRY-04). */
  isControl?: boolean;
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  currency: string;
  balanceDisplay: string;
  status: 'active' | 'inactive';
}

/** GAP2-AUDIT-HOME-11: audit outcomes beyond the binary success/failure.
 * The well-known values are enumerated for ergonomics; the trailing
 * `(string & {})` keeps the union open so a new outcome from the stream is
 * carried through verbatim (and rendered neutrally) rather than being
 * collapsed into "failure". */
export type AuditOutcome = 'success' | 'failure' | 'skipped' | 'held' | 'unknown' | (string & {});

export interface AuditRowSummary {
  actor: string;
  action: string;
  resource: string;
  /** GAP2-AUDIT-HOME-11: an audit outcome is not strictly binary. When the
   * stream carries an explicit outcome that is neither success nor failure
   * (e.g. `skipped`, `held`, `unknown`), preserve it so the investigator view
   * can render it as its own neutral state instead of mislabelling it as a
   * red "failure". `success`/`failure` remain the common, known-good/known-bad
   * values; the open string keeps forward-compat for new outcomes. */
  outcome: AuditOutcome;
  /** GAP-HR-AUDIT-LOG-03: ISO timestamp of the event, when the source
   * provided one. Optional (not every caller of this shared row shape
   * populates it) so adding it here cannot break an existing consumer. */
  at?: string | null;
  /** GAP-HR-AUDIT-LOG-05: audited entity type (payload.resourceType), when the event carries one. */
  resourceType?: string;
  /** GAP-HR-AUDIT-LOG-05: audited entity id (event target / payload.resourceId). */
  resourceId?: string;
  /** GAP-AUDIT-HOME-03: the audit event's own id, so the log can show an event
   * reference an investigation can cite. Optional — not every caller of this
   * shared row shape populates it, so adding it cannot break an existing
   * consumer. */
  id?: string;
}

export type HelpdeskTicketPriority = 'Low' | 'Medium' | 'High' | 'Critical';
export type HelpdeskTicketStatus = 'Open' | 'In Progress' | 'Resolved' | 'Closed';

/** Citizen-facing ticket row (citizen-service). */
export interface HelpdeskTicketSummary {
  id: string;
  subject: string;
  priority: HelpdeskTicketPriority;
  status: HelpdeskTicketStatus;
  dueDate?: string;
  escalatedAt?: string;
  slaStatus?: "within_sla" | "at_risk" | "breached";
  assignee?: string;
  /** Gapless reference number (helpdesk-service tickets), once allocated. */
  ticketNo?: string;
  createdAt?: string;
  /** Detail view only. */
  description?: string;
}

/** Internal ops ticket row (helpdesk-service); same wire shape as HelpdeskTicketSummary. */
export type InternalHelpdeskTicketSummary = HelpdeskTicketSummary;

export interface SLAQueueSummary {
  queue: string;
  targetDisplay: string;
  breachedCount: number;
}

export interface PluginSummary {
  name: string;
  status: 'enabled' | 'disabled';
}

export interface ThemeTokenSummary {
  key: string;
  value: string;
}

export interface PaymentSummary {
  /** Backend row id (UUID) — used to open /finance/payments/[id]. Optional so
   *  partial/legacy payloads still satisfy the type. */
  id?: string;
  referenceId: string;
  beneficiary: string;
  amountDisplay: string;
  /** Exact paise as a base-10 string (GAP-FINANCE-PAYMENTS-05); optional for legacy payloads. */
  amountMinor?: string;
  status: 'Queued' | 'Released' | 'Pending Approval' | 'Failed';
}

export interface InstallerStageSummary {
  name: string;
}

export interface TenantUserSummary {
  name: string;
  role: string;
  status: 'Active' | 'Suspended' | 'Invited';
}

export interface RoleAssignmentSummary {
  key: string;
  assignedUsers: number;
}

export interface TenantSettingSummary {
  name: string;
}

export type FinanceDashboard = {
  // null when there is no sanctioned budget on record for this tenant/FY to
  // compute utilisation against (UX-006: missing data, not a fabricated 0%).
  budgetUtilisationPct: number | null;
  pendingSanctions: number;
  paymentsThisMonth: number;
  totalExpenditure: number;
  /** Total budget estimate (BE only), minor units (paise) as a decimal string; absent from an older API. */
  sanctionedMinor?: string;
  /**
   * Expenditure by category exactly as finance-service reports it (GAP-FINANCE-DASHBOARD-01); absent until the
   * service sends one. `amountMinor` is paise as a base-10 string.
   */
  categoryBreakdown?: Array<{ label: string; amountMinor: string }>;
};

export type BudgetSummary = {
  id: string;
  majorHead: string;
  subHead?: string;
  /** Minor units (paise) as a bigint-safe decimal string — budget/queries.ts
   *  sends these via .toString() (H3: avoid 2^53 precision loss); pass to
   *  formatMoney(), sum as BigInt, never as a plain number. */
  sanctionedAmount: string;
  releasedAmount: string;
  expenditure: string;
  balance: string;
  /** Raw Budget Estimate, paise as string — distinct from releasedAmount, which is BE-capped. */
  beMinor: string;
  /** Raw Revised Estimate, paise as string — can legitimately exceed beMinor pre-reconciliation. */
  reMinor: string;
  status: string;
  financialYear: string;
};

export type SanctionSummary = {
  id: string;
  sanctionNo: string;
  subject: string;
  /** Minor units (paise) as a bigint-safe decimal string (budget/queries.ts's
   *  row.amountMinor.toString(), H3: avoid 2^53 precision loss on large
   *  government sanction amounts) — pass to formatMoney(), never Number(). */
  amount: string;
  sanctionedBy: string;
  /** UX-R5: the maker id behind sanctionedBy, so the register can resolve a real
   *  name web-side (like the detail page), never trust a server fallback string. */
  sanctionedById?: string;
  date: string;
  status: "approved" | "pending" | "rejected";
  majorHead: string;
};

export type SanctionDetail = SanctionSummary & {
  lineItems: Array<{ description: string; amount: string; head: string }>;
  remarks?: string;
  approvalTrail: Array<{ actor: string; actorId?: string; action: string; timestamp: string; remarks?: string }>;
  /** An eOffice file is deciding this sanction (direct approval is refused meanwhile). */
  efileInFlight?: boolean;
  efileFileNo?: string;
};

export type BillSummary = {
  id: string;
  billNo: string;
  vendor: string;
  amount: string;        // minor units (paise), bigint-safe decimal string
  amountDisplay?: string; // pre-formatted display string e.g. "₹47,500.00"
  submittedDate: string;
  dueDate?: string;
  status: "pending" | "passed" | "approved" | "paid" | "rejected" | "on_hold" | "under_review";
  poRef?: string;
  /** Human PO number (e.g. "PO-2026-014") snapshotted from the GRN the bill was drafted from; absent on hand-lodged / older bills. */
  poNumber?: string;
  threeWayMatch: "matched" | "pending" | "partial" | "unmatched" | "na";
  /** GAP-FINANCE-PAYMENTS-01: actor id of the bill's creator (maker). */
  createdBy?: string;
  /** GAP-FINANCE-PAYMENTS-01: actor id of the officer who passed the bill, while status is "passed". */
  passedBy?: string;
};

export type BillDetail = BillSummary & {
  lineItems: Array<{ description: string; quantity: number; unitPrice: number; amount: string; taxCode?: string }>;
  grnRef?: string;
  invoiceNo?: string;
  paymentRef?: string;
  /** UX-R5: the payee id behind `vendor`. */
  vendorId?: string;
  /** User id of the officer who lodged the bill (maker-checker: they cannot pass it or release its payment). */
  createdBy?: string;
  /** User id of the officer who passed it, while it is passed (the passer cannot release its payment). */
  passedBy?: string;
};

export type AdvanceSummary = {
  id: string;
  advanceNo: string;
  beneficiary: string;
  type: "employee" | "vendor" | "other";
  /** Free-text purpose entered at issue time (distinct from `type`). */
  purpose?: string;
  /** null when the viewer's role may not see a personal advance's figures (C25); see balancesMasked. */
  amount: string | null;
  disbursedDate: string;
  dueDate?: string;
  adjustedAmount: string | null;
  balance: string | null;
  balancesMasked?: boolean;
  status: "active" | "adjusted" | "overdue" | "closed";
  sanctionAuthority?: string;
  reason?: string;
  /** How the advance is recovered (C25); absent when not recorded. */
  recoveryMode?: "salary" | "cash" | "adjust_against_bill";
};

export type UCSummary = {
  id: string;
  ucNo: string;
  grantRef?: string;
  /** Scheme Tracking code (finance_schemes.code) the certificate was raised against; absent on older certificates. */
  schemeCode?: string;
  grantee: string;
  amount: string;        // minor units (paise), bigint-safe decimal string
  periodFrom: string;
  periodTo: string;
  submittedDate?: string;
  status: "pending" | "submitted" | "verified" | "rejected";
  rejectionReason?: string;
  declarationAccepted?: boolean;
  resubmitCount?: number;
  createdBy?: string;
};

export type GLEntrySummary = {
  id: string;
  voucherNo: string;
  date: string;
  accountCode: string;
  accountName: string;
  /** Minor units (paise) as a bigint-safe decimal string — pass to formatMoney(), never divide. */
  debit: string;
  /** Minor units (paise) as a bigint-safe decimal string — pass to formatMoney(), never divide. */
  credit: string;
  narration?: string;
  referenceNo?: string;
  // BUG FIX (accounting-critical #3): kept in sync with the widened
  // GLEntrySummarySchema.type in packages/schemas/src/web.ts — this was a
  // closed union missing "contra" (and several automated-posting types:
  // depreciation, asset_disposal, payroll_settlement, payroll_accrual,
  // asset_acquisition, ...) that finance_journals.type (an unconstrained
  // varchar(32)) can legitimately hold. See that schema's doc comment for
  // the full incident. GLTable.tsx only ever does a plain equality filter on
  // this field (no exhaustive switch), so widening it is display-safe.
  type?: string;
  status?: string;
  reversesId?: string;
  createdBy?: string;
};

export type FinancialStatementSummary = {
  id: string;
  head: string;
  /**
   * The four balances are MINOR units (paise) as base-10 integer strings
   * (bigint-safe; see FinancialStatementSummarySchema), never rupee numbers.
   * `closingBalance` = credits - debits and may be negative.
   */
  openingBalance: string;
  receipts: string;
  payments: string;
  closingBalance: string;
  type: "asset" | "liability" | "income" | "expenditure";
};

// HR types
export type HRDashboard = {
  headcount: number;
  headcountLastMonth: number;
  // GAP-HR-DASHBOARD-07: null means "no attendance feed synced for today
  // yet" (an honest unknown), distinct from a genuine 0%. See
  // hrms-service dashboard/queries.ts's getDashboard.
  attendanceTodayPct: number | null;
  pendingLeaves: number;
  onLeave: number;
  payrollDue: number;
  departmentBreakdown: { name: string; count: number }[];
  /** Tenant-wide headcount grouped by employeeType (excludes separated), independent of any list pagination. */
  employeeTypeBreakdown: { name: string; count: number }[];
  /** Leave applications stuck in "routing_failed" -- see hrms-service leave/consumer.ts's WORKFLOW_INSTANCE_REJECTED subscriber. */
  routingFailedCount: number;
  /**
   * GAP-HR-DASHBOARD-08: what the figures cover. 'direct_reports' for a
   * manager-only viewer under the default dashboard_scope policy,
   * 'organisation' for tenant-wide (HR roles, or a tenant that opted in).
   */
  scope: "organisation" | "direct_reports";
  // GAP-HR-DASHBOARD-06: real total count of this tenant's hrms_departments
  // rows -- distinct from departmentBreakdown.length, which is capped to a
  // top-6-plus-"Others" bucket and so understates the true department count.
  totalDepartments: number;
  /** GAP-HR-EMPLOYEES-01: tenant-wide currently-serving employees (probation/confirmed/deputation); null/absent = not reported. */
  servingCount?: number | null;
};

export type LeaveInboxItem = {
  id: string;
  employeeName: string;
  employeeNo: string;
  departmentName: string;
  leaveTypeName: string;
  leaveTypeCode: string;
  fromDate: string;
  toDate: string;
  daysApplied: number;
  status: string;
};

export type AttendanceSummaryItem = {
  id: string;
  employeeId: string;
  employeeName: string;
  department: string;
  date: string;
  checkIn?: string;
  checkOut?: string;
  status: "present" | "absent" | "half_day" | "on_leave" | "holiday";
  hoursWorked?: number;
};

export type AttendanceRegularisation = {
  id: string;
  employeeId: string;
  employeeName: string;
  date: string;
  reason: string;
  requestedStatus: string;
  status: "pending" | "approved" | "rejected";
  requestedAt: string;
};

export type LeaveRequestDetail = {
  id: string;
  employeeId: string;
  employeeName: string;
  leaveType: string;
  fromDate: string;
  toDate: string;
  days: number;
  reason?: string;
  approver?: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  appliedAt: string;
};

export type PayrollRunDetail = {
  id: string;
  runDate: string;
  payPeriod: string;
  employeeCount: number;
  /** Legacy rupee float. Money screens use the *Minor fields below (GAP-PAYROLL-HOME-01). */
  grossAmount: number;
  netAmount: number;
  deductions: number;
  /** GAP-PAYROLL-HOME-01: authoritative integer-paise totals (bigint strings); render with formatMoney. */
  grossMinor?: string;
  netMinor?: string;
  deductionsMinor?: string;
  /**
   * GAP-PAYROLL-HOME-03: payroll_runs.run_type. Absent on a payload from an older
   * payroll-service, which is treated as "regular". Supplementary, arrears and
   * pensioner runs coexist with the regular run of a month, so a headcount over a
   * list of runs must only count the regular ones.
   */
  runType?: "regular" | "supplementary" | "arrears" | "pensioner";
  status: "draft" | "processing" | "computed" | "completed" | "paid" | "disbursed" | "failed" | "cancelled";
};

export type PayrollRunFullDetail = PayrollRunDetail & {
  /** GAP-PAYROLL-DETAIL-02: user ids of the run's maker and checker (approvedBy is null until approved). */
  createdBy?: string | null;
  approvedBy?: string | null;
  /** PR #2454 delta review: processing and idle past the stuck threshold (payroll-service decides). */
  stuck?: boolean;
  salarySlips: Array<{
    id: string;
    employeeId: string;
    employeeName: string;
    gross: number;
    deductions: number;
    net: number;
    /** GAP-PAYROLL-HOME-01: integer-paise strings; render with formatMoney. */
    grossMinor?: string;
    deductionsMinor?: string;
    netMinor?: string;
    status: string;
  }>;
};

export type SalarySlipSummary = {
  id: string;
  employeeId: string;
  employeeName: string;
  department: string;
  payPeriod: string;
  gross: number;
  deductions: number;
  net: number;
  status: "draft" | "finalized" | "paid" | "computed";
};

export type JobOpeningSummary = {
  id: string;
  jobTitle: string;
  department: string;
  vacancies: number;
  applicationDeadline?: string;
  status: "open" | "closed" | "on_hold";
  applicationsReceived: number;
  postedDate: string;
};

export type AppraisalSummary = {
  id: string;
  employeeId: string;
  employeeName: string;
  department: string;
  appraisalPeriod: string;
  rating?: number;
  status: "pending" | "in_review" | "completed";
  reviewerName?: string;
};

export type TrainingProgramSummary = {
  id: string;
  title: string;
  /**
   * GAP-HR-TRAINING-02/NEW-02 (migration 0162): real value or null, never a
   * guessed default -- see training/queries.ts.
   */
  category: string | null;
  mode: string | null;
  enrollmentDeadline: string | null;
  trainerName?: string;
  startDate: string;
  endDate: string;
  venue?: string;
  enrolledCount: number;
  maxCapacity?: number;
  status: "upcoming" | "ongoing" | "completed" | "cancelled";
};

export type OrgChartNode = {
  id: string;
  name: string;
  designation: string;
  department: string;
  reportsTo?: string | null;
  children?: OrgChartNode[];
};

export type EmployeeDetail = {
  id: string;
  employeeId: string;
  name: string;
  email?: string;
  phone?: string;
  department: string;
  designation: string;
  grade?: string;
  joiningDate: string;
  confirmationDate?: string;
  status: string;
  reportingTo?: string;
  postingLocation?: string;
  // GAP-HR-EMPLOYEES-DETAIL-05: already validated by EmployeeDetailSchema
  // (packages/schemas/src/web.ts, `.nullable()` -- always present, masked
  // at source by hrms-service's queries.ts, never omitted) and already
  // returned end-to-end, but never declared on this convenience type, so
  // employees/[id]/page.tsx could not read them without an `as
  // Record<string, unknown>` cast (same class of gap as managerId below).
  bankAccountNo: string | null;
  bankIfsc: string | null;
  pan: string | null;
  // Real FK (hrms_employees.manager_id) -- already returned by
  // getEmployeeDetail and declared on EmployeeDetailSchema (packages/
  // schemas/src/web.ts), but never added here; EditEmployeeForm.tsx had to
  // read it via an `as Record<string, unknown>` cast, same gap as the
  // statutory fields below. Added now (GAP-HR-SF-06) so the EntityPicker
  // adoption can seed the manager picker's value from a properly typed
  // field instead of adding yet another cast.
  managerId?: string;
  // GAP-HR-EMPLOYEES-DETAIL-EDIT-04 / GAP-HR-SF-06: same gap, same fix, for
  // the pay-structure picker.
  payStructureId?: string;
  /** GAP-HR-EMPLOYEES-NEW-02: basic pay in paise; present only when the caller is an HR role (see EmployeeDetailSchema). */
  basicMinor?: number;
  // GAP-HR-EMPLOYEES-NEW-01 (migration 0178): profile fields collected by the
  // Add Employee wizard, returned by getEmployeeDetail and declared on
  // EmployeeDetailSchema (packages/schemas/src/web.ts).
  serviceGrade?: string;
  maritalStatus?: string;
  bloodGroup?: string;
  shift?: string;
  costCenterId?: string;
  /** State of employment (ISO 3166-2:IN code), the professional-tax state. */
  workStateCode?: string;
  /** UAT b18: recorded pension scheme (GPF | NPS | EPF | UPS | CPF), see EmployeeDetailSchema. */
  pensionScheme?: string;
  /** UAT b18: statutory ids missing for that scheme, e.g. ["UAN_MISSING"]; absent when complete. */
  statutoryIncomplete?: string[];
  /** S8 G5 read-model (contract + project snapshot); present only for tenants that opted in. */
  contractId?: string;
  contractStartDate?: string;
  contractEndDate?: string;
  contractStatus?: string;
  contractRenewalCount?: number;
  primaryProjectId?: string;
  projectCode?: string;
  projectName?: string;
  projectManagerId?: string;
};

// Procurement types
export type ProcurementDashboard = {
  pendingIndents: number;
  activePOs: number;
  grnsThisMonth: number;
  /** null = not available from procurement-service (GAP-PROCUREMENT-DASHBOARD-05). */
  contractRenewalsDue: number | null;
};

export type IndentSummary = {
  id: string;
  indentNo: string;
  requestedBy: string;
  department: string;
  itemCount: number;
  estimatedAmount: number;
  requestDate: string;
  requiredByDate?: string;
  // tender_required/closed: real backend states (procurement-service
  // indent/domain.ts IndentStatus; DB CHECK constraint, migration 0015)
  // that apiMappers.ts's mapProcurementIndentSummaries used to fold into
  // "pending_approval"/"approved" by default -- see the fix comment there.
  status: "draft" | "pending_approval" | "tender_required" | "approved" | "rejected" | "converted_to_po" | "closed";
};

export type IndentDetail = IndentSummary & {
  // GAP-PROCUREMENT-INDENTS-DETAIL-02: the justification an approver needs to
  // read; collected on the create form (required, min 3) and returned by
  // procurement-service getIndent (indent/queries.ts). Optional so an older
  // payload without it still maps.
  purpose?: string;
  lineItems: Array<{
    itemCode: string;
    itemName: string;
    quantity: number;
    unit: string;
    estimatedUnitPrice: number;
    totalPrice: number;
  }>;
  approvalTrail: Array<{
    actor: string;
    /** UX-R5: the actor id behind `actor`. */
    actorId?: string;
    action: string;
    timestamp: string;
    remarks?: string;
  }>;
  /** UX-R5: the maker (created_by) id behind requestedBy. */
  requestedById?: string;
  /**
   * GAP-PROCUREMENT-INDENTS-DETAIL-05: false when the workflow engine could not
   * be asked, so an empty trail must not be read as "never decided". Absent on
   * older servers (treated as available).
   */
  approvalTrailAvailable?: boolean;
};

export type VendorDetail = {
  id: string;
  vendorCode: string;
  name: string;
  gstin?: string;
  panNo?: string;
  category: string;
  empanelmentStatus: "empanelled" | "provisional" | "blacklisted" | "not_empanelled";
  /** Buyer feedback rating (1-5). Distinct from the scorecard score below; always labelled as such. */
  rating?: number;
  /** D4c #22/#23: the single vendor rating scale - scorecard score out of 100 (absent/null = not scored yet). */
  performanceScore?: number | null;
  /** D4c #22/#23: scorecard band for performanceScore. */
  performanceBand?: "A" | "B" | "C" | "D" | null;
  contactPerson?: string;
  email?: string;
  phone?: string;
  address?: string;
  bankAccountNo?: string;
  ifscCode?: string;
  kycStatus?: string;
  kycVerifiedAt?: string | null;
  /** GAP-PROCUREMENT-VENDORS-DETAIL-04: latest active empanelment validity (YYYY-MM-DD); absent when open-ended / none. */
  empanelmentValidTill?: string | null;
  /** True when every empanelment on file is past its date or no longer active. */
  empanelmentLapsed?: boolean;
};

export type RFQSummary = {
  id: string;
  rfqNo: string;
  title: string;
  indentRef?: string;
  vendorsInvited: number;
  responsesReceived: number;
  closingDate: string;
  status: "draft" | "issued" | "closed" | "cancelled" | "awarded";
};

export type RFQDetail = RFQSummary & {
  description?: string;
  awardedResponseId?: string | null;
  lineItems: Array<{ itemId?: string; itemName: string; quantity: number; unit: string }>;
  responses: Array<{
    vendorId: string;
    vendorName: string;
    responseId: string;
    /** Integer minor units (paise) as a string; undefined while sealed. */
    totalAmountMinor?: string;
    sealed: boolean;
    lineRates: Array<{ itemId?: string; itemName?: string; unitPriceMinor: string }>;
    submittedAt: string;
    status: string;
  }>;
};

export type GRNStatus =
  | "pending"
  | "draft"
  | "under_inspection"
  | "received"
  | "quality_check"
  | "accepted"
  | "partially_rejected"
  | "rejected"
  | "dispatched";

export type GRNSummary = {
  id: string;
  grnNo: string;
  poRef: string;
  // GAP2-PROCUREMENT-GRN-DETAIL-06: the resolved PO uuid (for linking) and human
  // PO number (for display), derived server-side from the opaque `poRef`
  // composite. Optional so an unresolvable/absent ref falls back to "—".
  poId?: string;
  poNo?: string;
  vendor: string;
  receivedDate: string;
  receivedBy: string;
  itemCount: number;
  totalValue: number;
  status: GRNStatus;
  threeWayMatch?: boolean;
};

export type GRNDetail = GRNSummary & {
  vendorId?: string;
  /** UAT b10 F95: receiving inventory store (absent for a GRN created before it was recorded). */
  storeId?: string;
  notes?: string;
  // GAP-PROCUREMENT-GRN-DETAIL-02: `undefined` means the three-way match has
  // not been computed yet (GRN still awaiting inspection). It must stay
  // distinct from `false` (computed, mismatch) so an uninspected GRN does not
  // read as a red mismatch. Previously forced to `boolean` (defaulting to
  // false) in the mapper.
  threeWayMatch?: boolean;
  // GAP-PROCUREMENT-GRN-DETAIL-03: user id (JWT sub) of whoever created/received
  // this GRN, so the detail page can pre-empt a separation-of-duties block when
  // the viewer is the creator (the server stays authoritative).
  createdBy?: string;
  items: Array<{
    id?: string;
    poItemRef: string;
    itemCode: string;
    orderedQty: number;
    receivedQty: number;
    acceptedQty: number;
    unit: string;
  }>;
  inspection: {
    inspectorId: string;
    inspectionDate: string;
    result: string;
    remarks?: string;
  } | null;
};

/** Store Receipt Note (SRN) — GFR Rule 149 signed acceptance gating payment on a GRN. */
export type SrnDetail = {
  id: string;
  grnId: string;
  storeOfficerId: string;
  // GAP-PROCUREMENT-GRN-DETAIL-SRN-02: display name / designation of the store
  // officer when the SRN API supplies it, so the page can show a name instead
  // of a raw UUID. The id stays authoritative; this is display-only.
  storeOfficerName?: string;
  receivedAt: string | null;
  remarks?: string;
  status: "draft" | "signed";
  createdAt: string;
};

/** Goods return awaiting/undergoing QC — inventory-service (SVC-053). */
export type GoodsReturnDetail = {
  id: string;
  originalIssueId: string;
  itemId: string;
  storeId: string;
  qty: number;
  reason: string;
  qcStatus: "pending" | "passed" | "failed" | "conditional";
  qcInspectedBy: string | null;
  qcInspectedAt: string | null;
  qcNotes: string | null;
  disposition: "pending" | "restock" | "quarantine" | "scrap";
  createdAt: string;
  /** User id (JWT sub) that recorded the return; the maker, who may not record its QC verdict when maker-checker is on. */
  createdBy?: string;
  /** Display names resolved server-side from identity-service; absent when not resolvable. */
  createdByName?: string;
  qcInspectedByName?: string;
};

export type TenderSummary = {
  id: string;
  tenderNo: string;
  title: string;
  type: "open" | "limited" | "single_source" | "gem";
  estimatedValue: number;
  publishDate?: string;
  bidClosingDate: string;
  openingDate?: string;
  // GAP-PROCUREMENT-TENDERS-02 / DETAIL-02: the two evaluation phases are now
  // surfaced distinctly; the legacy collapsed "evaluation" is kept in the union
  // for backward compatibility with older cached payloads. Mirrors
  // TenderSummarySchema in packages/schemas/src/web.ts.
  status: "draft" | "published" | "evaluation" | "technical_evaluation" | "financial_evaluation" | "awarded" | "cancelled";
  bidsReceived: number;
  /** UAT Phase 2 C4: real number of bid rows (bidsReceived is a stale counter). Absent from older servers. */
  bidCount?: number;
};

export type TenderDetail = TenderSummary & {
  scope?: string;
  eligibilityCriteria?: string;
  // GAP-PROCUREMENT-TENDERS-DETAIL-05: EMD captured on create, now surfaced on
  // the detail page. Minor units (paise). Optional for backward compatibility.
  emdAmountMinor?: number;
  // GAP-PROCUREMENT-TENDERS-DETAIL-03: identities for the UI-side maker-checker
  // gate (Award hidden/disabled for the creator / technical evaluator). The
  // server remains the authority (award consumer re-checks SoD in-txn).
  createdBy?: string;
  techEvaluatedBy?: string | null;
  // GAP-PROCUREMENT-TENDERS-DETAIL-05: NIT presence + document count so Publish
  // can be gated and a NIT-missing cue shown. Optional for backward compat.
  hasNit?: boolean;
  documentCount?: number;
  // GAP-PROCUREMENT-TENDERS-NEW-01/02: indent link + single-source justification.
  indentRef?: string;
  justificationCategory?: string;
  justification?: string;
  approvingAuthority?: string;
  bids: Array<{
    // bidId: needed by the tender lifecycle UI to submit per-bid technical
    // evaluation results (POST /v1/procurement/tenders/:id/technical-evaluation
    // takes { results: [{ bidId, qualified, score }] }) — vendorId alone can't
    // stand in for it (a vendor's identity, not the bid row itself). Optional
    // so any other consumer relying on the previous shape can't break.
    bidId?: string;
    vendorId: string;
    vendorName: string;
    // Optional: procurement-service's getTenderDetail deliberately omits this
    // for any bid whose financial envelope hasn't been opened yet — the
    // two-envelope bid-sealing property (GFR two-bid system). Keep this in
    // sync with TenderDetailSchema in packages/schemas/src/web.ts, which is
    // the corrected, authoritative shape enforced server-side.
    bidAmount?: number;
    technicalScore?: number;
    financialScore?: number;
    // GAP-PROCUREMENT-TENDERS-DETAIL-02: whether this bid's sealed financial
    // envelope has been opened — the lifecycle UI gates Award on this, not a
    // guess from whether bidAmount happens to be present. Optional for backward
    // compatibility; mirrors TenderDetailSchema in packages/schemas/src/web.ts.
    financialOpened?: boolean;
    status: string;
  }>;
};

export type PurchaseOrderListItem = {
  id: string;
  poNo: string;
  vendor: string;
  amount: number;
  orderDate: string;
  deliveryDate?: string;
  grnStatus?: string;
  status: "draft" | "pending" | "approved" | "rejected" | "dispatched" | "partial_grn" | "fully_received" | "cancelled" | "gem_placed" | "closed";
};

export type PODetail = {
  id: string;
  poNo: string;
  vendor: string;
  vendorId?: string;
  /** UX-R5: the maker (created_by) id. */
  createdById?: string;
  /** UX-R5: the indent this PO was raised from (a uuid or an opaque procurement_indent:uuid ref). */
  indentRef?: string;
  /** UX-R5: the budget sanction reference backing the PO, when any. */
  sanctionRef?: string;
  orderDate: string;
  deliveryDate?: string;
  totalAmount: number;
  status: "draft" | "pending" | "approved" | "rejected" | "dispatched" | "partial_grn" | "fully_received" | "cancelled" | "gem_placed" | "closed";
  /** UAT bundle 22 (W2): the checker's reason, present only on a rejected PO. */
  rejectionReason?: string;
  lineItems: Array<{
    itemCode: string;
    itemName: string;
    quantity: number;
    unit: string;
    unitPrice: number;
    totalPrice: number;
    grnQty: number;
  }>;
};

// CRM + Helpdesk + Citizen types

export type CRMDashboard = {
  totalContacts: number;
  openDeals: number;
  activitiesToday: number;
  pipelineValue: number;
};

export type DealSummary = {
  id: string;
  dealName: string;
  contactId?: string;
  contactName?: string;
  stage: "prospecting" | "qualification" | "proposal" | "negotiation" | "closed_won" | "closed_lost";
  /**
   * Deal value in MINOR units (paise) as an exact digit string — never a JS
   * number. GAP-CRM-DEALS-04: a number invites float arithmetic and loses
   * precision above 2^53 paise, contrary to CLAUDE.md's "money is bigint minor
   * units" rule. Callers sum with BigInt and render via formatMoney (which
   * accepts a string). "0" means a genuine zero; the mapper never fabricates a
   * value for missing data.
   */
  amount: string;
  owner: string;
  closeDate?: string;
  /**
   * Win probability 0-100. Absent when the service sent none (GAP-CRM-OPPORTUNITIES-NEW-06): the
   * UI shows a dash rather than coercing a missing value to a real-looking 0%.
   */
  probability?: number;
  status: "open" | "won" | "lost";
  /** Optimistic-lock row version (services/crm-service deals.version) — required by PATCH .../stage. */
  version?: number;
};

export type ContactDetail = {
  id: string;
  name: string;
  organization?: string;
  /** GAP-CRM-CONTACTS-NEW-02: linked account id (if any) so the edit form can
   *  seed an account picker and preserve the link on save. */
  accountId?: string | null;
  email?: string;
  phone?: string;
  designation?: string;
  city?: string;
  leadStatus?: string;
  marketingConsent?: boolean;
  /** GAP-CRM-CONTACTS-DETAIL-EDIT-07: DPDP consent record + editable identifiers
   *  so the edit form can seed and update them, not just capture at creation. */
  consentPurpose?: string | null;
  consentChannel?: string | null;
  consentDate?: string | null;
  consentUpdatedAt?: string | null;
  gstin?: string | null;
  pan?: string | null;
  pincode?: string | null;
  leadSource?: string | null;
  lastActivityDate?: string;
  /** LQ-003 classification / segmentation. */
  temperature?: string;
  priority?: string;
  segment?: string;
  product?: string;
  region?: string;
  expectedValueMinor?: string;
  expectedValueDisplay?: string;
  tags: string[];
  deals: Array<{ id: string; dealName: string; stage: string; amount: number }>;
  activityTimeline: Array<{
    id: string;
    type: string;
    subject: string;
    dueDate?: string;
    completedAt?: string;
    status: string;
  }>;
};

export type CRMActivityEntry = {
  id: string;
  type: "call" | "meeting" | "email" | "task" | "note" | "appointment" | "reminder" | "complaint";
  subject: string;
  relatedTo?: string;
  relatedType?: "contact" | "deal" | "other";
  dueDate?: string;
  completedAt?: string;
  owner: string;
  status: "open" | "overdue" | "completed" | "cancelled";
};

export type TicketDetail = {
  id: string;
  ticketNo: string;
  subject: string;
  description?: string;
  requesterName: string;
  requesterEmail?: string;
  assignedTo?: string;
  priority: "low" | "medium" | "high" | "critical";
  slaStatus: "within_sla" | "due_soon" | "breached";
  status: "open" | "in_progress" | "pending" | "resolved" | "closed";
  channel?: "web" | "email" | "phone" | "walk_in";
  createdAt: string | null;
  updatedAt: string | null;
  resolvedAt?: string;
  comments: Array<{
    id: string;
    author: string;
    content: string;
    createdAt: string | null;
    isInternal: boolean;
  }>;
};

export type TicketAnalytics = {
  totalTickets: number;
  openTickets: number;
  resolvedThisMonth: number;
  slaBreachedCount: number;
  avgResolutionHours: number;
  byPriority: Array<{ priority: string; count: number; pct: number }>;
  byChannel: Array<{ channel: string; count: number; pct: number }>;
};

export type CitizenRequestSummary = {
  id: string;
  requestNo: string;
  serviceType: string;
  citizenName: string;
  citizenPhone?: string;
  submittedAt: string;
  expectedResolutionDate?: string;
  status: "submitted" | "under_review" | "in_progress" | "resolved" | "rejected";
  remarks?: string;
};

export type RTISummary = {
  id: string;
  rtiNo: string;
  applicantName: string;
  subject: string;
  publicAuthority?: string;
  filedDate: string;
  deadlineDate?: string;
  transferredTo?: string;
  status: "received" | "forwarded" | "under_review" | "replied" | "appeal" | "closed";
  isFirstAppeal: boolean;
};

export type ProjectsDashboard = {
  totalProjects: number;
  onTrackPct: number;
  delayed: number;
  totalOutlay: number;
};

export type ProjectSummary = {
  id: string;
  projectCode: string;
  name: string;
  scheme?: string;
  department?: string;
  startDate: string;
  expectedEndDate?: string;
  totalBudget: number;
  expenditure: number;
  completionPct: number;
  status: "planning" | "active" | "on_hold" | "completed" | "cancelled" | "delayed";
  /**
   * RAG (Red/Amber/Green) health signal, computed by the project-service RAG
   * scheduler (services/project-service/src/modules/project/rag.ts) from
   * milestone slippage and financial/physical variance. Distinct from
   * `status`: `status` is the lifecycle stage (planning/active/on_hold/
   * completed/cancelled), and only folds RAG in one direction (a red,
   * active project's status flips to "delayed"). `rag` is the raw signal --
   * the only way to tell amber ("at risk") from green ("on track"), and to
   * keep a "delayed" (red) project attributable to "active" in a breakdown.
   */
  rag: "green" | "amber" | "red";
};

export type ProjectDetail = ProjectSummary & {
  description?: string;
  milestones: Array<{
    id: string;
    title: string;
    dueDate: string;
    completedDate?: string;
    status: "pending" | "completed" | "delayed";
  }>;
  fundReleases: Array<{
    id: string;
    releaseDate: string;
    amount: number;
    remarks?: string;
  }>;
};

export type MilestoneSummary = {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  dueDate: string;
  completedDate?: string;
  status: "pending" | "completed" | "delayed";
  remarks?: string;
};

export type FundReleaseSummary = {
  id: string;
  releaseNo: string;
  /** Historical alias: carries the scheme id (kept for existing consumers). */
  projectId: string;
  /** GAP-PROJECTS-FUND-RELEASES-03: the explicit scheme id; mutation routes use this. */
  schemeId?: string;
  projectName: string;
  amount: number;
  releaseDate: string;
  releasedBy?: string;
  installmentNo?: number;
  remarks?: string;
  status: "pending" | "sanctioned" | "returned" | "released" | "utilized";
};

export type SchemeSummary = {
  id: string;
  schemeCode: string;
  name: string;
  ministry?: string;
  department?: string;
  fundingType: "central" | "state" | "centrally_sponsored" | "external";
  // GAP2-PROJECTS-SCHEMES-MONEY-04: bigint MINOR units (paise) as a string,
  // same convention as SchemeDetail's *Minor fields — render with formatMoney.
  totalAllocation: string;
  releasedAmount: string;
  projectCount: number;
  status: "active" | "completed" | "cancelled";
};

export type SchemeDetailProject = {
  id: string;
  code: string;
  name: string;
  status: string;
  budgetMinor: string;
};

/**
 * COMP-016: real per-tenant scheme-detail shape (GET /v1/projects/schemes/:id).
 * Deliberately NOT `SchemeSummary & {...}` -- SchemeSummary's totalAllocation/
 * releasedAmount are whole-rupee numbers (project-service's minorToAmount()),
 * while this detail response keeps money in MINOR units as strings so
 * formatMoney() on the frontend can format it directly (see the loader/page
 * for why: the list page's own SchemesTable.tsx passes a minorToAmount()'d
 * rupee number straight into formatMoney(), which treats a bare number as
 * paise and under-displays every figure 100x -- this shape sidesteps that
 * unit mismatch rather than repeating it).
 *
 * COMP-016 follow-up (migration 0021): nodalOfficer, department,
 * beneficiaries, startDate and endDate used to be deliberately absent here --
 * no column for any of the five existed anywhere in project-service's schema,
 * and adding them was an open product/schema decision this type explicitly
 * declined to paper over with invented fields. That decision is now: add the
 * columns. All five stay `?: T` (never `T | null`): under this repo's
 * exactOptionalPropertyTypes, that means "absent or T", matching
 * sanctionRef's existing convention above and getSchemeDetail()'s existing
 * "omit the key when there's no value" pattern -- unchanged for these five.
 */
export type SchemeDetail = {
  id: string;
  schemeCode: string;
  name: string;
  fundingType: "central" | "state" | "centrally_sponsored" | "external";
  fundingPattern: string;
  sanctionRef?: string;
  totalOutlayMinor: string;
  releasedMinor: string;
  utilisedMinor: string;
  utilisationPct: number;
  status: "active" | "completed" | "cancelled";
  projects: SchemeDetailProject[];
  nodalOfficer?: string;
  department?: string;
  beneficiaries?: number;
  startDate?: string;
  endDate?: string;
};

export type GrantsDashboard = {
  totalGrants: number;
  disbursedAmount: number;
  pendingUCs: number;
  totalGrantees: number;
};

export type GrantSummary = {
  id: string;
  grantNo: string;
  title: string;
  grantor?: string;
  granteeId?: string;
  granteeName?: string;
  /** GAP-GRANTS-LIST-03: beneficiary type; absent on older services. */
  granteeType?: string;
  /** GAP-GRANTS-LIST-03: true when granteeName is the server-masked form of a natural person's name. */
  granteeNameMasked?: boolean;
  totalAmount: number;
  disbursedAmount: number;
  pendingAmount: number;
  sanctionDate: string;
  purpose?: string;
  status: "active" | "completed" | "suspended" | "cancelled";
};

export type GrantDetail = GrantSummary & {
  conditions?: string;
  installments: Array<{
    id: string;
    installmentNo: number;
    amount: number;
    scheduledDate: string;
    releasedDate?: string;
    status: "pending" | "released" | "utilized";
  }>;
  ucs: Array<{
    id: string;
    ucNo: string;
    amount: number;
    period: string;
    status: string;
  }>;
};

export type GranteeSummary = {
  id: string;
  granteeCode: string;
  name: string;
  type: "individual" | "institution" | "society" | "mission";
  registrationNo?: string;
  panNo?: string;
  contactPerson?: string;
  email?: string;
  phone?: string;
  activeGrants: number;
  totalGrantsReceived: number;
  ucCompliancePct: number;
};

// GAP-GRANTS-GRANTEES-04: single-grantee read for the grantee detail route.
// Mirrors grant-service beneficiary.grant_beneficiaries (name/type/category/
// geography/status/incomeAnnualMinor). PII identifiers (registration/PAN) are
// masked at the UI boundary for non-privileged roles.
export type GranteeDetail = {
  id: string;
  name: string;
  type: "individual" | "institution" | "society" | "mission";
  category?: string | null;
  geography?: string | null;
  status: string;
  incomeAnnualMinor?: string | null;
  registrationNo?: string | null;
  panNo?: string | null;
};

export type GrantInstallmentSummary = {
  id: string;
  grantId: string;
  grantNo: string;
  /** null when the grantee could not be resolved. */
  granteeName: string | null;
  installmentNo: number;
  /** Minor units (paise). */
  amount: number;
  scheduledDate: string;
  releasedDate?: string;
  status: "pending" | "released" | "utilized";
  /** GAP-GRANTS-INSTALLMENTS-03: release eligibility of the grant; only "active" grants may be released. */
  grantStatus?: "active" | "completed" | "suspended" | "cancelled";
  /** GAP-GRANTS-INSTALLMENTS-03: last 4 digits of the payee account (null = none registered). */
  payeeAccountLast4?: string | null;
  payeeIfsc?: string | null;
};

export type GrantRelease = {
  id: string;
  releaseNo: string;
  grantId: string;
  grantNo: string;
  /** GAP-GRANTS-DISBURSEMENTS-DETAIL-08: null when the grantee is unresolved
   *  (was a magic "—" sentinel string). */
  granteeName: string | null;
  /** GAP-GRANTS-DISBURSEMENTS-DETAIL-02 (money unit): MINOR units (paise),
   *  bigint-safe integer on the wire — not rupees. Display with formatMoney. */
  amount: number;
  releaseDate: string;
  bankRef?: string;
  status: "pending" | "processed" | "credited";
};

export type GrantUtilization = {
  id: string;
  ucNo: string;
  grantId: string;
  grantNo: string;
  granteeName: string;
  amount: number;
  periodFrom: string;
  periodTo: string;
  submittedDate?: string;
  verifiedDate?: string;
  status: "pending" | "submitted" | "verified" | "rejected";
};

// Establishment types
export type EstabDashboard = {
  /** Files with status "active" (the service count; the File Register shows the same figure). */
  filesActive: number;
  meetingsToday: number;
  vehiclesInUse: number;
  complianceItemsDue: number;
  slaBreached: number;
  dakPending: number;
  avgPendencyDays: number;
  /** Files open at any stage (not closed, archived or disposed) — GAP-ESTAB-DASHBOARD-05. */
  openFiles: number;
  /** Whole IST days since creation of the oldest open file; 0 when none is open. */
  oldestPendencyDays: number;
};

export type EstabFileSummary = {
  id: string;
  fileNo: string;
  subject: string;
  classification: "top_secret" | "secret" | "confidential" | "restricted" | "unclassified";
  department?: string;
  createdBy: string;
  createdDate: string;
  currentHolder?: string;
  /**
   * Register vocabulary. The service statuses are draft | active | closed | transferred | archived
   * (files.estab_files CHECK); the mapper keeps a draft as "draft" (never labelled Active),
   * and "closed" (what a file close writes) is kept distinct. "draft" and
   * "transferred" are kept as the raw service value. "pending" and
   * "disposed" are register-side values. closed, archived and disposed are terminal
   * (isFileReadOnly in estab/files/[id]/FileDetailActions.tsx); closed and archived are never overdue.
   */
  status: "draft" | "active" | "pending" | "closed" | "transferred" | "archived" | "disposed";
  dueDate?: string;
  tags: string[];
};

export type EstabFileDetail = EstabFileSummary & {
  // GAP-ESTAB-FILES-DETAIL-06: these fields are produced by mapEstabFileDetail
  // and read by the detail page; declaring them here removes ad-hoc `as` casts
  // in page.tsx / the mapper so an API-shape change is caught by tsc.
  dakNo?: string;
  dueBy?: string;
  movementHistory?: Array<{
    id: string;
    fromOfficerId?: string | null;
    toOfficerId: string;
    action?: string | null;
    movedAt: string;
    status?: string | null;
    remarks?: string | null;
  }>;
  noteSheets: Array<{
    id: string;
    author: string;
    content: string;
    timestamp: string;
    type: "note" | "order" | "remark";
    noteType?: string;
    noteStatus?: string;
    eSigned?: boolean;
    signedAt?: string | null;
  }>;
  dispatchHistory: Array<{
    id: string;
    dispatchedTo: string;
    dispatchedBy: string;
    timestamp: string;
    remarks?: string;
  }>;
  attachments: Array<{
    id: string;
    fileName: string;
    fileType: string;
    size: number;
    uploadedAt: string;
  }>;
};

export type MeetingSummary = {
  id: string;
  meetingNo: string;
  title: string;
  type: "cabinet" | "committee" | "department" | "review" | "external";
  scheduledDate: string;
  scheduledTime?: string;
  venue?: string;
  chairperson?: string;
  attendeesCount: number;
  agendaItemsCount: number;
  status: "scheduled" | "in_progress" | "completed" | "cancelled" | "postponed";
};

export type MeetingDetail = MeetingSummary & {
  /** Owner decision #30: the meeting-service meeting whose minutes workflow produces this meeting's MOM. */
  governanceMeetingId?: string | null;
  agenda: Array<{
    id: string;
    itemNo: number;
    title: string;
    description?: string;
    decision?: string;
  }>;
  minutes?: string;
  attendees: Array<{
    name: string;
    designation?: string;
    present: boolean;
  }>;
  actionPoints: Array<{
    id: string;
    description: string;
    assignedTo: string;
    dueDate?: string;
    status: "pending" | "completed";
  }>;
};

export type VehicleSummary = {
  id: string;
  vehicleNo: string;
  make: string;
  model: string;
  type: "sedan" | "suv" | "bus" | "van" | "truck" | "ambulance" | "other";
  assignedTo?: string;
  driverName?: string;
  fuelType: "petrol" | "diesel" | "cng" | "electric";
  status: "available" | "in_use" | "maintenance" | "reserved" | "disposed";
  lastServiceDate?: string;
  nextServiceDue?: string;
  odometerKm: number;
};

export type GuesthouseBookingSummary = {
  id: string;
  bookingNo: string;
  guestName: string;
  designation?: string;
  department?: string;
  checkInDate: string;
  checkOutDate: string;
  roomType?: string;
  roomNo?: string;
  purposeOfVisit?: string;
  status: "pending" | "confirmed" | "checked_in" | "checked_out" | "cancelled" | "rejected";
  /** Officer who raised the booking (maker); the approver must be someone else. */
  requestedBy?: string;
  decisionReason?: string;
};

export type ComplianceSummary = {
  id: string;
  complianceCode: string;
  title: string;
  category: string;
  frequency: "daily" | "weekly" | "monthly" | "quarterly" | "annual" | "one_time";
  dueDate: string;
  assignedTo?: string;
  /** Display name for `assignedTo`, resolved by the service (GAP-ESTAB-COMPLIANCE-04); absent when unresolvable. */
  assignedToName?: string;
  status: "pending" | "complied" | "overdue" | "not_applicable";
  lastCompliedDate?: string;
  remarks?: string;
};

export type LibraryBookSummary = {
  id: string;
  accessionNo: string;
  title: string;
  author?: string;
  isbn?: string;
  category?: string;
  copiesTotal: number;
  copiesAvailable: number;
  status: "available" | "unavailable" | "withdrawn";
};

export type LibraryIssueSummary = {
  id: string;
  bookId: string;
  bookTitle?: string;
  borrowerRef: string;
  issuedAt: string;
  dueAt: string;
  returnedAt?: string;
  status: "issued" | "returned" | "overdue";
  /** Owner decision #29: how many times the loan was renewed. */
  renewalCount?: number;
  /** Owner decision #29: condition the book came back in (absent for legacy returns). */
  returnCondition?: "good" | "fair" | "damaged";
  returnNotes?: string;
};

export type AssetDashboard = {
  totalAssets: number;
  fixedAssets?: number;
  infraAssets?: number;
  underMaintenance: number;
  dueForDisposal: number;
  taggedAssets?: number;
  /** Paise as a digit string (GAP-ASSETS-DASHBOARD-03); null when the payload value is malformed. */
  netBlock: string | null;
  recentGrnAssets?: Array<{ id: string; code: string; name: string; acquisitionDate: string; acquisitionCost: string | null }>;
};

export type AssetSummary = {
  id: string;
  assetCode: string;
  name: string;
  category: string;
  type: "fixed" | "infra" | "movable" | "it" | "vehicle" | "other";
  purchaseDate: string;
  purchaseCost: number;
  currentValue: number;
  location?: string;
  assignedTo?: string;
  department?: string;
  /**
   * "unknown" is a status the backend sent that this UI does not recognise (GAP-ASSETS-LIST-04): it is shown as
   * such, never folded into "active". lost / scrapped are real asset-service statuses (migration 0011).
   */
  status: "active" | "in_use" | "maintenance" | "disposed" | "condemned" | "written_off" | "lost" | "scrapped" | "unknown";
  /** Barcode/QR tag when the asset has been tagged (GAP-ASSETS-FIXED-ASSETS-03). */
  barcode?: string;
  /** The registered functional location the asset sits in (GAP-ASSETS-LOCATIONS-03); `location` is its display text. */
  locationId?: string;
  /** Finance-side state of the acquisition journal: none | awaiting_accounts | pending | posted | failed. */
  glPostStatus?: string;
  glPostError?: string;
  condition?: "excellent" | "good" | "fair" | "poor";
};

export type AssetDetail = AssetSummary & {
  description?: string;
  serialNo?: string;
  warrantyExpiry?: string;
  depreciationSchedule: Array<{
    year: number;
    openingValue: number;
    depreciationAmount: number;
    closingValue: number;
    rate: number;
  }>;
  maintenanceHistory: Array<{
    id: string;
    date: string;
    type: string;
    description: string;
    cost: number;
    vendor?: string;
  }>;
};

export type MaintenanceSummary = {
  id: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  maintenanceType: "preventive" | "corrective" | "amc" | "breakdown";
  scheduledDate: string;
  completedDate?: string;
  vendor?: string;
  estimatedCost: number;
  actualCost: number;
  status: "scheduled" | "in_progress" | "completed" | "cancelled" | "overdue";
  remarks?: string;
  /** Finance-side state of the maintenance journal: none | awaiting_accounts | pending | posted | failed. */
  glPostStatus?: string;
  glPostError?: string;
};

export type StockDashboard = {
  totalSKUs: number;
  lowStockAlerts: number;
  /** GAP-STOCK-DASHBOARD-04: active items with on-hand qty <= 0. */
  stockOuts: number;
  grnsThisMonth: number;
  /** GAP2-STOCK-DASHBOARD-01: inventory valuation as a bigint-paise string
   *  (money is bigint minor units end-to-end; a float lost precision past
   *  Number.MAX_SAFE_INTEGER paise). formatMoney() accepts strings. */
  inventoryValue: string;
};

export type StockItemSummary = {
  id: string;
  itemCode: string;
  name: string;
  category: string;
  unit: string;
  /** null = the service did not report a level (never a fabricated 0). */
  currentStock: number | null;
  minStockLevel: number;
  maxStockLevel?: number;
  /** Paise; null = not reported. */
  unitCost: number | null;
  /** Paise; null = not reported. */
  totalValue: number | null;
  warehouseLocation?: string;
  /** null = unknown because currentStock is unknown (not "low", not "OK"). */
  isLowStock: boolean | null;
  /**
   * Computed display status (GAP-STOCK-LIST-03):
   *   'out'     — currentStock <= 0 (regardless of reorder level)
   *   'low'     — currentStock > 0 && minStockLevel > 0 && currentStock <= minStockLevel
   *   'ok'      — currentStock > minStockLevel (or minStockLevel = 0 with stock on hand)
   *   'unknown' — currentStock is null
   */
  stockStatus: "out" | "low" | "ok" | "unknown";
  lastReceivedDate?: string;
  lastIssuedDate?: string;
};

export type StockItemDetail = StockItemSummary & {
  description?: string;
  hsnCode?: string;
  gstRate?: number;
  stockLedger: Array<{
    id: string;
    date: string;
    type: StockLedgerEntry["type"];
    quantity: number;
    direction: StockLedgerEntry["direction"];
    signedQuantity: number;
    unitCost: number;
    totalValue: number;
    referenceNo?: string;
    party?: string;
    balance: number;
  }>;
};

export type StockLedgerEntry = {
  id: string;
  /** Stock-service item id, when the ledger row carried one (used to join item SKU/name). */
  itemId?: string;
  itemCode: string;
  itemName: string;
  date: string;
  /** "other" = a voucherType the web app does not recognise (never defaulted to "receipt"). */
  type: "receipt" | "issue" | "transfer" | "adjustment" | "other";
  /** Absolute movement size (never negative). Use `direction`/`signedQuantity` for sign. */
  quantity: number;
  /** Whether the movement added ("in") or removed ("out") stock. */
  direction: "in" | "out";
  /** qtyIn - qtyOut: positive adds stock, negative removes it. */
  signedQuantity: number;
  unitCost: number;
  totalValue: number;
  referenceNo?: string;
  party?: string;
  warehouseLocation?: string;
  balance: number;
};

/**
 * Cycle count — physical vs. system on-hand quantity comparison, with
 * auto-adjust threshold and a supervisor approve/reject workflow above it.
 * Mirrors `services/inventory-service/src/modules/cycle-count/schema.ts`.
 */
export type CycleCountStatus = "pending" | "auto_posted" | "pending_approval" | "approved" | "rejected";

export type CycleCountDetail = {
  id: string;
  itemId: string;
  warehouseId: string;
  systemQty: number;
  physicalQty: number;
  variance: number;
  absVariance: number;
  autoAdjustThreshold: number;
  reasonCode: string;
  status: CycleCountStatus;
  approvedBy?: string;
  approvedAt?: string;
  rejectedBy?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  /** User id (JWT sub) that recorded the count; the maker, who may not approve it. */
  createdBy?: string;
  /** Id of the stock-adjustment movement this count posted (approved/auto_posted only). */
  adjustmentId?: string;
  /** Display names resolved server-side from identity-service; absent when not resolvable. */
  approvedByName?: string;
  rejectedByName?: string;
  countedAt: string;
  createdAt: string;
  version: number;
};

// ── Audit types ───────────────────────────────────────────────────────────────

export type AuditDashboard = {
  openObservations: number;
  riskRegisterItems: number;
  cagParas: number;
  compliancePct: number;
};

export type AuditObservationSummary = {
  id: string;
  observationNo: string;
  title: string;
  type: "internal" | "cag" | "statutory" | "concurrent";
  severity: "critical" | "major" | "minor" | "observation";
  department?: string;
  auditPeriod?: string;
  raisedDate: string;
  dueDate?: string;
  status: "open" | "replied" | "partially_closed" | "closed" | "compliance_pending";
  para?: string;
  amount?: number;
};

export type AuditObservationDetail = AuditObservationSummary & {
  description?: string;
  amount?: number;
  recommendations?: string;
  replies: Array<{
    id: string;
    repliedBy: string;
    content: string;
    repliedAt: string;
    acceptedByAuditor?: boolean;
  }>;
  closureDetails?: string;
};

export type RiskSummary = {
  id: string;
  riskCode: string;
  title: string;
  category: "financial" | "operational" | "compliance" | "reputational" | "strategic" | "it";
  likelihood: "rare" | "unlikely" | "possible" | "likely" | "almost_certain";
  impact: "negligible" | "minor" | "moderate" | "major" | "catastrophic";
  riskScore: number;
  owner?: string;
  mitigationStatus: "not_started" | "in_progress" | "implemented" | "accepted";
  reviewDate?: string;
  status: "open" | "mitigated" | "closed" | "escalated";
};

export type AuditPlanItem = {
  id: string;
  auditUnit: string;
  department: string;
  type: "routine" | "special" | "compliance" | "performance";
  // GAP-AUDIT-PLAN-01 / PLAN-03: projected from the parent audit_plans row
  // (plan number, title, chosen risk level). Optional to stay backward
  // compatible with producers that do not yet join to the parent plan.
  planNo?: string;
  title?: string;
  riskLevel?: "low" | "medium" | "high";
  // GAP-AUDIT-PLAN-05: parent audit_plans id, used by the plan-level defer/complete routes.
  planId?: string;
  plannedFrom: string;
  plannedTo: string;
  auditorTeam?: string;
  status: "planned" | "in_progress" | "completed" | "deferred";
};

export type AuditComplianceItem = {
  id: string;
  lawOrRule: string;
  section?: string;
  requirement: string;
  frequency: string;
  dueDate: string;
  department?: string;
  status: "complied" | "pending" | "overdue" | "na";
  evidence?: string;
};

export type AuditExportJob = {
  id: string;
  jobType: string;
  requestedBy: string;
  requestedAt: string;
  completedAt?: string;
  format: "pdf" | "xlsx" | "csv";
  status: "queued" | "processing" | "completed" | "failed";
  downloadUrl?: string;
  // GAP-AUDIT-EXPORTS-04: distinguishing metadata for same-day exports.
  periodFrom?: string;
  periodTo?: string;
  rowCount?: number | null;
  includesPii?: boolean;
};

export type CagParaSummary = {
  id: string;
  // GAP-AUDIT-CAG-04: nullable — audit-service rows need not carry a human
  // report year / department name (only opaque refs), and we no longer fall
  // back to those refs for display.
  reportYear: string | null;
  paraNo: string;
  department: string | null;
  // GAP-AUDIT-CAG-01: optional — the paras API returns one row per paragraph
  // with no per-report aggregate; these were fabricated and are no longer
  // populated by the mapper. Kept optional (not removed) so any other
  // consumer compiles unchanged.
  totalParas?: number;
  settled?: number;
  pending?: number;
  // GAP-AUDIT-CAG-03: "unknown" = a backend status the web does not model; the
  // raw API value is kept in rawStatus and shown humanized, never as "Under Review".
  status: "under_review" | "partially_settled" | "nearly_settled" | "settled" | "unknown";
  rawStatus?: string;
};

export type VigilanceCaseSummary = {
  id: string;
  caseNo: string;
  officer: string;
  charges: string;
  // GAP-AUDIT-VIGILANCE-04: "unknown" = unmodelled or missing; raw value kept so a
  // new stage is never shown as the earliest stage / "Pending".
  inquiryStatus: "preliminary_enquiry" | "under_investigation" | "charge_sheet_issued" | "inquiry_complete" | "unknown";
  outcome: "pending" | "major_penalty" | "minor_penalty" | "exonerated" | "unknown";
  rawInquiryStatus?: string;
  rawOutcome?: string;
};

export type InvestigationSummary = {
  id: string;
  caseId: string;
  subject: string;
  assignedTo: string;
  started: string;
  findings: string;
  // GAP-AUDIT-INVESTIGATION-04: "unknown" represents a backend status the web
  // does not yet model (e.g. on_hold/reopened) — it must NOT be coerced to
  // in_progress (which inflated "Active Investigations").
  status: "in_progress" | "findings_submitted" | "closed" | "unknown";
  // GAP-AUDIT-INVESTIGATION-05: recorded when a case is closed (detail route only).
  closeOutcome?: string;
  closeReason?: string;
  closedAt?: string;
};

// ── Legal types ───────────────────────────────────────────────────────────────

export type LegalDashboard = {
  activeCases: number;
  hearingsThisWeek: number;
  ordersPending: number;
  /** null when not computable from recorded data (UI shows a dash). */
  opinionsDue: number | null;
  disposedCases: number;
  totalCases: number;
};

export type LegalCaseSummary = {
  id: string;
  caseNo: string;
  title: string;
  court: string;
  type: "civil" | "criminal" | "arbitration" | "tribunal" | "writ" | "appeal" | "other";
  /** GAP-LEGAL-CASES-NEW-01: free-text dispute description entered at registration. */
  subject?: string;
  filedDate: string;
  department?: string;
  petitioner?: string;
  respondent?: string;
  advocateName?: string;
  nextHearingDate?: string;
  status: "active" | "disposed" | "stayed" | "transferred" | "dismissed" | "settled" | "pending" | "appealed";
};

export type LegalCaseDetail = LegalCaseSummary & {
  description?: string;
  // F3: mirrors LegalCaseDetailSchema (packages/schemas/src/web.ts).
  privileged?: boolean;
  courtVerified?: boolean;
  advocateId?: string;
  hearings: Array<{
    id: string;
    date: string;
    court: string;
    purpose?: string;
    outcome?: string;
    nextDate?: string;
  }>;
  orders: Array<{
    id: string;
    date: string;
    orderNo?: string;
    /** GAP-LEGAL-CASES-DETAIL-01: the order kind (affidavit/order/judgment…). */
    orderType?: string;
    summary: string;
    complianceRequired: boolean;
    complianceDeadline?: string;
    status: "pending" | "complied" | "appealed";
  }>;
};

export type HearingSummary = {
  id: string;
  caseId: string;
  caseNo: string;
  caseTitle: string;
  court: string;
  date: string;
  time?: string;
  purpose?: string;
  outcome?: string;
  nextDate?: string;
  status: "scheduled" | "completed" | "adjourned" | "cancelled";
};

export type CourtOrderSummary = {
  id: string;
  caseId: string;
  caseNo: string;
  court: string;
  orderDate: string;
  orderNo?: string;
  orderType?: string;
  summary: string;
  complianceRequired: boolean;
  complianceDeadline?: string;
  department?: string;
  status: "pending" | "complied" | "appealed" | "stayed";
};

/** GAP2-LEGAL-COURT-ORDERS-10: compliance KPIs computed server-side over the
 * full tenant set (not a page slice). */
export type CourtOrderStats = {
  total: number;
  pendingCompliance: number;
  complied: number;
  contemptRisk: number;
};

/** GAP2-LEGAL-COURT-ORDERS-10: page-aware court-order response. */
export type CourtOrderPage = {
  items: CourtOrderSummary[];
  total: number;
  limit: number;
  offset: number;
  stats: CourtOrderStats;
};

export type LegalOpinionSummary = {
  id: string;
  opinionNo: string;
  subject: string;
  requestedBy: string;
  requestDate: string;
  dueDate?: string;
  advisorName?: string;
  status: "pending" | "draft" | "issued" | "revised";
  issuedDate?: string;
};

export type LegalNoticeSummary = {
  id: string;
  noticeNo: string;
  subject: string;
  partyRef: string;
  direction: "sent" | "received";
  status: "open" | "responded";
  createdAt: string;
};

// ── Admin / Platform types ────────────────────────────────────────────────────

export type UserSummary = {
  id: string;
  email: string;
  name?: string;
  roles: string[];
  mfaEnabled: boolean;
  lastLoginAt?: string;
  status: string;
  createdAt: string | null;
};

export type UserDetail = {
  id: string;
  email: string;
  name?: string;
  /** Employee code, when the directory carries one (identity-service users.emp_code). GAP-TENANT-ADMIN-USERS-DETAIL-04. */
  empCode?: string | null;
  roles: string[];
  mfaEnabled: boolean;
  lastLoginAt?: string;
  status: "active" | "inactive" | "suspended" | "pending_verification" | "locked" | "deactivated";
  /** Absent when identity-service does not return it (rendered as "—"). */
  createdAt?: string;
  sessions: Array<{
    id: string;
    ipAddress?: string;
    createdAt: string;
    lastActiveAt: string;
    status: string;
  }>;
};

export type RoleDetail = {
  id: string;
  name: string;
  description?: string;
  isSystemRole: boolean;
  permissions: Array<{
    module: string;
    action: string;
    resource?: string;
    allowed: boolean;
  }>;
  userCount: number;
  /** Absent when policy-service does not return it (rendered as "—"). */
  createdAt?: string;
};

export type SessionSummary = {
  id: string;
  userId: string;
  userEmail: string;
  userName?: string;
  ipAddress?: string;
  userAgent?: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  mfaVerified: boolean;
  status: "active" | "expired" | "revoked";
};

export type BreakglassSummary = {
  id: string;
  actor: string;
  actorEmail: string;
  reason: string;
  resourceAccessed?: string;
  startedAt: string;
  endedAt?: string;
  approvedBy?: string;
  status: "active" | "ended" | "auto_expired";
};

export type APIKeySummary = {
  id: string;
  keyName: string;
  keyPrefix: string;
  createdBy: string;
  createdAt: string;
  lastUsedAt?: string;
  expiresAt?: string;
  scopes: string[];
  status: "active" | "expired" | "revoked";
};

export type InstallStepSummary = {
  id: string;
  stepNo: number;
  title: string;
  description?: string;
  isRequired: boolean;
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped";
  completedAt?: string;
  errorMessage?: string;
};

export type NotificationPrefSummary = {
  id: string;
  eventType: string;
  module: string;
  label: string;
  emailEnabled: boolean;
  smsEnabled: boolean;
  inAppEnabled: boolean;
  webhookEnabled: boolean;
};

export type SubscriptionSummary = {
  id: string;
  plan: string;
  status: "active" | "past_due" | "cancelled" | "trial";
  currentPeriodStart: string;
  currentPeriodEnd: string;
  userLimit?: number;
  activeUsers: number;
  moduleAccess: string[];
  billingEmail?: string;
  amount?: number;
  currency: string;
};

export type TenantModule = {
  moduleKey: string;
  moduleName: string;
  enabled: boolean;
  enabledAt?: string;
};

export type TenantAuditEvent = {
  id: string;
  actor: string;
  action: string;
  resource?: string;
  outcome: string;
  timestamp: string;
  ipAddress?: string;
};

// ── Analytics / Reports types ─────────────────────────────────────────────────

export type ReportDashboardItem = {
  id: string;
  title: string;
  module: string;
  value?: number;
  unit?: string;
  changePct?: number;
  changeDirection?: "up" | "down" | "neutral";
};

export type ReportDashboard = {
  kpis: ReportDashboardItem[];
  summary?: string;
};

export type ReportJobSummary = {
  id: string;
  reportName: string;
  module: string;
  requestedBy: string;
  requestedAt: string;
  completedAt?: string;
  format: "pdf" | "xlsx" | "csv" | "html";
  status: "queued" | "running" | "completed" | "failed";
  downloadUrl?: string;
  rowCount?: number;
};

export type ReportJobDetail = ReportJobSummary & {
  parameters?: Record<string, string>;
  columns: string[];
  rows: Record<string, string>[];
  totalCount: number;
};

export type KPISummary = {
  id: string;
  kpiName: string;
  module: string;
  targetValue: number;
  currentValue: number;
  unit: string;
  achievementPct: number;
  period: string;
  trend: "up" | "down" | "stable";
  status: "on_track" | "at_risk" | "off_track";
};

export type MISSummary = {
  module: string;
  metrics: Array<{
    label: string;
    value: string;
    unit?: string;
    change?: string;
  }>;
};

export type KnowledgeDocSummary = {
  id: string;
  title: string;
  category: string;
  author?: string;
  createdAt: string;
  updatedAt?: string;
  tags: string[];
  status: "draft" | "under_review" | "approved" | "archived";
  accessLevel: "public" | "internal" | "restricted" | "confidential";
  fileType?: string;
  fileSize?: number;
  version: string;
};

export type KnowledgeRecord = {
  id: string;
  recordNo: string;
  title: string;
  type: "file" | "correspondence" | "register" | "other";
  department?: string;
  createdDate: string;
  retentionPeriod?: string;
  disposalDueDate?: string;
  status: "active" | "inactive" | "disposed" | "transferred";
};

// GAP2-KNOWLEDGE-DASHBOARD-CAP-01: repository-wide document aggregate.
export type KnowledgeDocsSummary = {
  total: number;
  byStatus: Record<string, number>;
  byCategory: Array<{ category: string; count: number }>;
  circulars: number;
  active: number;
  archived: number;
};

export type NotificationItem = {
  id: string;
  title: string;
  message: string;
  module: string;
  eventType: string;
  recipient: string;
  channel: "email" | "sms" | "in_app" | "webhook";
  status: "sent" | "pending" | "failed" | "read";
  createdAt: string;
  readAt?: string;
};

export type NotificationDelivery = {
  id: string;
  notificationId: string;
  notificationTitle: string;
  recipient: string;
  channel: "email" | "sms" | "in_app" | "webhook";
  attemptCount: number;
  deliveredAt?: string;
  failureReason?: string;
  status: "pending" | "delivered" | "failed" | "bounced";
};


// ── Payroll extended types ────────────────────────────────────────────────────

export type PayrollStructure = {
  id: string;
  name: string;
  description?: string;
  components: Array<{
    name: string;
    type: "earning" | "deduction";
    calculationMethod: "fixed" | "percentage" | "formula";
    amount?: number;
    percentage?: number;
    formula?: string;
  }>;
  isDefault: boolean;
  status: "active" | "inactive";
};

export type TaxDeclaration = {
  id: string;
  employeeId: string;
  employeeName: string;
  financialYear: string;
  regime: "old" | "new";
  totalDeclared: number;
  totalVerified: number;
  status: "draft" | "submitted" | "verified" | "locked";
  submittedAt?: string;
};

export type PensionerSummary = {
  id: string;
  /** Masked ("••••0123") -- the register never lists the full PPO number; the audited reveal endpoint serves it. */
  ppoNo: string;
  ppoNoMasked?: boolean;
  fullName: string;
  basicPensionMinor: number;
  /** payroll_pensioners_status_check (migration 0067). */
  status: "active" | "stopped" | "deceased";
  ddoCode: string;
  bankAccount?: string;
  retirementDate?: string;
};

// ── Finance types (extended — data-layer type-safety pass) ──────────────────
//
// The loaders below used to return `Record<string, unknown>`. These types are
// modeled on the actual finance-service backend (route handlers, Drizzle
// table definitions, or raw migration DDL — see per-type notes). Where a type
// is marked "no live GET route", the endpoint the frontend calls has no
// matching backend handler today (confirmed by reading every registered
// route in finance-service), so the loader currently always falls back to
// empty/error state; the shape is a best-effort prediction based on the
// underlying table and this codebase's consistent serialize() convention
// (camelCase, `*Minor` bigint columns emitted as strings), not a
// runtime-verified contract.

export type FinancePaymentDetail = {
  id: string;
  billId: string;
  amountMinor: string;
  /** Same reference the register shows; null/absent until an EFT reference is issued. */
  eftRef?: string | null;
  utr?: string | null;
  mode: "NEFT" | "RTGS" | "IMPS" | "DBT" | "PFMS" | "cheque";
  status: string;
  currency: string;
  createdBy: string;
  createdAt: string;
};

/** Cheque / DD payment instrument. Shared by the list and detail loaders — identical wire shape. */
export type FinanceInstrumentSummary = {
  id: string;
  instrumentType: string;
  instrumentNo: string;
  bankAccountId: string | null;
  bankName: string;
  /** Last four digits of the drawn-on account; never the full number. List route only. */
  accountNoLast4?: string | null;
  payee: string;
  amountMinor: string;
  currency: string;
  issueDate: string;
  status: "issued" | "presented" | "cleared" | "bounced" | "cancelled" | "stale";
  presentedAt: string | null;
  clearedAt: string | null;
  bouncedAt: string | null;
  cancelledAt: string | null;
  bounceReason: string | null;
  /** Per-transition actors (user ids; the web resolves names). Absent on payloads that predate them. */
  issuedBy?: string | null;
  presentedBy?: string | null;
  clearedBy?: string | null;
  bouncedBy?: string | null;
  cancelledBy?: string | null;
  cancelReason?: string | null;
  representCount?: number;
  lastRepresentedAt?: string | null;
  lastRepresentedBy?: string | null;
  representReason?: string | null;
  staledAt?: string | null;
  staledBy?: string | null;
  /** Last day the instrument is valid (detail route only); "Mark stale" is offered after it. */
  validUntil?: string | null;
};

export type BudgetOutcomeSummary = {
  id: string;
  headId: string;
  fy: string;
  allocationId: string | null;
  schemeId: string | null;
  outputDesc: string;
  outcomeDesc: string;
  indicator: string;
  unit: string;
  /** "higher_is_better" (default) or "lower_is_better" (e.g. days, cost): which direction scores as progress. */
  polarity?: string;
  baselineValue: string;
  targetValue: string;
  achievedValue: string;
  /** Achievement ratio in basis points (achievedValue / target-baseline range * 10000), not a 0-100 percent. */
  achievementBps: string;
  allocatedMinor: string;
  currency: string;
  status: string;
  evaluationRating: string | null;
  evaluationNote: string | null;
  evaluatedBy: string | null;
  evaluatedAt: string | null;
  effectiveFrom: string;
};

export type AllocationDistributionSummary = {
  id: string;
  allocationId: string;
  fy: string;
  headId: string;
  fromOfficeId: string;
  toOfficeId: string;
  amountMinor: string;
  currency: string;
  conditions: string | null;
  status: string;
  effectiveFrom: string;
  issuedBy: string | null;
  acknowledgedBy: string | null;
  acknowledgeNote: string | null;
  fromOfficeName?: string | null;
  toOfficeName?: string | null;
  version: number;
};

export type FinanceBudgetAllocationSummary = {
  id: string;
  headId: string;
  headCode?: string | null;
  headName?: string | null;
  fy: string;
  allocatedMinor: string;
  committedMinor: string;
  actualMinor: string;
  availableMinor: string;
};

export type BudgetMonitoringTotals = {
  count: number;
  allocatedMinor: string;
  committedMinor: string;
  actualMinor: string;
  availableMinor: string;
  forecastYearEndMinor: string;
  exceptions: Record<string, number>;
};

export type BudgetMonitoringSummary = {
  fy: string;
  fractionElapsedBps: string;
  totals: BudgetMonitoringTotals;
};

export type BudgetMonitoringLine = {
  id: string;
  headId: string;
  headCode?: string | null;
  headName?: string | null;
  fy: string;
  allocatedMinor: string;
  committedMinor: string;
  actualMinor: string;
  availableMinor: string;
  burnRateBps: string;
  utilisationBps: string;
  forecastYearEndMinor: string;
  exception: "on_track" | "over_committed" | "under_utilised" | "projected_overspend";
};

/** Full envelope from GET /v1/finance/budget-monitoring (distinct from the /summary variant, which omits asOf/lines). */
export type BudgetMonitoringLinesResponse = {
  fy: string;
  asOf: string;
  fractionElapsedBps: string;
  totals: BudgetMonitoringTotals;
  lines: BudgetMonitoringLine[];
};

/**
 * Raw row from gl.finance_vendor_tds (the "/v1/finance/vendor-tds" ledger).
 * No serialize() step on the backend (plain `tx.execute(sql...)`), so field
 * names are the raw snake_case SQL columns, not house-style camelCase.
 */
export type VendorTdsEntry = {
  id: string;
  vendor_id: string;
  vendor_name: string;
  pan: string | null;
  bill_id: string | null;
  payment_id: string | null;
  section: string;
  gross_amount_minor: string;
  tds_rate_pct: string;
  tds_amount_minor: string;
  surcharge_minor: string;
  cess_minor: string;
  net_payment_minor: string;
  deduction_date: string;
  deposit_date: string | null;
  challan_no: string | null;
  quarter: "Q1" | "Q2" | "Q3" | "Q4";
  fy: string;
  status: "deducted" | "deposited" | "filed";
  created_at: string;
};

export type PfmsBatchSummary = {
  id: string;
  pfmsId: string;
  type: string;
  amountMinor: string;
  agencyCode: string | null;
  schemeCode: string | null;
  ddoCode: string | null;
  submissionStatus: string;
  signedAt: string | null;
};

/**
 * Raw row from gl.finance_cash_book (the "/v1/finance/cash-book" day book).
 * No serialize() step on the backend, so field names are the raw snake_case
 * SQL columns, not house-style camelCase.
 */
export type CashBookEntry = {
  id: string;
  entry_date: string;
  voucher_type: string;
  voucher_no: string;
  particulars: string;
  receipt_minor: string;
  payment_minor: string;
  balance_minor: string;
  bank_or_cash: string;
  reference: string | null;
  created_at: string;
  /** GL journal (voucher) behind the entry, when one exists (GAP-FINANCE-TREASURY-CASH-BANK-05). */
  journal_id?: string | null;
};

/** Modeled on treasury.finance_challans DDL — no live GET route (see file header note). */
export type FinanceChallanSummary = {
  id: string;
  challanNo: string;
  receiptHeadId: string;
  /** LMMHA code / name of the receipt head; null when the head row cannot be resolved. */
  receiptHeadCode?: string | null;
  receiptHeadName?: string | null;
  depositor: string;
  amountMinor: string;
  currency: string;
  grnNo: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  version: number;
};

/** Modeled on treasury.finance_deposits DDL — no live GET route (see file header note). */
export type FinanceDepositSummary = {
  id: string;
  pdNo: string;
  type: string;
  administrator: string;
  balanceMinor: string;
  currency: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  version: number;
};

/** Modeled on treasury.finance_guarantees DDL — no live GET route (see file header note). */
export type FinanceGuaranteeSummary = {
  id: string;
  entity: string;
  type: string;
  amountMinor: string;
  currency: string;
  feePct: string;
  status: string;
  validUntil?: string | null;
  beneficiary?: string | null;
  linkedRef?: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

/** Modeled on treasury.finance_debt DDL — no live GET route (see file header note). */
export type FinanceDebtSummary = {
  id: string;
  instrument: string;
  source: string;
  amountMinor: string;
  currency: string;
  maturity: string | null;
  status: string;
  lender?: string | null;
  interestRateBps?: number | null;
  tenureMonths?: number | null;
  outstandingMinor?: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

export type FinanceDebtEmi = {
  installmentNo: number;
  dueDate: string;
  principalMinor: string;
  interestMinor: string;
  totalMinor: string;
  status: "due" | "paid";
  paidOn: string | null;
  paymentRef: string | null;
  glStatus?: "posted" | "pending" | null;
};

export type FinanceDebtDetail = {
  id: string;
  instrument: string;
  source: string;
  lender: string | null;
  principalMinor: string;
  currency: string;
  interestRateBps: number | null;
  tenureMonths: number | null;
  firstEmiDate: string | null;
  maturity: string | null;
  status: string;
  outstandingMinor: string | null;
  receiptGlStatus?: "posted" | "pending" | null;
  schedule: FinanceDebtEmi[];
};

/** A maker-checker change request (fiscal-year activation, opening balances, HoA change). */
export type FinanceChangeRequest = {
  id: string;
  kind: "fiscal_year_activate" | "opening_balances_enter" | "hoa_change" | "settings_relax" | "period_reopen" | "ar_opening_balance";
  subjectKey: string;
  payload: Record<string, unknown>;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  requestedBy: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  version: number;
};

export type FinanceSettings = {
  makerCheckerEnabled: boolean;
  blockFyActivationOpenPeriods: boolean;
  requireOpeningBalancesForActivation: boolean;
  fyCreateAsDraft: boolean;
  debtLoanLiabilityHeadId: string | null;
  debtInterestExpenseHeadId: string | null;
  debtBankHeadId: string | null;
  updatedAt: string | null;
};

/** Modeled on budget.finance_schemes DDL — no live GET route (see file header note). */
export type FinanceSchemeSummary = {
  id: string;
  code: string;
  name: string;
  outlayMinor: string;
  utilisedMinor: string;
  currency: string;
  funding: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  version: number;
};

/** Modeled on budget.finance_demands DDL — no live GET route (see file header note). */
export type FinanceDemandSummary = {
  id: string;
  demandNo: string;
  service: string;
  amountMinor: string;
  currency: string;
  class: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  version: number;
};

/**
 * Modeled on the audit module's Drizzle table (finance-service
 * modules/audit/schema.ts). That module has no routes.ts, so no live GET
 * route serves this yet — field names match the Drizzle column definitions
 * exactly and are independently corroborated by the [id] detail page, which
 * already reads paraNo/dept/source/moneyValueMinor/status.
 */
export type FinanceAuditParaSummary = {
  id: string;
  paraNo: string;
  source: string;
  dept: string;
  departmentId: string | null;
  moneyValueMinor: string;
  currency: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  version: number;
};

/**
 * Backed by GET /v1/hrms/disciplinary-cases/:caseId
 * (services/hrms-service/src/modules/disciplinary/routes.ts), which returns
 * the Drizzle row (hrmsDisciplinaryCases.$inferSelect) directly with no
 * serialize step — field names below are the exact schema property names,
 * a runtime-verified contract, not a prediction. date/timestamp columns
 * come back as ISO strings, matching this codebase's convention elsewhere.
 */
export type DisciplinaryCaseDetail = {
  id: string;
  tenantId: string;
  employeeId: string;
  caseNo: string;
  proceedingType: string;
  status: string;
  allegation: string;
  chargeMemoRef: string | null;
  chargeMemoDate: string | null;
  inquiryOfficerId: string | null;
  inquiryOfficerName: string | null;
  inquiryAppointedDate: string | null;
  finding: string | null;
  findingNotes: string | null;
  findingDate: string | null;
  penaltyClass: string | null;
  penaltyType: string | null;
  penaltyDetail: string | null;
  penaltyDate: string | null;
  appealFiledDate: string | null;
  appealAuthority: string | null;
  appealOutcome: string | null;
  appealDecidedDate: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
  version: number;
};

// GAP-HR-DISCIPLINARY-DETAIL-03
export type DisciplinaryCaseEvent = {
  id: string;
  tenantId: string;
  caseId: string;
  fromStatus: string | null;
  toStatus: string;
  action: string;
  notes: string | null;
  occurredAt: string;
  actorId: string;
};

/**
 * Backed by GET /v1/finance/vendors/:id (services/finance-service/src/modules/masters/routes.ts),
 * added alongside the payments.finance_vendors table (services/finance-service/migrations/
 * 0065_vendor_master.sql). Field names match the route's response mapping exactly — this is a
 * runtime-verified contract, not a prediction.
 */
export type FinanceVendorBillHistoryEntry = {
  id: string;
  billNo: string;
  date: string;
  amount: string;
  tds: string;
  status: string;
};

export type FinanceVendorDetail = {
  id: string;
  name: string;
  category: string;
  status: string;
  pan: string;
  gstin: string | null;
  address: string;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  bankName: string;
  ifsc: string;
  bankAccount: string;
  isActive: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  createdBy?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  decisionReason?: string | null;
  /** The open bank-detail change request awaiting a different user's decision; never carries the clear account number. */
  pendingBankChange?: {
    id: string;
    proposedBy: string;
    proposedAt: string;
    bankName: string;
    ifsc: string;
    accountMasked: string;
    reason: string;
  } | null;
  bills?: FinanceVendorBillHistoryEntry[];
};

/**
 * Backed by GET /v1/finance/vendors (toVendorSummary() in masters/routes.ts).
 * Named distinctly from the pre-existing `VendorSummary` interface — that one
 * belongs to an unrelated (CRM) vendor concept and only has
 * {name, category, ratingDisplay}, missing id/pan/gstin/status entirely; it
 * was a namespace collision, not the real finance contract.
 */
export type FinanceVendorSummary = {
  id: string;
  name: string;
  category: string;
  pan: string;
  gstin: string | null;
  status: string;
  ratingDisplay: string;
};


/**
 * GAP-PAYROLL-REIMBURSEMENTS-03: reimbursement categories whose claims need at
 * least one receipt (medical bills, LTA / travel tickets). ONE list shared by
 * the web form and payroll-service (route + consumer) so they cannot drift.
 */
export const REIMBURSEMENT_RECEIPT_REQUIRED_CATEGORIES: readonly string[] = ["medical", "lta", "travel"];

export * from "./gatewayPublic.js";
export * from "./reimbursementReceiptPolicy.js";
