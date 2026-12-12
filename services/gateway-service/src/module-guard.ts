/**
 * Module guard middleware for the gateway (FF-03, ST-M01-02).
 *
 * SINGLE SOURCE OF TRUTH: module enablement comes from the admin-service
 * composition projection (GET /v1/admin/composition/internal/:tenantId/modules),
 * the same projection the web ModuleGate/nav reads (apps/web .../moduleVisibility.ts
 * → /v1/admin/composition/my-modules). The projection also carries the tenant's
 * EFFECTIVE enforcement `mode`.
 *
 * PER-TENANT ENFORCEMENT MODE (D-ST-24):
 *   • off     — the pre-FF-03 behaviour, fail OPEN on every ambiguous signal
 *               (unmapped route, missing tenant, admin outage / open breaker,
 *               configured:false). This is the default and preserves the
 *               gateway-service #986 legacy-tenant safeguard verbatim.
 *   • shadow  — compute the enforce-mode decision; if it WOULD deny, emit a
 *               would-deny log + metric, then ALLOW anyway (soak before flip).
 *   • enforce — fail CLOSED: a disabled module, an unmapped route, a missing
 *               tenant, an admin outage / open breaker, or configured:false all
 *               return 403. Public/health/auth + platform routes always pass.
 *
 * Legacy mode (COMPOSITION_ENFORCEMENT!="on") has no mode source, so the mode is
 * always `off`; behaviour there is byte-for-byte the pre-existing fail-open.
 *
 * PER-TENANT MODULE MODE (module-sale gap M3, opt-in, default OFF):
 *   Two module "modes" exist in this file. LEGACY reads the coarse allow-list
 *   (admin GET /v1/admin/tenants/:id/modules-list): the coarse `hrms` key covers HR,
 *   Payroll-facing and Recruitment routes together, so they can only be switched on or
 *   off as a block. COMPOSITION reads the per-module projection (split `hrms-*`
 *   keys) and has per-tenant off/shadow/enforce. Until now the choice between them was
 *   ONE process-wide env switch (COMPOSITION_ENFORCEMENT), so a tenant could not be
 *   trialled on the per-module mode on its own.
 *
 *   GATEWAY_TENANT_MODULE_MODE=on (with COMPOSITION_ENFORCEMENT NOT "on") makes the
 *   choice per tenant, driven by the tenant's composition enforcement mode (the same
 *   per-tenant value admin-service already stores; default `off`):
 *     • off     — the LEGACY decision, exactly as today.
 *     • shadow  — ("watch-only") the LEGACY decision is what is enforced; the
 *                 per-module (composition, enforce) decision is also computed and, if it
 *                 would refuse, logged + counted (module_guard_would_deny_total) but the
 *                 request is ALLOWED. It never blocks anything the legacy mode allows.
 *     • enforce — the per-module composition decision, fail CLOSED.
 *   With the env unset (the default) none of this runs: behaviour and admin fetches are
 *   unchanged. COMPOSITION_ENFORCEMENT=on keeps its process-wide meaning and wins.
 */
import type { FastifyRequest, FastifyReply } from "fastify";
import { CircuitBreaker, CircuitBreakerOpenError } from "@civitasone/circuit-breaker";
import { pino } from "pino";
import { HRMS_ROUTE_NAMES, resolveHrmsModuleKey } from "./hrms-subroute-map.js";
import { moduleGuardWouldDenyTotal } from "./response-metrics.js";

const log = pino({ name: "gateway-module-guard" });

const moduleGuardBreaker = new CircuitBreaker({
  name: "module-guard-admin",
  failureThreshold: 3,
  recoveryMs: 10_000,
});

