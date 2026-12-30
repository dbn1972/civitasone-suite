import Fastify, {
  type FastifyInstance,
  type FastifyRequest,
  type FastifyReply,
} from "fastify";
import { Readable, Transform } from "node:stream";
import { registerOpsRoutes, redactedReqSerializer } from "@civitasone/observability";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { Redis } from "ioredis";
import { quotaCheckPlugin } from "@civitasone/db";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { randomUUID } from "node:crypto";
import { verifyInternalSecret, requireOpsCaller } from "./ops-auth.js";
import { resolveRoute, SERVICE_ROUTES } from "./registry.js";
import { checkModuleEnabled, invalidateModuleCache } from "./module-guard.js";
import { checkPolicy } from "./policy-check.js";
import {
  createRedisQuotaStore,
  createInMemoryQuotaStore,
} from "./quota-store.js";
import { registerResponseMetrics } from "./response-metrics.js";
import { connectWithin, redisRetryStrategy, REDIS_CONNECT_TIMEOUT_MS } from "./redis-connect.js";
import { registerApiMetrics } from "./api-metrics.js";
import { registerScreenManifestRoute } from "./screen-manifest.js";
import { registerSearchRoute } from "./search-route.js";
import { proxyFetch, getBreakerStates } from "./upstream-proxy.js";
import { jwtEdgeVerify } from "./jwt-edge.js";
import { verifyJwt, type CivitasJwtPayload } from "@civitasone/auth";
import { canonicalisePath, BAD_PATH_RESPONSE } from "./path-guard.js";
import { isInternalServicePath } from "./internal-path.js";
import { checkBodyContentType, UNSUPPORTED_MEDIA_RESPONSE } from "./content-type-guard.js";
import {
  BILLING_WEBHOOK_PREFIX,
  TELEPHONY_WEBHOOK_PREFIX,
  BBPS_CALLBACK_PATH,
  TENANT_RAZORPAY_WEBHOOK_PATH,
  PUBLIC_PREFIXES,
  isPublicRoute,
} from "./public-prefixes.js";
import {
  getConfig,
  applyConfig,
  ConfigError,
  runtimeOverride,
  type GatewayRuntimeConfig,
} from "./runtime-config.js";

// x-internal is intentionally absent: external clients must never inject it.
// The gateway sets it itself only when it originates an internal service call.
//
// SEC-021: x-actor-id was missing from this list entirely, so it was silently
// dropped here regardless of which auth path set it — api-key-auth.ts has set
// it (from the key's ownerId) on req.headers since that path was built, and
// jwt-edge.ts now does the same (from the verified token's sub claim), but
// neither survived this copy loop: only header names in FORWARD_HEADERS are
// ever read out of req.headers onto the outgoing request. That made the
// actor-header injection dead code on BOTH auth paths as far as any upstream
// service (e.g. hrms-service's createAuditHook) was concerned — not only the
// JWT path this gap was originally filed against.
const FORWARD_HEADERS = [
  "authorization",
  "content-type",
  "accept",
  "x-correlation-id",
  "x-device-id",
  "x-device-trust-token",
  "x-step-up-token",
  "x-tenant-id",
  "x-actor-id",
  "x-idempotency-key",
  // GAP-HR-LEAVE-APPLY-04: when a replayed offline request was made (web requestQueue); hrms-service
  // grandfathers a leave request queued before its 20-character reason minimum existed. A client can
  // forge it, which only skips that one length check -- never an authz or tenant decision.
  "x-queued-at",
  // Optimistic concurrency (ETag): without these crm-service's If-Match check silently no-ops via the gateway.
  "if-match",
  "if-none-match",
] as const;

// Actively strip these from every inbound request before forwarding, regardless of FORWARD_HEADERS.
const STRIP_HEADERS = [
  "x-internal",
  "x-internal-secret",
  "x-internal-caller",
  "x-service-secret",
  "x-gateway-request",
] as const;


/**
 * Service-to-service guard for internal-only routes: replies 403 and returns
 * false unless the caller presented a valid x-internal-secret.
 */
function assertInternalServiceSecret(req: FastifyRequest, reply: FastifyReply): boolean {
  if (verifyInternalSecret(req)) return true;
  void reply.code(403).send({ code: "FORBIDDEN", message: "invalid internal secret" });
  return false;
}

/**
 * SEC-008: rate-limit key for the per-tenant tier, derived ONLY from a
 * server-verified tenant identity — never from the raw x-tenant-id header a
 * client controls. Resolution order, each source verified before it is
 * trusted:
 *
 *   1. req.jwtPayload.tid — set by jwtEdgeVerify from the cryptographically
 *      verified JWT. This is the normal authenticated-browser/session path.
 *   2. x-tenant-id header, but ONLY when req.apiKeyAuthenticated is true.
 *      That flag is set by apiKeyPreHandler itself — a client cannot set it;
 *      it is a boolean the server assigns, not derived from any header — and
 *      is only ever set after apiKeyPreHandler resolves the presented
 *      x-api-key against identity-service and OVERWRITES x-tenant-id with the
 *      verified record's tenantId in that same step. By the time this
 *      keyGenerator runs (preHandler stage, after apiKeyPreHandler), the
 *      header no longer reflects anything the client supplied.
 *   3. req.ip — pre-authentication traffic only: public allow-listed routes,
 *      a request jwtEdgeVerify let through in "audit" mode after a FAILED
 *      verification, or a deployment running with GATEWAY_JWT_EDGE_VERIFY=off.
 *      None of these carry a verified tenant identity, so IP is the only safe
 *      key — trusting the header here would silently reopen the exact hole
 *      this fix closes, for precisely the traffic an attacker would send it
 *      on. Namespaced ("tenant:"/"ip:") so an IP string can never collide
 *      with a tenant id in the underlying store.
 */
function verifiedTenantRateLimitKey(req: FastifyRequest): string {
  const jwtTid = (req as FastifyRequest & { jwtPayload?: CivitasJwtPayload })
    .jwtPayload?.tid;
  if (jwtTid) return `tenant:${jwtTid}`;

  if ((req as FastifyRequest & { apiKeyAuthenticated?: boolean })
    .apiKeyAuthenticated) {
    const verified = req.headers["x-tenant-id"];
    if (typeof verified === "string" && verified) return `tenant:${verified}`;
  }

  return `ip:${req.ip ?? "unknown"}`;
}