/** Map route name to module key for enforcement */
const ROUTE_TO_MODULE: Record<string, string> = {
  finance: "finance",
  // GAP-MODULEGATE-PARITY: revenue-service (/api/v1/revenue) is the Revenue &
  // Receipts surface of the finance backbone. MODULE_CATALOGUE revenue.gatewayKeys
  // = ["finance"] (revenue hardDeps finance), so it is entitled through the finance
  // key. Gate it so a direct API call is subscription-enforced, matching the web
  // ModuleGate moduleKey="revenue" (resolved to finance via MODULE_ALIASES). Was
  // unmapped => fail-open: any authenticated tenant could call it.
  revenue: "finance",
  procurement: "procurement",
  hrms: "hrms",
  hr: "hrms",
  // DEF-37: `careers` proxies to hrms-service (registry.ts) and is in HRMS_ROUTE_NAMES. In composition source it
  // resolves path-aware to `hrms-recruitment`; the legacy source has only the coarse `hrms` key, exactly like `hr`.
  careers: "hrms",
  payroll: "payroll",
  project: "projects",
  projects: "projects",
  // GAP-MODULEGATE-PARITY: works-service (/api/v1/works) is Works & Contracts
  // Execution. MODULE_CATALOGUE works.gatewayKeys = ["projects"], so gate it on the
  // projects key (web ModuleGate moduleKey="works" resolves to projects via
  // MODULE_ALIASES). Was unmapped => fail-open.
  works: "projects",
  asset: "assets",
  assets: "assets",
  stock: "stock",
  grant: "grants",
  "grant-alias": "grants",
  citizen: "citizen",
  legal: "legal",
  crm: "crm",
  helpdesk: "helpdesk",
  telephony: "telephony",
  knowledge: "knowledge",
  documents: "documents",
  eoffice: "documents",
  workflow: "workflow",
  analytics: "analytics",
  ml: "analytics",
  meeting: "meeting",
  // DEF-37: plural alias of `meeting` (registry.ts proxies /api/v1/meetings to the same meeting-service);
  // catalogue module `meeting` projects gatewayKeys ["meeting"].
  meetings: "meeting",
  court: "court",
  courts: "court",
  visitor: "visitor",
  inspection: "inspection",
  billing: "billing",
  inventory: "inventory",
  reports: "reports",
  estab: "establishment",
  establishment: "establishment",
  contract: "contracts",
  // UAT FQ9 #6: served by legal-service (contract-document intelligence); gated by the legal module.
  "contract-documents": "legal",
  // Municipal Sec5 (17 services) - route name matches gateway registry.ts
  // "name" field exactly for each; module key mirrors that 1:1.
  shop: "shop",
  trade: "trade",
  building: "building",
  fire: "fire",
  advertisement: "advertisement",
  vendor: "vendor",
  roadcut: "roadcut",
  event: "event",
  refund: "refund",
  sewerage: "sewerage",
  swm: "swm",
  drainage: "drainage",
  parks: "parks",
  animal: "animal",
  crematorium: "crematorium",
  parking: "parking",
  market: "market",
  // SmartTransfer OS (ST-M01-12): gateway registry entry; module key
  // `smarttransfer`. Additive — no existing mapping or fail-open/closed
  // semantic is changed (those are BLOCKED on the owner, ST-M01-02). The
  // smarttransfer-service additionally re-checks entitlement in-process and
  // fails CLOSED (shared/entitlement.ts).
  smarttransfer: "smarttransfer",
  // GAP-FIELD-HOME-04 / owner decision #36 (2026-10-26): /api/v1/field is
  // entitlement-gated at the edge; a tenant whose allow-list omits field is
  // denied (fail CLOSED), matching the web ModuleGate moduleKey="field".
  field: "field",
};

// Platform routes — always available, NEVER module-gated, in EVERY mode
// (including enforce). These are the platform layer every tenant gets per the
// standalone SKU (SMARTTRANSFER-MASTER-SPEC-v3 §1: identity, tenant, gateway,
// admin, audit, notification, workflow, DOCUMENT, queue, policy) plus the
// edge-level auth/health/config/location surfaces. This is the "composition
// projection fix" of ST-M01-02: documents / eoffice (the eOffice document
// backend) and notification must stay reachable for a composed / standalone
// tenant and were previously module-gated via ROUTE_TO_MODULE, so they would
// have 403'd a standalone tenant whose projection does not include a
// `documents` route-key. Treating them as platform routes guarantees reach in
// every mode.
//
// D-101 note: this is not a security guard baseline/allow-list that suppresses
// a finding; it is the platform-service surface defined by spec §1. The entry
// is tracked by this ST-M01-02 change (decision D-ST-24, owner dbn1972,
// 2026-10-10) and the master spec §1 platform list; no expiry — it is the
// permanent definition of the always-on platform layer.
const PLATFORM_ROUTES = new Set([
  "identity", "policy", "policy-v1", "audit-events", "audit",
  "notification", "notification-v1", "admin", "admin-users", "install", "plugin",
  // UAT F61: notification-service template approval / locales tree (registry.ts). Same platform
  // service as "notification" / "notification-v1", so the same never-gated treatment.
  "notification-templates",
  // UAT B9-gw: notification-service segments (/api/v1/segments, registry.ts; the web campaign
  // composer). Same platform service as the other notification prefixes, so never gated either.
  "notification-segments",
  "theme", "tenant", "tenant-singular", "sync", "devices", "queue", "locations",
  // UAT F30: the rest of tenant-service's surface (registry.ts). Same platform service as
  // "tenant" / "tenant-singular" above, so the same never-gated treatment.
  "tenant-plans", "tenant-subscriptions", "tenant-quotas", "tenant-settings", "tenant-org",
  "tenant-code-lists", "tenant-positions", "tenant-data-governance", "tenant-consent",
  // Platform document/eOffice backend (spec §1 — "document" is platform).
  "documents", "eoffice",
  // DEF-37: registry routes with NO sellable catalogue module (docs/product/ENTITLEMENT-MODULE-CATALOGUE.md), so
  // there is no entitlement key a tenant could hold: under `enforce` they 403'd every tenant and were unlicensable.
  //   identity-v1, admin-operators  platform aliases served by identity-service (same service as `identity` /
  //                                 `admin-users`, both already platform routes);
  //   metadata                      the config/metadata engine = catalogue module `config` (isCore, gatewayKeys: []);
  //   cdp, journeys, loyalty, recommendations, ai, catalogue
  //                                 customer-engagement / AI / product-catalogue services with no catalogue module.
  //                                 Declared platform here pending the owner decision "catalogue the CX services or
  //                                 declare them platform" (engagement-platform FRS); the services keep their own
  //                                 role checks. If the owner chooses to sell them, add a MODULE_CATALOGUE entry and
  //                                 move the route to ROUTE_TO_MODULE.
  "identity-v1", "admin-operators", "metadata",
  "cdp", "journeys", "loyalty", "recommendations", "ai", "catalogue",
  // Platform location sub-routes that share the location upstream with "locations".
  "geofences", "jurisdictions", "hierarchy", "pincodes",
]);

type EnforcementMode = "off" | "shadow" | "enforce";

/** Which admin projection an allow-list comes from: the coarse legacy list or the per-module composition projection. */
type ModuleSource = "legacy" | "composition";

/** The source the process-wide env switch selects (what every tenant uses unless the per-tenant mode is on). */
function defaultSource(): ModuleSource {
  return process.env.COMPOSITION_ENFORCEMENT === "on" ? "composition" : "legacy";
}

/**
 * Cache key for a (tenant, source). The default source keeps the bare tenant id (so the existing single-source
 * behaviour and its tests are untouched); only the per-tenant mode's SECOND source uses a prefixed key. Tenant ids
 * never contain ":" (canonical UUIDs only reach the loader), so keys cannot collide across tenants.
 */
function ck(tenantId: string, source: ModuleSource): string {
  return source === defaultSource() ? tenantId : `${source}:${tenantId}`;
}

// In-memory module cache (TTL: 60s) per tenant — now also carries the tenant's
// effective enforcement mode so the decision and the mode come from one fetch.
// `outage` is true when the allow-list is unknown because admin-service could not
// be reached (vs. a reachable admin reporting configured:false).
type CacheEntry = {
  modules: Set<string> | null;
  mode: EnforcementMode;
  configured: boolean;
  expires: number;
  outage?: boolean;
  stale?: boolean;
  /** Outage only: the allow-list last fetched successfully (≤ STALE_IF_ERROR_MS old). Deny-only input. */
  lastKnownModules?: Set<string>;
};
const moduleCache = new Map<string, CacheEntry>();
// This cache is per gateway HTTP app process and is NOT invalidated by the
// queue-driven gateway worker (a separate process). A module toggle, composition
// change or enforcement-mode flip therefore takes effect on a gateway instance
// within CACHE_TTL_MS (60s) at most - that TTL is the documented staleness bound.
const CACHE_TTL_MS = 60_000;