/**
 * Per-USER rate-limit key (first tier on /api/*). One busy user must not starve
 * the other users of the same tenant, so the bucket is the verified token
 * subject, scoped to its tenant. Same trust rules as verifiedTenantRateLimitKey:
 * only server-verified identity is used, never a client-supplied header.
 *
 *   1. req.jwtPayload.sub (+ tid)  -> "user:<tid>:<sub>"
 *   2. api-key request (no subject) -> "tip:<tenant>:<ip>"  (tenant + IP)
 *   3. anything unauthenticated     -> "uip:<ip>"
 *
 * Prefixes differ from the tenant-ceiling keys ("tenant:" / "ip:") so a request
 * is never counted twice in the same Redis key by the two tiers.
 */
export function verifiedUserRateLimitKey(req: FastifyRequest): string {
  const jwt = (req as FastifyRequest & { jwtPayload?: CivitasJwtPayload })
    .jwtPayload;
  if (jwt?.sub) return `user:${jwt.tid ?? "none"}:${jwt.sub}`;

  if ((req as FastifyRequest & { apiKeyAuthenticated?: boolean })
    .apiKeyAuthenticated) {
    const verified = req.headers["x-tenant-id"];
    if (typeof verified === "string" && verified) {
      return `tip:${verified}:${req.ip ?? "unknown"}`;
    }
  }

  return `uip:${req.ip ?? "unknown"}`;
}

const WINDOW_UNIT_MS: Record<string, number> = {
  ms: 1, msec: 1, msecs: 1, millisecond: 1, milliseconds: 1,
  s: 1000, sec: 1000, secs: 1000, second: 1000, seconds: 1000,
  m: 60_000, min: 60_000, mins: 60_000, minute: 60_000, minutes: 60_000,
  h: 3_600_000, hr: 3_600_000, hrs: 3_600_000, hour: 3_600_000, hours: 3_600_000,
  d: 86_400_000, day: 86_400_000, days: 86_400_000,
};

/**
 * Rate-limit window env var -> milliseconds. Accepts a positive integer (ms) or a
 * "<n> <unit>" string the @fastify/rate-limit parser also understands ("1 minute",
 * "30 seconds", "500ms"), and requires >= 1000 ms. Anything empty, zero, negative
 * or unparseable returns the default, so a bad value can neither yield a
 * zero-length (unlimited) window nor throw at boot.
 */
export function envWindowMs(name: string, fallback = "1 minute"): number {
  const parse = (raw: string): number | null => {
    const m = /^\s*(\d+(?:\.\d+)?)\s*([a-z]*)\s*$/i.exec(raw);
    if (!m) return null;
    const u = (m[2] ?? "").toLowerCase();
    const unit = u === "" ? 1 : WINDOW_UNIT_MS[u];
    if (!unit) return null;
    const ms = Math.trunc(Number(m[1] ?? "NaN") * unit);
    return Number.isFinite(ms) && ms >= 1000 ? ms : null;
  };
  return parse(process.env[name] ?? "") ?? (parse(fallback) as number);
}

/** Positive-integer env var, else the default (a typo must not disable the limiter). */
export function envPositiveInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 1 ? Math.trunc(n) : fallback;
}

/**
 * DEF-60: a rate-limit ceiling that follows `PATCH /internal/config`. `@fastify/rate-limit` accepts `max` as a
 * function evaluated per request, so an operator override (runtime-config.ts `runtimeOverride`) takes effect on the
 * next request; until one is made, the boot-time env value (`envDefault`) applies exactly as before.
 */
export function liveMax(
  key: "rateLimitMax" | "rateLimitTenantMax" | "authRateLimitMax",
  envDefault: number,
): () => number {
  return () => runtimeOverride(key) ?? envDefault;
}

/**
 * DEF-60: the inbound body-size limit is fixed per Fastify instance at construction (the boot-time
 * GATEWAY_BODY_LIMIT_BYTES, clamped to 10 MiB), which stays the hard ceiling. This returns the tighter effective
 * limit an operator set via `PATCH /internal/config { bodyLimitBytes }`, or null when none is set. A runtime value
 * above the boot ceiling cannot raise it (that needs a restart); routes with their own larger limit (careers resume)
 * are not narrowed.
 */
export function runtimeBodyLimit(routeLimit: number | undefined, instanceLimit: number): number | null {
  const o = runtimeOverride("bodyLimitBytes");
  if (o === undefined) return null;
  if (routeLimit !== undefined && routeLimit > instanceLimit) return null;
  return Math.min(o, routeLimit ?? instanceLimit);
}