// Last-known enforcement mode per tenant, retained BEYOND the module cache TTL.
// This is what lets an admin-service outage still fail CLOSED for a tenant we
// have ever seen as `enforce`: the module allow-list is unknown during an
// outage, but the tenant's INTENT (enforce) is sticky, so we must not silently
// fall back to fail-open for it. Cleared only by invalidateModuleCache (reached
// via POST /internal/module-cache/invalidate); otherwise it is overwritten by
// the next successful fetch (so never staler than CACHE_TTL_MS while admin is
// up). Bounded by the tenant count (one small string per tenant); fail-closed
// safety outweighs the memory.
const lastKnownMode = new Map<string, EnforcementMode>();

// UAT FQ9 (module-guard fail-open, SECURITY): last-known allow-list per tenant, kept for a short
// stale-if-error window past the cache TTL. Before this, an admin-service outage (or an admin-service
// that 401s the guard) made the allow-list `null` for EVERY tenant on the next cache miss, and in
// mode `off` that null fails OPEN — so a module the guard had just seen as NOT licensed for a tenant
// became reachable for as long as admin-service stayed unreachable. With this, an outage within the
// window still DENIES a module the last successful fetch omitted (off: 403, shadow: would-deny). It is
// deny-only: it never allows anything the existing outage handling would refuse (enforce stays 503).
// Past the window, or for a tenant never fetched, the pre-existing per-mode behaviour (D-ST-24) applies
// unchanged — off-mode cold-start fail-open on an outage is an owner decision and is reported, not changed.
const STALE_IF_ERROR_MS = 5 * 60_000;
type LastKnownAllowList = { modules: Set<string> | null; configured: boolean; mode: EnforcementMode; at: number };
const lastKnownAllowList = new Map<string, LastKnownAllowList>();

// would-deny counter for shadow mode (ops visibility; a Prometheus counter is
// scraped from /metrics by response-metrics.ts in a follow-up — here we keep a
// process-local tally and a structured log line so the soak is observable now).
let shadowWouldDenyCount = 0;

function extractTenantId(req: FastifyRequest): string | null {
  // Tenant ID comes from the JWT decoded by auth middleware (x-tenant-id header forwarded)
  return (req.headers["x-tenant-id"] as string) ?? null;
}

/**
 * enforce + admin-service unreachable: the guard cannot decide, so it fails
 * CLOSED — but as a distinct, retryable 503, not a "module disabled" 403. A
 * client/operator must be able to tell an admin outage from a licensing denial.
 */
function sendGuardUnavailable(req: FastifyRequest, reply: FastifyReply): false {
  reply.header("retry-after", "5").code(503).send({
    code: "MODULE_GUARD_UNAVAILABLE",
    message: "Module entitlement could not be verified right now. Please retry shortly.",
    correlationId: req.id,
    retryable: true,
  });
  return false;
}

function sendModuleDisabled(req: FastifyRequest, reply: FastifyReply, moduleKey: string): false {
  reply.code(403).send({
    code: "MODULE_DISABLED",
    message: `Module '${moduleKey}' is not enabled for this tenant. Contact your administrator.`,
    correlationId: req.id,
    retryable: false,
  });
  return false;
}

/**
 * Decide whether a request may proceed, honouring the tenant's enforcement mode.
 *
 * Returns true to allow (reply untouched); false after sending a 403 to deny.
 */
export async function checkModuleEnabled(
  req: FastifyRequest,
  reply: FastifyReply,
  routeName: string,
  pathname?: string,
): Promise<boolean> {
  // Platform routes bypass the module check in EVERY mode.
  if (PLATFORM_ROUTES.has(routeName)) return true;

  // M3: per-tenant module mode. Opt-in; with the env unset (default) or the process-wide composition switch on,
  // this is the single-source path below, unchanged.
  if (process.env.GATEWAY_TENANT_MODULE_MODE === "on" && process.env.COMPOSITION_ENFORCEMENT !== "on") {
    return checkModuleEnabledPerTenant(req, reply, routeName, pathname);
  }
  return decide(req, reply, routeName, pathname, defaultSource());
}

/**
 * M3: pick the module mode PER TENANT from the tenant's composition enforcement mode (off | shadow | enforce).
 * Never relaxes the legacy decision: a request legacy refuses is refused in off AND shadow.
 */
async function checkModuleEnabledPerTenant(
  req: FastifyRequest,
  reply: FastifyReply,
  routeName: string,
  pathname?: string,
): Promise<boolean> {
  const tenantId = extractTenantId(req);
  // No tenant context: the tenant's mode cannot be known, so it is `off` by definition (legacy decision, as today).
  if (!tenantId) return decide(req, reply, routeName, pathname, "legacy");

  const projection = await getEnabled(tenantId, "composition");
  const tenantMode: EnforcementMode = projection.mode;

  if (tenantMode === "enforce") return decide(req, reply, routeName, pathname, "composition");

  // off and shadow: the legacy decision is authoritative.
  const legacyAllowed = await decide(req, reply, routeName, pathname, "legacy");
  if (!legacyAllowed) return false; // legacy already replied
  if (tenantMode === "shadow") {
    // Dry-run the per-module enforce decision against a throwaway reply; record what it would have refused.
    const probe = new ProbeReply();
    const wouldAllow = await decide(req, probe as unknown as FastifyReply, routeName, pathname, "composition", "enforce");
    if (!wouldAllow) recordWouldDeny(req, routeName, `tenant_mode_watch_only:${probe.body?.code ?? "denied"}`);
  }
  return true;
}

/** Minimal reply that records the would-be response instead of sending it (watch-only dry run). */
class ProbeReply {
  statusCode = 200;
  body: { code?: string } | null = null;
  code(n: number): this { this.statusCode = n; return this; }
  header(): this { return this; }
  send(b: { code?: string }): this { this.body = b; return this; }
}