async function proxyHandler(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  /**
   * Canonicalise BEFORE any decision, and use the single result for BOTH the public-prefix
   * check and the upstream lookup. Deriving the path twice, or deciding on the raw string
   * and forwarding something the URL parser reads differently, is what made
   * `POST /api/v1/crm/public/%2e%2e/contacts` skip the bearer check and land on
   * `/v1/crm/contacts`. See path-guard.ts for the full write-up.
   */
  const canonical = canonicalisePath(req.url);
  if (!canonical.ok) {
    req.log.warn(
      { correlationId: req.id, reason: canonical.reason },
      "rejected malformed request path",
    );
    return reply
      .code(400)
      .send({ ...BAD_PATH_RESPONSE, correlationId: req.id });
  }
  const pathname = canonical.pathname;

  const resolved = resolveRoute(pathname);
  if (!resolved) {
    return reply
      .code(404)
      .send({ code: "NOT_FOUND", message: "no upstream for path" });
  }

  // Service-to-service-only surface: every service's internal route group
  // (e.g. POST /v1/workflow/internal/open-task-refs, GET /v1/procurement/
  // internal/vendor-names, /v1/payroll/internal/*, /v1/hrms/internal/*,
  // /identity/internal/*) is called service-to-service directly with the
  // service secret and must never be reachable from external traffic through
  // this proxy, whatever credentials the caller presents. Generic: an
  // `internal` segment right after the service prefix, versioned or not
  // (UAT Phase 2 security review #2446 (3); was workflow-only).
  if (isInternalServicePath(pathname)) {
    return reply
      .code(403)
      .send({ code: "FORBIDDEN", message: "internal endpoint", correlationId: req.id });
  }

  // Enforce authentication for all non-public routes.
  //
  // SEC-023: this used to test ONLY for a literal `Authorization: Bearer`
  // header, so a request already authenticated via the api-key path (no
  // Authorization header at all, by design — see api-key-auth.ts) was wrongly
  // 401'd on every non-public route. req.apiKeyAuthenticated is a
  // server-set-only flag: apiKeyPreHandler (a global preHandler that always
  // runs before this route handler, see its registration above) sets it ONLY
  // after it has verified the presented x-api-key against identity-service
  // and injected the verified tenant/actor headers itself — a client cannot
  // set it directly. An already-verified api-key request therefore now
  // satisfies this gate on its own; a request with NEITHER a verified api key
  // NOR a Bearer header is still rejected exactly as before.
  // UAT W6-G: exact (method, path) anonymous verify routes — see PUBLIC_ROUTES.
  const isPublicExactRoute = isPublicRoute(req.method, pathname);
  const isPublic =
    isPublicExactRoute ||
    PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
  if (!isPublic) {
    const apiKeyAuthenticated = (
      req as FastifyRequest & { apiKeyAuthenticated?: boolean }
    ).apiKeyAuthenticated;
    const auth = req.headers["authorization"];
    const hasBearer = !!auth && auth.toLowerCase().startsWith("bearer ");
    if (!apiKeyAuthenticated && !hasBearer) {
      return reply
        .code(401)
        .send({
          code: "UNAUTHENTICATED",
          message: "missing or invalid authorization header",
        });
    }
  }

  // Only the route is taken from the lookup; the remainder is re-derived below from the
  // RAW path so upstreams receive the client's own bytes.
  const { route } = resolved;

  // DEF-05: the module guard (and the ABAC policy check after it) read the tenant from
  // req.headers["x-tenant-id"], a CLIENT-controlled value. The authoritative re-derivation further
  // down runs only AFTER the guard, so with GATEWAY_JWT_EDGE_VERIFY=off (or audit after a failed
  // verify) a caller could name another tenant and be gated as that tenant. Pin the header to a
  // SERVER-VERIFIED tenant here, BEFORE the guard, in every mode, and drop any client value:
  //   1. req.jwtPayload.tid (jwtEdgeVerify, verified token);
  //   2. req.apiKeyAuthenticated (header was overwritten with the verified key record's tenant);
  //   3. a Bearer token verified locally (covers mode=off, where jwtEdgeVerify is a no-op);
  //   4. otherwise none: delete the header (guard sees "no tenant context", fails closed per mode).
  // Public routes (incl. the DEF-02/DEF-07/billing/telephony webhook scope) are exempt: they are
  // anonymous by design and are handled by their own passthrough rules.
  if (!isPublic) {
    const hdrs = req.headers as Record<string, string | undefined>;
    const jwtPayload = (req as FastifyRequest & { jwtPayload?: CivitasJwtPayload }).jwtPayload;
    const apiKeyAuthenticated = (req as FastifyRequest & { apiKeyAuthenticated?: boolean }).apiKeyAuthenticated === true;
    if (!apiKeyAuthenticated) {
      // Verified-only derivation. Branches use ONLY server-set state (jwtPayload / apiKeyAuthenticated);
      // the only request-derived input is the bearer token, which is handed to verifyJwt and
      // contributes nothing unless it verifies. (api-key requests already carry the key record's tenant.)
      let verifiedTid: string | undefined = jwtPayload?.tid;
      if (jwtPayload === undefined) {
        try {
          const claims = await verifyJwt(String(req.headers["authorization"] ?? "").replace(/^bearer\s+/i, ""));
          verifiedTid = claims.tid;
        } catch {
          verifiedTid = undefined; // missing/unverifiable token -> no tenant
        }
      }
      // x-tenant-id is only ever OVERWRITTEN with the verified value, or removed.
      delete hdrs["x-tenant-id"];
      if (verifiedTid) hdrs["x-tenant-id"] = verifiedTid;
    }
  }

  // V-01: Module-guard enforcement — reject requests for disabled modules before proxying.
  // ST-M01-04b: pass the canonical pathname so the HRMS surface (one gateway
  // route) can be split into per-prefix module keys (hrms-leave / hrms-recruitment
  // / … vs workforce_core). Non-HRMS routes ignore it.
  const moduleAllowed = await checkModuleEnabled(req, reply, route.name, pathname);
  if (!moduleAllowed) return; // reply already sent with 403

  // V-02: ABAC policy enforcement — evaluate mutations against policy-service rules.
  const policyAllowed = await checkPolicy(req, reply, route.name);
  if (!policyAllowed) return; // reply already sent with 403

  const query = req.url.includes("?")
    ? req.url.slice(req.url.indexOf("?"))
    : "";

  /**
   * Forward the RAW path bytes, not the decoded ones. The guard has already established
   * that decoding cannot change the segment structure, so the route and prefix decisions
   * above hold for either form — but an upstream should still receive exactly what the
   * client sent (a `%23` decoded here would be read as a fragment by `fetch` and silently
   * truncate the path).
   *
   * The matched prefix is plain ASCII, so a raw path that does NOT start with it means the
   * client percent-encoded a character inside the prefix itself. That is the same
   * raw-vs-canonical divergence this guard exists to remove, so it is refused rather than
   * papered over by falling back to the decoded remainder.
   */
  const rawPathname = req.url.split("?")[0] ?? "/";
  if (!rawPathname.startsWith(route.prefix)) {
    req.log.warn(
      { correlationId: req.id, reason: "encoded_prefix" },
      "rejected malformed request path",
    );
    return reply
      .code(400)
      .send({ ...BAD_PATH_RESPONSE, correlationId: req.id });
  }
  const rawRemainder = rawPathname.slice(route.prefix.length) || "/";
  const remainder = rawRemainder === "/" ? "" : rawRemainder;
  const basePath = route.upstreamPath ?? route.prefix.replace(/^\/api/, "");
  const targetUrl = `${route.upstream}${basePath}${remainder}${query}`;

  const headers: Record<string, string> = {};
  for (const h of FORWARD_HEADERS) {
    const v = req.headers[h];
    if (typeof v === "string") headers[h] = v;
  }
  if (!headers["x-correlation-id"]) headers["x-correlation-id"] = req.id;

  /**
   * Client IP, for upstreams that must rate-limit an UNAUTHENTICATED caller (crm-service's
   * public lead-capture endpoint, LM-002). Without this every anonymous submission looks
   * to the upstream like it came from the gateway, so a per-IP budget degrades into one
   * shared counter — and a shared counter is a denial-of-service weapon: one attacker
   * burns the whole tenant's budget.
   *
   * SET, not appended. `x-forwarded-for` is deliberately absent from FORWARD_HEADERS, so
   * whatever a client sent is already discarded; writing exactly one entry means the
   * header an upstream reads contains only the address the gateway itself observed and
   * nothing a caller can influence. Upstreams that consult it must trust exactly one hop
   * (TRUSTED_PROXY_HOPS=1) and read the LAST entry.
   */
  headers["x-forwarded-for"] = req.ip;

  // Defense-in-depth: ensure bypass headers never reach upstream regardless of FORWARD_HEADERS.
  for (const h of STRIP_HEADERS) {
    delete (headers as Record<string, string | undefined>)[h];
  }

  // V4-B-03: payment-gateway webhook pass-through. The provider signature is the ONLY auth and is
  // computed over the exact bytes, so the raw body is forwarded unmodified (see the scoped parser
  // below) together with the provider signature header; any client-supplied identity / bearer
  // header is dropped so an anonymous caller cannot present a tenant to billing-service.
  const isBillingWebhook =
    pathname === BILLING_WEBHOOK_PREFIX || pathname.startsWith(BILLING_WEBHOOK_PREFIX + "/");
  if (isBillingWebhook) {
    const sig = req.headers["x-razorpay-signature"];
    if (typeof sig === "string") headers["x-razorpay-signature"] = sig;
    for (const h of ["authorization", "x-tenant-id", "x-actor-id", "x-idempotency-key"]) {
      delete (headers as Record<string, string | undefined>)[h];
    }
  }

  // UAT G2 #28: carrier (Twilio/Exotel) callbacks. Same pass-through shape: raw body, carrier credential
  // headers forwarded (telephony-service verifies them and fails closed), identity headers dropped so an
  // anonymous caller cannot present a tenant. `authorization` IS forwarded here (Exotel may send its
  // webhook token as a Bearer value); telephony treats it only as that token on these public routes.
  const isTelephonyWebhook =
    pathname === TELEPHONY_WEBHOOK_PREFIX || pathname.startsWith(TELEPHONY_WEBHOOK_PREFIX + "/");
  if (isTelephonyWebhook) {
    for (const h of ["x-twilio-signature", "x-exotel-token"]) {
      const v = req.headers[h];
      if (typeof v === "string") headers[h] = v;
    }
    for (const h of ["x-tenant-id", "x-actor-id", "x-idempotency-key"]) {
      delete (headers as Record<string, string | undefined>)[h];
    }
  }
  // DEF-02: BBPS gateway payment callback. Raw body forwarded unmodified (HMAC covers the exact bytes),
  // signature header forwarded, identity headers dropped so an anonymous caller cannot present a tenant.
  if (pathname === BBPS_CALLBACK_PATH) {
    const sig = req.headers["x-bbps-signature"];
    if (typeof sig === "string") headers["x-bbps-signature"] = sig;
    for (const h of ["authorization", "x-tenant-id", "x-actor-id", "x-idempotency-key"]) {
      delete (headers as Record<string, string | undefined>)[h];
    }
  }
  // DEF-07: Razorpay plan-upgrade confirmation. Raw body forwarded unmodified (HMAC covers the exact bytes),
  // signature header forwarded, identity headers dropped so an anonymous caller cannot present a tenant.
  if (pathname === TENANT_RAZORPAY_WEBHOOK_PATH) {
    const sig = req.headers["x-razorpay-signature"];
    if (typeof sig === "string") headers["x-razorpay-signature"] = sig;
    for (const h of ["authorization", "x-tenant-id", "x-actor-id", "x-idempotency-key"]) {
      delete (headers as Record<string, string | undefined>)[h];
    }
  }
  // UAT W6-G: the exact anonymous verify routes carry no identity upstream, whatever the client sent
  // (also covers GATEWAY_JWT_EDGE_VERIFY=off, where jwtEdgeVerify returns before dropping them).
  if (isPublicExactRoute) {
    for (const h of ["authorization", "x-tenant-id", "x-actor-id"]) {
      delete (headers as Record<string, string | undefined>)[h];
    }
  }

  // GAP2-SHELL-PROXY-01: authoritatively re-derive the tenant/actor identity headers
  // from a SERVER-VERIFIED source here, unconditionally, rather than relying on
  // jwtEdgeVerify to have overwritten them. jwtEdgeVerify only reaches its
  // x-tenant-id/x-actor-id overwrite on the happy "verify" path: it returns early
  // when GATEWAY_JWT_EDGE_VERIFY === "off", and on a token-verification FAILURE under
  // "audit" mode. In both of those first-class, runtime-togglable modes the inbound
  // x-tenant-id / x-actor-id (both members of FORWARD_HEADERS) were copied verbatim
  // onto the outgoing request above — so an authenticated user could set
  // x-tenant-id to a victim tenant and have it trusted downstream (createTenantTxHook
  // sources the RLS GUC straight from that header → cross-tenant RLS bypass).
  //
  // Trust order, each source verified before it is used — identical to
  // verifiedTenantRateLimitKey's reasoning:
  //   1. req.jwtPayload — set by jwtEdgeVerify ONLY from a cryptographically verified
  //      token (never in "off" mode, never on a failed verify). Its tid/sub are the
  //      authoritative tenant/actor.
  //   2. req.apiKeyAuthenticated — a server-assigned boolean (apiKeyPreHandler sets it
  //      only after resolving the key against identity-service and OVERWRITING
  //      x-tenant-id/x-actor-id with the verified record's values). When set, the
  //      header values already on the request are server-verified, so keep them.
  //   3. Otherwise there is NO verified identity for this request (off mode with no/any
  //      token, audit mode after a failed verify, or an un-authed non-public route that
  //      slipped a Bearer header). Fail closed: DELETE both headers so FORCE RLS denies
  //      downstream rather than trusting a client-supplied value.
  //
  // Public-prefix routes are exempt: PUBLIC_PREFIXES (e.g. /api/v1/careers, the public
  // applicant-chooses-tenant portal) deliberately let an anonymous caller name the
  // tenant, and jwtEdgeVerify never touches their headers. Leaving those untouched here
  // preserves that documented behaviour (see GAP2-SHELL-CAREERS-01) without reopening the
  // authenticated-route hole above.
  if (!isPublic) {
    const jwtPayload = (
      req as FastifyRequest & { jwtPayload?: CivitasJwtPayload }
    ).jwtPayload;
    const apiKeyAuthenticated = (
      req as FastifyRequest & { apiKeyAuthenticated?: boolean }
    ).apiKeyAuthenticated;

    if (jwtPayload?.tid) {
      headers["x-tenant-id"] = jwtPayload.tid;
    } else if (!apiKeyAuthenticated) {
      // No verified tenant from either path → never forward a client-supplied value.
      delete (headers as Record<string, string | undefined>)["x-tenant-id"];
    }
    // (api-key path: x-tenant-id already equals the verified record's tenantId.)

    if (jwtPayload?.sub) {
      headers["x-actor-id"] = jwtPayload.sub;
    } else if (!apiKeyAuthenticated) {
      delete (headers as Record<string, string | undefined>)["x-actor-id"];
    }
  }

  // Inject gateway-identity headers AFTER stripping so a client cannot forge them.
  // x-gateway-request is in STRIP_HEADERS above — any inbound value is already discarded.
  //
  // x-internal-secret is deliberately NOT set here. This handler forwards requests on
  // behalf of an external client (that only got this far by presenting a valid Bearer
  // token / passing the public-prefix allow-list) — it never originates a genuine
  // service-to-service call. Setting the real INTERNAL_SERVICE_SECRET on every proxied
  // request used to hand every authenticated caller (any role, any tenant) a working
  // internal-trust credential for free: at least two admin-service routes
  // (GET /v1/admin/tenants/:id/modules-list and
  // GET /v1/admin/composition/internal/:tenantId/modules) treat a valid x-internal-secret
  // as sufficient to skip their super-admin / ADMIN_ROLES check entirely, so any signed-in
  // user could read (or, via composition, believe) another tenant's module entitlements
  // by hitting those paths through this generic proxy. Genuine gateway-originated internal
  // calls (module-guard.ts, policy-check.ts, screen-manifest.ts, api-key-auth.ts) build
  // their own fetch() with their own headers and do not go through this function, so they
  // are unaffected by removing it here.
  headers["x-gateway-request"] = "1";

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  // Webhook paths carry the raw string captured by the scoped parser; multipart uploads carry the raw
  // bytes captured by the multipart parser below (forwarded with the client's own content-type, which
  // holds the boundary); everything else is re-serialised JSON.
  let body: string | Buffer | null = null;
  if (hasBody) {
    if ((isBillingWebhook || isTelephonyWebhook || pathname === BBPS_CALLBACK_PATH || pathname === TENANT_RAZORPAY_WEBHOOK_PATH) && typeof req.body === "string") {
      body = req.body;
    } else if (Buffer.isBuffer(req.body)) {
      body = req.body;
    } else {
      body = JSON.stringify(req.body ?? {});
      // UAT FQ9 #15: a bodyless DELETE/POST arrives with no content-type, so this "{}" used to leave
      // with none either and fetch() labelled it text/plain — the upstream then parsed a STRING and
      // its z.object() body schema 400'd ("Expected object, received string"). The bytes sent are JSON,
      // so say so.
      headers["content-type"] = "application/json";
    }
  }

  // ── Per-upstream circuit breaker + timeout ──────────────────────────────────
  const result = await proxyFetch({
    serviceName: route.name,
    url: targetUrl,
    method: req.method,
    headers,
    body,
  });

  if (!result.ok) {
    return reply.code(result.status).send({
      code: result.code,
      message: result.message,
      correlationId: req.id,
    });
  }

  const upstream = result.response;

  // ── Stream piping — avoid buffering large responses in gateway memory ───────
  reply.code(upstream.status);
  const ct = upstream.headers.get("content-type");
  if (ct) reply.header("content-type", ct);

  // Forward content-disposition for file downloads (reports, exports)
  const cd = upstream.headers.get("content-disposition");
  if (cd) reply.header("content-disposition", cd);

  // Forward content-length so the client knows how much to expect
  const cl = upstream.headers.get("content-length");
  if (cl) reply.header("content-length", cl);

  if (!upstream.body) {
    return reply.send("");
  }

  // Convert the web ReadableStream to a Node.js Readable and pipe it.
  // This avoids buffering the entire response body in gateway memory —
  // critical for large report exports, CSV downloads, etc.
  const reader = upstream.body.getReader();
  const nodeStream = new Readable({
    async read() {
      try {
        const { done, value } = await reader.read();
        if (done) {
          this.push(null);
        } else {
          this.push(Buffer.from(value));
        }
      } catch {
        this.destroy();
      }
    },
  });

  return reply.send(nodeStream);
}