async function decide(
  req: FastifyRequest,
  reply: FastifyReply,
  routeName: string,
  pathname: string | undefined,
  source: ModuleSource,
  modeOverride?: EnforcementMode,
): Promise<boolean> {
  // ST-M01-04b: the HRMS surface (`hrms` / `hr` / `careers` registry routes) is
  // proxied under ONE gateway route but served by a service with a core
  // (Workforce Core) surface and many non-core modules. Split the single `hrms`
  // key into a path-aware per-prefix key so a standalone tenant entitled to
  // `workforce_core` can reach the core surface but is BLOCKED from leave /
  // attendance / recruitment / payroll-facing and the other non-core surfaces
  // (M01 exit criterion 3; D-ST-23/24). When no pathname is available (a direct
  // caller that passes only the route name) we keep the legacy `hrms` key so
  // behaviour is unchanged for callers that have not opted in.
  //
  // The split keys exist ONLY in the composition projection. Legacy mode
  // (COMPOSITION_ENFORCEMENT!="on") allow-lists carry the single coarse `hrms`
  // key, so resolving a split key there would 403 every HRMS request; legacy mode
  // therefore always uses the coarse ROUTE_TO_MODULE key.
  const tenantId = extractTenantId(req);
  const useComposition = source === "composition";
  const moduleKey =
    useComposition && HRMS_ROUTE_NAMES.has(routeName) && pathname !== undefined
      ? resolveHrmsModuleKey(pathname)
      : ROUTE_TO_MODULE[routeName];

  // Legacy (non-composition) deployments have NO enforcement-mode source, so
  // the effective mode is always `off`. In that case an unmapped route or a
  // missing tenant short-circuits to ALLOW WITHOUT contacting admin-service —
  // byte-for-byte the pre-FF-03 behaviour (no fetch for these bypass paths).
  // Only composition mode consults the projection for these ambiguous cases,
  // because only there can a tenant be `enforce`.
  if (!useComposition) {
    if (!moduleKey) return true; // unknown route → allow (conservative), no fetch
    if (!tenantId) return true; // no tenant context → allow (auth will catch), no fetch
  }

  // Resolve the tenant's effective mode + allow-list. With no tenant we cannot
  // look one up; the mode is therefore `off` by definition (allows below).
  const resolved = tenantId ? await getEnabled(tenantId, source) : null;
  const mode: EnforcementMode = modeOverride ?? resolved?.mode ?? "off";

  // ── unmapped route ───────────────────────────────────────────────────────
  if (!moduleKey) {
    // off/shadow: allow (shadow records the would-deny). enforce: fail closed.
    if (mode === "enforce") return sendModuleDisabled(req, reply, routeName);
    if (mode === "shadow") recordWouldDeny(req, routeName, "unmapped_route");
    return true;
  }

  // ── missing tenant context ─────────────────────────────────────────────────
  if (!tenantId) {
    // Composition mode (the only mode with an enforcement source): a gated route
    // with NO tenant context cannot be attributed to a tenant, so we cannot rule
    // out that it belongs to an `enforce` tenant. Fail CLOSED (D-ST-24). Every
    // authenticated request carries a tenant, so this only ever stops a request
    // whose tenant claim was lost or never set. Legacy mode (handled above, no
    // enforcement source) keeps the pre-FF-03 allow.
    return sendModuleDisabled(req, reply, moduleKey);
  }

  const configured = resolved?.configured ?? false;
  const enabledModules = resolved?.modules ?? null;

  // ── admin outage / open breaker (modules === null with configured false and
  //    no cached decision) OR configured:false (un-onboarded tenant) ──────────
  if (enabledModules === null) {
    // In off/shadow we fail OPEN exactly as before (shadow logs the would-deny).
    // In enforce we fail CLOSED: an un-onboarded tenant or an admin outage must
    // not silently grant access. The grandfather backfill (migration 0050) is
    // what makes this safe — a pre-existing tenant that reaches enforce has its
    // entitlements materialised, so `configured` is true and this branch is not
    // hit for it.
    if (mode === "enforce") {
      return resolved?.outage ? sendGuardUnavailable(req, reply) : sendModuleDisabled(req, reply, moduleKey);
    }
    // UAT FQ9 (SECURITY): an outage must not turn a KNOWN-disabled module into an allowed one.
    // If the allow-list fetched moments ago omits this module, keep denying it (off) / counting it
    // (shadow), exactly as the normal path below would with that allow-list.
    if (resolved?.outage && resolved.lastKnownModules && !resolved.lastKnownModules.has(moduleKey)) {
      if (mode === "shadow") {
        recordWouldDeny(req, routeName, "module_disabled_last_known");
        return true;
      }
      return sendModuleDisabled(req, reply, moduleKey);
    }
    if (mode === "shadow") {
      recordWouldDeny(req, routeName, resolved?.outage ? "admin_outage" : "unconfigured_tenant");
    }
    return true;
  }

  // ── normal path: decided by the allow-list ──────────────────────────────────
  if (enabledModules.has(moduleKey)) return true;

  // Module is DISABLED for this tenant and the allow-list is KNOWN (admin
  // reachable, tenant configured). This is NOT one of the ambiguous fail-open
  // signals — a configured tenant with a resolved allow-list that omits the
  // module has genuinely not licensed it. The pre-FF-03 guard already 403'd
  // this case in every mode, so off and enforce both fail closed here; only
  // shadow (an explicit soak mode) logs the would-deny and allows. This is the
  // ONE place off and enforce agree — the mode only changes the AMBIGUOUS cases
  // above (unmapped route / missing tenant / outage / configured:false).
  if (mode === "shadow") {
    recordWouldDeny(req, routeName, "module_disabled");
    return true;
  }
  return sendModuleDisabled(req, reply, moduleKey);
}

function recordWouldDeny(req: FastifyRequest, routeName: string, reason: string): void {
  shadowWouldDenyCount += 1;
  moduleGuardWouldDenyTotal.inc({ route: routeName, reason: reason.split(":")[0] ?? reason });
  // Structured log line so the shadow soak is observable before the metric is
  // wired into /metrics. No PII — route name + reason + correlation id only.
  req.log?.warn?.(
    { event: "module_guard_would_deny", route: routeName, reason, correlationId: req.id },
    "module-guard shadow: request would be denied under enforce",
  );
}

/**
 * Fetch the tenant's effective allow-list + enforcement mode. Returns:
 *   { modules, mode, configured } on success;
 *   { modules: null, mode, configured:false } on admin outage / open breaker
 *     (modules unknown — the caller fails open in off/shadow, closed in enforce);
 *   { modules: null, mode, configured:false } for an un-onboarded tenant
 *     (configured:false) — same shape, distinguished by `configured`.
 */
async function getEnabled(tenantId: string, source: ModuleSource = defaultSource()): Promise<CacheEntry> {
  const cached = moduleCache.get(ck(tenantId, source));
  if (cached && cached.expires > Date.now()) return cached;

  // CLOS3-S5-10: single-flight per (tenant, invalidation generation). Concurrent callers
  // at expiry share ONE admin-service call, and a load that started before
  // invalidateModuleCache() can never re-populate the cache afterwards (its generation
  // is stale). A request that raced an invalidation retries once against the new
  // generation so it does not act on the pre-change allow-list.
  let entry: CacheEntry = await loadSingleFlight(tenantId, source);
  if (entry.stale) entry = await loadSingleFlight(tenantId, source);
  return entry;
}

/** Per-tenant invalidation generation; bumped by invalidateModuleCache(). */
const moduleGen = new Map<string, number>();
const inflight = new Map<string, Promise<CacheEntry>>();

function loadSingleFlight(tenantId: string, source: ModuleSource): Promise<CacheEntry> {
  const gen = moduleGen.get(tenantId) ?? 0;
  const key = `${ck(tenantId, source)}:${gen}`;
  const existing = inflight.get(key);
  if (existing) return existing;
  const p = loadEntry(tenantId, gen, source).finally(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  });
  inflight.set(key, p);
  return p;
}