/** ~5 MB file as base64 (x4/3) plus the JSON envelope. Only the careers resume upload route may exceed the global cap. */
export const CAREERS_RESUME_BODY_LIMIT_BYTES = 7_000_000;

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    // Q34: credential-bearing query parameters (e.g. the audit export download token) must not reach access logs.
    logger: { level: process.env.LOG_LEVEL ?? "info", serializers: { req: redactedReqSerializer } },
    // SEC REM-10: hard cap on inbound body size. Prevents memory-exhaustion attacks
    // via large-body requests at 1000 TPS. Default 1MB; tune via GATEWAY_BODY_LIMIT env.
    // Clamped to a 10 MiB ceiling so the env var cannot lift the cap past what scripts/ci/fastify-bodylimit-guard.mjs allows.
    bodyLimit: Math.min(Number(process.env.GATEWAY_BODY_LIMIT_BYTES ?? 1_048_576) || 1_048_576, 10_485_760), // 1 MB default
    // req.ip is forwarded upstream as X-Forwarded-For and keys rate limits. Believe an incoming X-Forwarded-For only
    // from internal peers (the web tier): an external caller hitting the gateway directly cannot choose its own IP.
    // Deliberately not `true`. (Same list as hrms-service's INTERNAL_PROXY_TRUST.)
    trustProxy: "loopback,linklocal,uniquelocal",
    // Fastify 4 defaults this to true and truncates the route path at `;`, so `/a/..;/b` is
    // routed upstream-side as `/a/..`. The edge refuses `;` in paths (path-guard.ts); this
    // keeps the gateway's own router consistent with that (and is the Fastify 5 default).
    useSemicolonDelimiter: false,
    genReqId: (req) =>
      (req.headers["x-correlation-id"] as string) ?? randomUUID(),
  });

  // Content-Type allow-list for body methods. Registered first so every route (proxy, ops,
  // webhooks) is covered; see content-type-guard.ts.
  app.addHook("onRequest", async (req, reply) => {
    const verdict = checkBodyContentType(req.method, req.headers["content-type"], req.url, [
      BILLING_WEBHOOK_PREFIX,
      TELEPHONY_WEBHOOK_PREFIX,
    ]);
    if (!verdict.ok) {
      req.log.warn(
        { correlationId: req.id, reason: verdict.reason },
        "rejected unsupported content-type",
      );
      return reply.code(415).send({ ...UNSUPPORTED_MEDIA_RESPONSE, correlationId: req.id });
    }
  });

  // DEF-60: enforce the live (runtime-config) body limit. Fastify's own bodyLimit is the boot-time hard ceiling;
  // this applies a tighter value pushed by admin-service. Declared length is checked up front; a chunked body
  // (no content-length) is counted as it streams so it cannot slip past.
  const instanceBodyLimit = Math.min(Number(process.env.GATEWAY_BODY_LIMIT_BYTES ?? 1_048_576) || 1_048_576, 10_485_760);
  app.addHook("preParsing", async (req, reply, payload) => {
    const limit = runtimeBodyLimit(req.routeOptions?.bodyLimit, instanceBodyLimit);
    if (limit === null || limit >= instanceBodyLimit) return payload;
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > limit) {
      req.log.warn({ correlationId: req.id, declared, limit }, "rejected body over runtime body limit");
      return reply.code(413).send({ code: "PAYLOAD_TOO_LARGE", message: "request body too large", correlationId: req.id });
    }
    let seen = 0;
    const counter = new Transform({
      transform(chunk, _enc, cb) {
        seen += (chunk as Buffer).length;
        if (seen > limit) {
          const err = Object.assign(new Error("request body too large"), { statusCode: 413, code: "FST_ERR_CTP_BODY_TOO_LARGE" });
          return cb(err);
        }
        cb(null, chunk);
      },
    });
    return payload.pipe(counter);
  });

  // SEC: CORS must fail closed in production. If CORS_ORIGIN is unset in prod we
  // refuse to start rather than silently trusting localhost. Outside prod we keep
  // the localhost dev default so local development is unaffected.
  const corsOriginEnv = process.env.CORS_ORIGIN;
  if (
    process.env.NODE_ENV === "production" &&
    (!corsOriginEnv || corsOriginEnv.trim() === "")
  ) {
    throw new Error(
      "CORS_ORIGIN must be set in production; refusing to start with an insecure default.",
    );
  }
  await app.register(cors, {
    origin: (corsOriginEnv ?? "http://localhost:3000").split(","),
    credentials: true,
    allowedHeaders: [
      "content-type",
      "authorization",
      "x-correlation-id",
      "x-device-id",
      "x-device-trust-token",
      "x-step-up-token",
    ],
  });

  // SEC: real CSP instead of disabling it. default-src 'self'; no unsafe-eval.
  // 'unsafe-inline' is permitted for styles only (Next.js injects inline <style>
  // tags and style attributes); scripts stay strict (no unsafe-inline / unsafe-eval).
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        fontSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
      },
    },
  });
  // H8 FIX: Back rate-limit with Redis so it is fleet-wide (not per-pod).
  // @fastify/rate-limit v9 RedisStore calls redis.defineCommand() on the value
  // passed as { redis: ... }. A plain { url } object has no such method and
  // crashes. We must pass a real ioredis client instance.
  const rateLimitRedisUrl =
    process.env.REDIS_URL ?? process.env.GATEWAY_REDIS_URL ?? "";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let rateLimitClient: any = undefined;
  if (rateLimitRedisUrl) {
    try {
      rateLimitClient = new Redis(rateLimitRedisUrl, {
        maxRetriesPerRequest: 2,
        lazyConnect: true,
        retryStrategy: redisRetryStrategy,
      });
      // UAT FQ9 boot-order: an unbounded `await connect()` here held the gateway before listen() when
      // it booted ahead of Redis. Wait a bounded time, then use the in-process store (below).
      if (!(await connectWithin(rateLimitClient))) {
        throw new Error(`Redis not ready within ${REDIS_CONNECT_TIMEOUT_MS}ms`);
      }
      app.log.info(
        { redisUrl: rateLimitRedisUrl },
        "rate-limit: Redis store connected",
      );
    } catch (err) {
      app.log.warn(
        { err, redisUrl: rateLimitRedisUrl },
        "rate-limit: Redis connection failed — falling back to in-process store",
      );
      // Stop the background reconnect loop of the client we are not going to use.
      rateLimitClient?.disconnect?.();
      rateLimitClient = undefined;
    }
  }

  await app.register(rateLimit, {
    global: true,
    max: liveMax("rateLimitMax", Number(process.env.GATEWAY_RATE_LIMIT_MAX ?? 1000)),
    timeWindow: process.env.GATEWAY_RATE_LIMIT_WINDOW ?? "1 minute",
    ...(rateLimitClient ? { redis: rateLimitClient } : {}),
  });

  // SC-5: Per-tenant rate limit (second tier, registered after the global one).
  //
  // SEC-008 fix: the key MUST come from a server-verified tenant identity, never
  // from the raw client-supplied x-tenant-id header. The old keyGenerator read
  // req.headers["x-tenant-id"] directly — any authenticated caller could set
  // that header to a victim tenant's id to (a) burn the victim's 200/min budget,
  // or (b) mint a fresh fake tenant id per request to shard its OWN traffic
  // across unlimited buckets and evade the limit entirely. Neither required
  // forging a JWT: the header was never checked against anything.
  //
  // hook: "preHandler" is required, not cosmetic. @fastify/rate-limit defaults
  // to running its check at the "onRequest" lifecycle stage, which fires BEFORE
  // this gateway's own preHandler hooks (apiKeyPreHandler, jwtEdgeVerify) —
  // i.e. before any verification has happened. Moving this tier's check to
  // "preHandler" makes it run AFTER those, so req.jwtPayload (set by
  // jwtEdgeVerify from the verified token) and req.apiKeyAuthenticated (set by
  // apiKeyPreHandler only once it verifies the key against identity-service)
  // are populated by the time the key is computed. Fastify always runs global
  // preHandler hooks (added via app.addHook, below) before a route's own
  // preHandler array (which is what config.rateLimit on a route attaches to,
  // see the /api/* route further down), regardless of source-file order, so
  // this ordering is guaranteed rather than incidental.
  //
  // global: false means this tier applies to NO route automatically — a route
  // must opt in via config.rateLimit (see /api/* below). That opt-in is part
  // of this fix too: on main today this tier is registered but never actually
  // applied to any route (the proxy's /api/* had no config.rateLimit), so it
  // was inert even before considering the keyGenerator bug. See SEC-008 in the
  // gap report for how that was confirmed.
  // Per-tenant SAFETY CEILING (above the per-user tier). Registered first so the
  // per-user tier's x-ratelimit-* headers (the tighter, normally-binding limit)
  // are the ones the client sees on a normal response.
  // GATEWAY_RATE_LIMIT_TENANT_MAX (default 1000) / GATEWAY_RATE_LIMIT_TENANT_WINDOW.
  await app.register(rateLimit, {
    global: false,
    hook: "preHandler",
    keyGenerator: verifiedTenantRateLimitKey,
    max: liveMax("rateLimitTenantMax", envPositiveInt("GATEWAY_RATE_LIMIT_TENANT_MAX", 1000)),
    timeWindow: envWindowMs("GATEWAY_RATE_LIMIT_TENANT_WINDOW"),
    ...(rateLimitClient ? { redis: rateLimitClient } : {}),
  });

  // Per-USER tier: the bucket the UI actually exercises. One user (token
  // subject) cannot exhaust the budget of the other users in the tenant. Falls
  // back to tenant+IP (api key) or IP (unauthenticated). Same preHandler-stage
  // reasoning as above: the key needs the verified identity.
  // GATEWAY_RATE_LIMIT_USER_MAX (default 200) / GATEWAY_RATE_LIMIT_USER_WINDOW.
  await app.register(rateLimit, {
    global: false,
    hook: "preHandler",
    keyGenerator: verifiedUserRateLimitKey,
    max: envPositiveInt("GATEWAY_RATE_LIMIT_USER_MAX", 200),
    timeWindow: envWindowMs("GATEWAY_RATE_LIMIT_USER_WINDOW"),
    nameSpace: "fastify-rate-limit-user-",
    ...(rateLimitClient ? { redis: rateLimitClient } : {}),
  });
  // Phase 1 hyperscale: per-tenant configurable quota enforcement.
  // Uses Redis for distributed counters (survives restart, fleet-wide enforcement).
  const REDIS_URL =
    process.env.REDIS_URL ?? process.env.GATEWAY_REDIS_URL ?? "";
  const quotaStore = REDIS_URL
    ? await createRedisQuotaStore(REDIS_URL)
    : createInMemoryQuotaStore();
  await app.register(quotaCheckPlugin, {
    store: quotaStore,
    tenantServiceUrl: process.env.GATEWAY_TENANT_URL ?? "http://127.0.0.1:3002",
    shadowMode: process.env.QUOTA_SHADOW_MODE === "true",
  });

  // UAT W6-G: /metrics/prom and /metrics/latency are ops-only (see ops-auth.ts).
  registerResponseMetrics(app, { preHandler: requireOpsCaller });
  // GAP-ADMIN-API-MONITORING-06: per-tenant request rollups, batched and published off the request path.
  // The queue is imported on first flush so a gateway that never flushes (tests, metrics off) opens no connection.
  registerApiMetrics(app, async (topic, envelope) => {
    const { queue } = await import("./shared/infra.js");
    await queue.publish(topic, envelope as never);
  });
  registerScreenManifestRoute(app);
  registerSearchRoute(app);

  // ── W1.4: API Key authentication — runs BEFORE JWT verification ───────────
  // If x-api-key is present, resolves key → scopes → tenant context.
  // If absent, falls through to JWT auth path.
  const { apiKeyPreHandler } = await import("./api-key-auth.js");
  app.addHook("preHandler", apiKeyPreHandler);

  // ── JWT edge verification — validate token signatures before proxying ─────
  // Runs as a preHandler on all routes. In "off" mode it's a no-op.
  app.addHook("preHandler", jwtEdgeVerify);

  // ── Circuit breaker state endpoint (ops visibility) ─────────────────────────
  // UAT W6-G: was anonymous (route names + breaker state of every proxied upstream). Now requires an
  // internal service secret or a verified platform_admin JWT — see ops-auth.ts.
  app.get("/ops/breakers", { preHandler: requireOpsCaller }, async (_req, reply) => {
    return reply.send({ breakers: getBreakerStates() });
  });

  // ── Internal runtime config endpoints (service-to-service) ─────────────────
  // Called by admin-service to push config changes. Authenticated via x-internal-secret.
  app.get("/internal/config", async (req, reply) => {
    if (!verifyInternalSecret(req)) {
      return reply
        .code(403)
        .send({ code: "FORBIDDEN", message: "invalid internal secret" });
    }
    return reply.send({ data: getConfig() });
  });

  // ST-M01-02: drop the module-guard cache (and sticky last-known mode) for one
  // tenant. The cache lives in THIS process; admin-service consumers and the
  // gateway-worker call it after a module toggle / composition apply / enforcement
  // mode flip commits. Authenticated via x-internal-secret, like /internal/config.
  app.post("/internal/module-cache/invalidate", async (req, reply) => {
    if (!assertInternalServiceSecret(req, reply)) return reply;
    const tenantId = (req.body as { tenantId?: unknown } | null | undefined)?.tenantId;
    if (typeof tenantId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
      return reply
        .code(400)
        .send({ code: "VALIDATION_FAILED", message: "tenantId (uuid) required" });
    }
    invalidateModuleCache(tenantId);
    return reply.send({ status: "invalidated" });
  });

  app.patch("/internal/config", async (req, reply) => {
    if (!verifyInternalSecret(req)) {
      return reply
        .code(403)
        .send({ code: "FORBIDDEN", message: "invalid internal secret" });
    }
    try {
      const patch = req.body as Partial<GatewayRuntimeConfig>;
      const updated = applyConfig(patch);
      return reply.send({ status: "updated", data: updated });
    } catch (err) {
      if (err instanceof ConfigError) {
        return reply
          .code(400)
          .send({ code: "VALIDATION_FAILED", message: err.message });
      }
      throw err;
    }
  });

  // Build one health-check entry per unique upstream from the service registry.
  // Multiple route entries that share the same upstream (e.g. "estab" and
  // "establishment" both resolve to :3010) are collapsed to a single probe.
  const _upstreamNames = new Map<string, string>(); // url -> representative service name
  for (const route of SERVICE_ROUTES) {
    if (!_upstreamNames.has(route.upstream)) {
      _upstreamNames.set(route.upstream, route.name);
    }
  }
  // /ready allow-list (ST-M01-02): a deployment rarely runs EVERY upstream (a
  // standalone SmartTransfer tenant runs the platform + workforce + smarttransfer
  // services only), so probing the full registry would hold /ready at 503
  // forever on upstreams that are intentionally absent. GATEWAY_READY_UPSTREAMS
  // is a comma-separated allow-list of registry route-names (the representative
  // name per unique upstream); when set, only those upstreams are probed. Unset
  // keeps the previous behaviour (probe every unique upstream), so existing
  // full-suite deployments are unaffected. An entry that names no known upstream
  // is ignored (logged) rather than silently dropping readiness.
  const _readyAllowRaw = (process.env.GATEWAY_READY_UPSTREAMS ?? "").trim();
  const _readyAllow = _readyAllowRaw
    ? new Set(_readyAllowRaw.split(",").map((s) => s.trim()).filter(Boolean))
    : null;
  const _dedupedUpstreams = [..._upstreamNames.entries()].filter(([, name]) =>
    _readyAllow ? _readyAllow.has(name) : true,
  ); // [[url, name], ...]
  if (_readyAllow) {
    const known = new Set([..._upstreamNames.values()]);
    const unknown = [..._readyAllow].filter((n) => !known.has(n));
    if (unknown.length > 0) {
      app.log.warn(
        { unknown, hint: "GATEWAY_READY_UPSTREAMS names an upstream not in the registry" },
        "/ready allow-list ignored unknown upstream name(s)",
      );
    }
  }

  // Concurrent-probe batch: the first ping() call in a /ready request starts ALL
  // upstream fetches simultaneously (Promise.allSettled). Subsequent ping() calls
  // for the same /ready request await the already-in-flight promises rather than
  // launching new fetches. The batch reference is cleared after all probes settle,
  // so the next /ready call starts a fresh batch.
  let _batchProbes: Map<string, Promise<boolean>> | null = null;

  function _makePing(url: string): () => Promise<boolean> {
    return async () => {
      if (!_batchProbes) {
        _batchProbes = new Map(
          _dedupedUpstreams.map(([u]) => [
            u,
            fetch(`${u}/health`, { signal: AbortSignal.timeout(2000) })
              .then((r) => r.ok)
              .catch(() => false),
          ]),
        );
        void Promise.allSettled([..._batchProbes.values()]).then(() => {
          _batchProbes = null;
        });
      }
      return _batchProbes!.get(url)!;
    };
  }

  // /health (liveness)  — always 200; handled by registerOpsRoutes; never probes upstreams.
  // /ready (readiness)  — 503 when any upstream is degraded; load balancers use this to
  //                       stop routing traffic. Response body: { checks: { <name>: bool } }
  //                       identifies which upstreams are degraded.
  registerOpsRoutes(app, {
    service: "gateway-service",
    checks: {
      custom: _dedupedUpstreams.map(([url, name]) => ({
        name,
        ping: _makePing(url),
      })),
    },
  });

  // 09-T2: /metrics is now guarded centrally inside registerOpsRoutes (token or
  // internal-IP), so the gateway no longer needs its own duplicate onRequest
  // guard. Behavior is identical — same METRICS_TOKEN / internal-IP rule.

  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (_req, body, done) => {
      try {
        done(null, body ? JSON.parse(body as string) : {});
      } catch (err) {
        // Return 400 for malformed JSON — never 500.
        const syntaxErr = err as Error & { statusCode?: number };
        syntaxErr.statusCode = 400;
        done(syntaxErr, undefined);
      }
    },
  );

  // UAT FQ9 #16: multipart uploads (e.g. POST /api/v1/visitor/scans/upload) had no parser here, so
  // Fastify answered 415 before the proxy ran. The gateway never inspects the parts: it captures the
  // raw bytes (still bounded by the global bodyLimit) and proxyHandler forwards them unchanged with the
  // client's content-type, so the upstream's own multipart plugin enforces its file/size/type limits.
  app.addContentTypeParser(
    "multipart/form-data",
    { parseAs: "buffer" },
    (_req, body, done) => done(null, body),
  );

  // SEC REM-08: Per-IP auth rate limit (10 req/min). Primary brute-force defense is
  // Keycloak's built-in bruteForceProtected=true (failureFactor:5, lockout after 5
  // consecutive failures per username). This IP-based limit is the gateway secondary.
  // For distributed credential stuffing, consider adding per-username Redis counters
  // or integrating with Keycloak's events API for cross-IP username-based locking.
  //
  // keyGenerator: uses sanitized username from the request body when present so that
  // credential-stuffing attempts targeting the same username from many IPs are also
  // throttled. Falls back to req.ip for requests without a body (e.g. GET /token/refresh).
  app.route({
    method: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    url: "/api/identity/*",
    config: {
      rateLimit: {
        max: liveMax("authRateLimitMax", Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10)),
        timeWindow: process.env.AUTH_RATE_LIMIT_WINDOW ?? "1 minute",
        // SEC REM-08: key by username (from body) when present, else IP. This
        // prevents distributed attacks where the same username is tried from many IPs.
        keyGenerator: (req) => {
          const body = req.body as Record<string, unknown> | undefined;
          const username =
            typeof body?.username === "string"
              ? body.username.toLowerCase().trim()
              : null;
          return username ? `auth:${username}` : (req.ip ?? "unknown");
        },
      },
    },
    handler: proxyHandler,
  });

  // GAP-RECRUITMENT-CAREERS-DETAIL-04: the public careers resume upload carries a base64 file of up
  // to 5 MB (~6.7 MB on the wire), above the 1 MB global cap. Lift the cap for THIS ONE exact path
  // only; every other route keeps SEC REM-10's limit. The upstream (hrms-service) enforces the real
  // 5 MB decoded size, type, magic-byte and malware checks and a per-IP rate limit.
  app.route({
    method: "POST",
    url: "/api/v1/careers/resume",
    bodyLimit: CAREERS_RESUME_BODY_LIMIT_BYTES,
    config: { rateLimit: {} },
    handler: proxyHandler,
  });

  // V4-B-03: billing payment-gateway webhooks. Encapsulated so ONLY this sub-tree gets raw-string
  // body parsers (JSON and form-urlencoded, as sent by Razorpay / PayU / CCAvenue); the global JSON
  // parser would otherwise re-serialise the body and break the provider HMAC.
  await app.register(async (webhookScope) => {
    const rawString = (_req: unknown, body: string | Buffer, done: (e: Error | null, b?: unknown) => void) =>
      done(null, body);
    webhookScope.removeContentTypeParser("application/json"); // child-scope copy of the inherited JSON parser
    webhookScope.addContentTypeParser("application/json", { parseAs: "string" }, rawString);
    webhookScope.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, rawString);
    webhookScope.route({
      method: "POST",
      url: `${BILLING_WEBHOOK_PREFIX}/*`,
      config: { rateLimit: {} },
      handler: proxyHandler,
    });
    // DEF-02: BBPS payment callback (exact path) shares this raw-string scope.
    webhookScope.route({
      method: "POST",
      url: BBPS_CALLBACK_PATH,
      config: { rateLimit: {} },
      handler: proxyHandler,
    });
    // DEF-07: tenant plan-upgrade payment confirmation (exact path) shares this raw-string scope.
    webhookScope.route({
      method: "POST",
      url: TENANT_RAZORPAY_WEBHOOK_PATH,
      config: { rateLimit: {} },
      handler: proxyHandler,
    });
    // UAT G2 #28: carrier callbacks share this raw-string scope (Twilio signs the form params).
    webhookScope.route({
      method: "POST",
      url: `${TELEPHONY_WEBHOOK_PREFIX}/*`,
      config: { rateLimit: {} },
      handler: proxyHandler,
    });
  });

  app.route({
    method: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    url: "/api/*",
    // SEC-008: opts into the per-tenant tier registered above (global: false,
    // so no route gets it automatically — @fastify/rate-limit only applies a
    // global:false registration to routes that declare config.rateLimit).
    // The empty object inherits that registration's keyGenerator/max/
    // timeWindow/hook unchanged; this is what makes the tier actually run
    // against real traffic instead of being registered but inert.
    config: { rateLimit: {} },
    handler: proxyHandler,
  });

  // CAP-052: API catalogue is the one persistent store the gateway owns
  // (DB civitas_gateway). Mounted only when DATABASE_URL is configured so the
  // gateway still boots as a pure stateless proxy in DB-less environments.
  if (process.env.DATABASE_URL) {
    const { catalogueRoutes } = await import("./modules/catalogue/routes.js");
    await app.register(catalogueRoutes);
  }

  registerSchemaErrorHandler(app);

  return app;
}