const TENANT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadEntry(tenantId: string, gen: number, source: ModuleSource): Promise<CacheEntry> {
  const k = ck(tenantId, source);
  const current = (): boolean => (moduleGen.get(tenantId) ?? 0) === gen;
  try {
    // The tenant id is interpolated into the admin-service URL path: only a canonical UUID may reach it, so a
    // crafted x-tenant-id cannot steer the request to another admin-service route (CodeQL js/request-forgery).
    if (!TENANT_UUID_RE.test(tenantId)) throw new Error("invalid tenant id");
    const adminUrl = process.env.GATEWAY_ADMIN_URL ?? "http://127.0.0.1:3022";
    const useComposition = source === "composition";
    const url = useComposition
      ? `${adminUrl}/v1/admin/composition/internal/${encodeURIComponent(tenantId)}/modules`
      : `${adminUrl}/v1/admin/tenants/${encodeURIComponent(tenantId)}/modules-list`;
    const secret = process.env.INTERNAL_SERVICE_SECRET ?? "";
    // Service-to-service contract: x-internal:1 + secret. The composition
    // endpoint sits behind admin's global auth hook (x-service-secret +
    // x-tenant-id); the legacy modules-list route uses x-internal-secret, and
    // (defense-in-depth, gateway-service#986 follow-up) also requires the
    // explicit x-internal:"1" flag.
    const headers: Record<string, string> = useComposition
      ? { "x-internal": "1", "x-tenant-id": tenantId, "x-service-secret": secret, "x-internal-caller": "gateway-module-guard" }
      : { "x-internal": "1", "x-internal-secret": secret, "x-internal-caller": "gateway-module-guard" };

    const body = await moduleGuardBreaker.call(async () => {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(2000) });
      if (!res.ok) throw new Error(`admin-service ${res.status}`);
      return (await res.json()) as {
        configured?: boolean;
        mode?: EnforcementMode;
        data: Array<{ name: string }>;
      };
    });

    const mode: EnforcementMode =
      body.mode === "off" || body.mode === "shadow" || body.mode === "enforce" ? body.mode : "off";
    if (current()) lastKnownMode.set(k, mode);

    // Composition mode: a tenant that never onboarded is `configured:false`.
    // modules stay null (unknown) so off/shadow fail open and enforce fails
    // closed; the `mode` is still cached so enforce is honoured for it.
    if (useComposition && body.configured === false) {
      const entry: CacheEntry = { modules: null, mode, configured: false, expires: Date.now() + CACHE_TTL_MS };
      if (!current()) return { ...entry, stale: true };
      moduleCache.set(k, entry);
      lastKnownAllowList.set(k, { modules: null, configured: false, mode, at: Date.now() });
      return entry;
    }

    const modules = new Set<string>(body.data.map((m) => m.name));
    const entry: CacheEntry = { modules, mode, configured: true, expires: Date.now() + CACHE_TTL_MS };
    if (!current()) return { ...entry, stale: true };
    moduleCache.set(k, entry);
    lastKnownAllowList.set(k, { modules, configured: true, mode, at: Date.now() });
    return entry;
  } catch (err) {
    // Admin outage (including CircuitBreakerOpenError): the module allow-list is
    // unknown. We do NOT cache the failure (so recovery is picked up on the next
    // request). The tenant's INTENT is sticky via lastKnownMode: if we have ever
    // seen this tenant as `enforce`, we fail CLOSED on the outage (modules:null
    // + mode:enforce ⇒ the caller 403s); otherwise we return `off` and off/shadow
    // fail open exactly as before. A tenant never seen before an outage (no
    // lastKnownMode entry) resolves to off — the acceptable availability/safety
    // trade for a genuine cold start, which the grandfather backfill + an
    // explicit mode set are expected to precede in production.
    const mode = lastKnownMode.get(k) ?? "off";
    const known = lastKnownAllowList.get(k);
    if (known?.modules && Date.now() - known.at <= STALE_IF_ERROR_MS) {
      // The allow-list itself stays `null` (unknown NOW), so every existing outage contract holds
      // (enforce → 503); checkModuleEnabled consults lastKnownModules ONLY to deny a module this
      // tenant was just seen NOT to have — it never grants anything. Not cached: the next request
      // retries admin-service.
      log.warn(
        { err: err instanceof Error ? err.message : String(err), breakerOpen: err instanceof CircuitBreakerOpenError, tenantId, mode, ageMs: Date.now() - known.at },
        "module-guard: admin-service unreachable; deciding known-disabled modules from last-known allow-list",
      );
      return { modules: null, mode, configured: false, expires: 0, outage: true, lastKnownModules: known.modules };
    }
    log.warn(
      { err: err instanceof Error ? err.message : String(err), breakerOpen: err instanceof CircuitBreakerOpenError, tenantId, mode },
      "module-guard: admin-service unreachable; allow-list unknown",
    );
    return { modules: null, mode, configured: false, expires: 0, outage: true };
  }
}

/**
 * Drop a tenant's cached entry. In-process only: other processes (admin-service
 * consumers, gateway-worker) reach it via POST /internal/module-cache/invalidate;
 * the 60s TTL stays the fallback bound if that best-effort call fails.
 */
export function invalidateModuleCache(tenantId: string): void {
  moduleGen.set(tenantId, (moduleGen.get(tenantId) ?? 0) + 1);
  for (const source of ["legacy", "composition"] as const) {
    // Both keyings (the bare id and the prefixed second-source id), whichever source is the default right now.
    for (const key of [tenantId, `${source}:${tenantId}`]) {
      moduleCache.delete(key);
      lastKnownMode.delete(key);
      lastKnownAllowList.delete(key);
    }
  }
}

/** Exposed for testing — access to internals */
export const _test = {
  getEnabled,
  ROUTE_TO_MODULE,
  PLATFORM_ROUTES,
  moduleCache,
  lastKnownMode,
  lastKnownAllowList,
  CACHE_TTL_MS,
  STALE_IF_ERROR_MS,
  get shadowWouldDenyCount() {
    return shadowWouldDenyCount;
  },
  resetShadowCount() {
    shadowWouldDenyCount = 0;
  },
} as const;
