/**
 * @civitasone/auth
 *
 * Keycloak OIDC / RS256 JWT verification for all services.
 * In tests (NODE_ENV=test or JWT_ALGORITHM=HS256) falls back to a shared HS256 secret
 * so test suites don't need a running Keycloak.
 *
 * Environment variables consumed:
 *   KEYCLOAK_URL     — e.g. http://civitasone-keycloak:8080  (required in prod)
 *   KEYCLOAK_REALM   — e.g. civitasone                       (default: civitasone)
 *   JWT_ALGORITHM    — RS256 | HS256                         (default: RS256)
 *   JWT_SECRET       — shared secret when JWT_ALGORITHM=HS256 (tests only)
 *
 * Token claims expected (set via Keycloak protocol mappers):
 *   sub   — Keycloak user UUID
 *   tid   — tenantId (custom claim via user attribute mapper)
 *   roles — string[] from realm-roles-mapper
 *   sid   — Keycloak session ID
 */

import jwt from "jsonwebtoken";
import jwksRsa from "jwks-rsa";
import { randomUUID as cryptoRandomUUID, createHash as cryptoCreateHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { RequestContext } from "@civitasone/types";

export interface CivitasJwtPayload {
  sub: string;
  tid?: string;
  /** Dev/test tokens may use tenantId instead of tid */
  tenantId?: string;
  roles: string[];
  sid?: string;
  sessionId?: string;
  iat: number;
  exp: number;
  iss?: string;
  /** District org-model claims (EPIC-2) — Keycloak-style snake_case custom
   * claims minted from the caller's active posting. All optional / backward
   * compatible: a token without them yields a context with the fields undefined. */
  office_id?: string;
  position_id?: string;
  dept_code?: string;
  hierarchy_domain?: string;
  jurisdiction_unit_ids?: string[];
  clearance_level?: string;
}

export type { RequestContext };

// ── JWKS client (singleton, cached) ─────────────────────────────────────────

let _jwksClient: jwksRsa.JwksClient | null = null;

function getJwksClient(): jwksRsa.JwksClient {
  if (_jwksClient) return _jwksClient;
  const keycloakUrl = process.env.KEYCLOAK_URL ?? "http://civitasone-keycloak:8080";
  const realm = process.env.KEYCLOAK_REALM ?? "civitasone";
  _jwksClient = jwksRsa({
    jwksUri: `${keycloakUrl}/realms/${realm}/protocol/openid-connect/certs`,
    cache: true,
    cacheMaxEntries: 10,
    cacheMaxAge: 600_000,
    rateLimit: true,
    jwksRequestsPerMinute: 10,
  });
  return _jwksClient;
}

// ── Key resolver for RS256 ───────────────────────────────────────────────────

function getSigningKey(header: jwt.JwtHeader): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!header.kid) return reject(new Error("JWT missing kid header"));
    getJwksClient().getSigningKey(header.kid, (err, key) => {
      if (err) return reject(err);
      resolve(key!.getPublicKey());
    });
  });
}

// ── Core verify ─────────────────────────────────────────────────────────────

/**
 * SEC-1: HS256 (shared-secret) auth is forbidden in production. The dev/test
 * shared development secret was used to forge a super_admin token.
 * In production we verify exclusively against the Keycloak JWKS (RS256); any
 * attempt to run HS256 in prod is a fatal misconfiguration, not a silent fallback.
 *
 * SEC-017: this used to be a DENY-list (`NODE_ENV === "production"`), which
 * means the strict checks below (forbid HS256, require JWT_AUDIENCE) only
 * armed when NODE_ENV was the exact literal string "production" -- staging,
 * UAT, QA, preprod, CI misconfigured without NODE_ENV, or a typo
 * ("productoin") all evaluated isProduction() to false and silently ran with
 * the insecure dev posture, identical to the class of bug SEC-003 fixed for
 * CANDIDATE_JWT_SECRET (see candidate-public-auth-routes.ts's
 * resolveCandSecret()). Every service in this repo runs with the NODE_ENV
 * ecosystem.config.js injects as RUNTIME_NODE_ENV (default "production" --
 * see ecosystem.config.js's IS_PROD, fixed the same way in the same commit),
 * so an unset/mistyped/new-environment-name value here reached this function
 * directly.
 *
 * Fixed as an ALLOW-list: only a process explicitly declared "development"
 * or "test" is exempt from the strict checks; every other value -- unset,
 * "staging", "uat", "qa", "preprod", a typo -- now fails closed exactly
 * like "production" did. This function is the single choke point for every
 * current call site (resolveAlgorithm's HS256 forbid, verifyJwt's audience
 * requirement) AND every future one -- no caller needs to change.
 *
 * V4-E-03: the remaining call sites (context.ts HS256 fallback, toRequestContext
 * tenant-header fallback, plugin.ts HS256 fallback + boot assertion) now use
 * isDevOrTestEnv() below, the same allow-list.
 */
const PROD_FALLBACK_ALLOWED_ENVS = new Set(["development", "test"]);
function isProduction(): boolean {
  return !isDevOrTestEnv();
}

/**
 * V4-E-03: single allow-list predicate for every dev/test-only fallback
 * (x-tenant-id header tenant, HS256 shared-secret tokens, skipped boot
 * assertions). True ONLY for an explicit NODE_ENV of "development" or "test";
 * unset, "staging", "uat", a typo, and "production" all fail closed.
 */
export function isDevOrTestEnv(): boolean {
  return PROD_FALLBACK_ALLOWED_ENVS.has(process.env.NODE_ENV ?? "");
}

/**
 * F2 (UAT bundle 10): explicit production marker. NODE_ENV=development turns on
 * the dev-only fallbacks above (x-tenant-id header tenant for tokens without a
 * `tid`, HS256 shared-secret tokens, skipped boot assertions). That is accepted
 * on UAT, but a production deployment that ends up with NODE_ENV=development
 * (copied env file, wrong RUNTIME_NODE_ENV) would silently run with them.
 * Production deployments set DEPLOY_ENV=production; when they do, the dev/test
 * posture is refused at boot instead of being trusted.
 */
const PRODUCTION_DEPLOY_MARKERS = new Set(["production", "prod"]);

export function isProductionDeployMarked(): boolean {
  return PRODUCTION_DEPLOY_MARKERS.has((process.env.DEPLOY_ENV ?? "").trim().toLowerCase());
}

/**
 * F2 follow-up: true only when verifyJwt itself verifies with the HS256 shared
 * secret (JWT_ALGORITHM=HS256, which resolveAlgorithm forbids outside dev/test).
 * Only then may a tid-less token fall back to the x-tenant-id header.
 */
export function isSharedSecretJwtMode(): boolean {
  return isDevOrTestEnv() && (process.env.JWT_ALGORITHM ?? "RS256") === "HS256";
}

/**
 * N-X8: the ONE predicate deciding whether the client-supplied x-tenant-id
 * header may select the tenant for a token that carries no `tid` claim.
 * Fail-closed by default: NODE_ENV=test (unit/integration harness) is allowed;
 * NODE_ENV=development additionally requires the EXPLICIT opt-in
 * ALLOW_HEADER_TENANT=true. NODE_ENV=development alone (e.g. a non-prod
 * deployment that forgot DEPLOY_ENV=production) no longer trusts the header.
 */
export function isHeaderTenantAllowed(): boolean {
  const env = process.env.NODE_ENV ?? "";
  if (env === "test") return true;
  return env === "development" && (process.env.ALLOW_HEADER_TENANT ?? "").trim().toLowerCase() === "true";
}

/** Throws when NODE_ENV enables the dev/test fallbacks on a deployment marked production. */
export function assertDevPostureNotInProduction(): void {
  if (isDevOrTestEnv() && isProductionDeployMarked()) {
    throw new Error(
      `NODE_ENV=${process.env.NODE_ENV} enables dev/test auth fallbacks but DEPLOY_ENV marks this a production deployment; refusing to start.`,
    );
  }
}

function resolveAlgorithm(): "RS256" | "HS256" {
  const configured = (process.env.JWT_ALGORITHM ?? "RS256") as "RS256" | "HS256";
  if (isProduction() && configured === "HS256") {
    throw new Error(
      "SEC-1: JWT_ALGORITHM=HS256 is forbidden in production. Use RS256/Keycloak.",
    );
  }
  return configured;
}

export async function verifyJwt(token: string): Promise<CivitasJwtPayload> {
  const algorithm = resolveAlgorithm();

  if (algorithm === "HS256") {
    // Reachable only in non-production (resolveAlgorithm throws in prod).
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error("JWT_SECRET required when JWT_ALGORITHM=HS256");
    return jwt.verify(token, secret, { algorithms: ["HS256"] }) as CivitasJwtPayload;
  }

  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || typeof decoded === "string") throw new Error("Invalid JWT structure");

  const publicKey = await getSigningKey(decoded.header);
  const keycloakUrl = process.env.KEYCLOAK_URL ?? "http://civitasone-keycloak:8080";
  const realm = process.env.KEYCLOAK_REALM ?? "civitasone";

  // SAST-004 (CWE-287): validate the token audience on the RS256/prod path
  // (the HS256 dev/test path already validates aud). Prefer JWT_AUDIENCE, then
  // the Keycloak client id. In production an unset audience is a fail-closed
  // misconfiguration; outside production we skip aud validation so local dev
  // and tests that omit the claim are unaffected.
  const audience = process.env.JWT_AUDIENCE ?? process.env.KEYCLOAK_CLIENT_ID;
  if (isProduction() && !audience) {
    throw new Error(
      "SAST-004: JWT_AUDIENCE (or KEYCLOAK_CLIENT_ID) must be set in production to validate token audience.",
    );
  }

  return jwt.verify(token, publicKey, {
    algorithms: ["RS256"],
    issuer: `${keycloakUrl}/realms/${realm}`,
    ...(audience ? { audience } : {}),
  }) as CivitasJwtPayload;
}

// ── Sync verify (HS256 only — used in tests) ────────────────────────────────

export function verifyToken(token: string, secret: string): CivitasJwtPayload {
  // SEC REM-06: validate issuer and audience on the HS256 dev/test path as
  // defense-in-depth. Prevents tokens with wrong iss/aud from being accepted
  // even in non-production environments.
  const issuer  = process.env.HS256_TOKEN_ISSUER  ?? "civitasone-dev";
  const audience = process.env.HS256_TOKEN_AUDIENCE ?? "civitasone";
  return jwt.verify(token, secret, {
    algorithms: ["HS256"],
    issuer,
    audience,
  }) as CivitasJwtPayload;
}

// ── Sign (tests / identity-service bootstrap tokens) ────────────────────────

export function signToken(
  payload: Omit<CivitasJwtPayload, "iat" | "exp">,
  secret: string,
  expiresIn: string | number = "1h"
): string {
  // SEC REM-06: embed the default iss/aud so tokens produced here are accepted
  // by verifyToken (which now validates issuer + audience as defense-in-depth).
  const issuer  = process.env.HS256_TOKEN_ISSUER  ?? "civitasone-dev";
  const audience = process.env.HS256_TOKEN_AUDIENCE ?? "civitasone";
  return jwt.sign(
    { iss: issuer, aud: audience, ...payload },
    secret,
    { algorithm: "HS256", expiresIn } as jwt.SignOptions,
  );
}

// ── Context extraction ───────────────────────────────────────────────────────

export function toRequestContext(
  payload: CivitasJwtPayload,
  correlationId: string,
  headerTenantId?: string,
): RequestContext {
  // SEC-2: for a real JWT the tenant MUST come from the signed token (tid claim).
  // The x-tenant-id header is attacker-controllable; only honour it as a fallback
  // outside production (dev/test tokens that omit tid).
  // F2 follow-up: callers pass headerTenantId ONLY for HS256 shared-secret dev/test
  // tokens (see isSharedSecretJwtMode). An RS256 / Keycloak-verified token without a
  // tid gets NO tenant, even in development: UAT Keycloak has enabled users without
  // the tenantId attribute, and a direct-to-service request with such a real token
  // could otherwise pick any tenant via the header.
  // N-X8: additionally gated on the explicit ALLOW_HEADER_TENANT opt-in (see
  // isHeaderTenantAllowed); without it a tid-less token yields NO tenant ("").
  const trustedHeaderTenant =
    isHeaderTenantAllowed() ? headerTenantId : undefined;
  const tenantId = payload.tid ?? payload.tenantId ?? trustedHeaderTenant ?? "";
  return {
    tenantId,
    actorId: payload.sub,
    actorType: "user",
    roles: payload.roles ?? [],
    correlationId,
    sessionId: payload.sid ?? payload.sessionId ?? "",
    // District org-model claims (EPIC-2) — only set when the token carries them.
    ...(payload.office_id ? { officeId: payload.office_id } : {}),
    ...(payload.position_id ? { positionId: payload.position_id } : {}),
    ...(payload.dept_code ? { deptCode: payload.dept_code } : {}),
    ...(payload.hierarchy_domain ? { hierarchyDomain: payload.hierarchy_domain } : {}),
    ...(payload.jurisdiction_unit_ids ? { jurisdictionUnitIds: payload.jurisdiction_unit_ids } : {}),
    ...(payload.clearance_level ? { clearanceLevel: payload.clearance_level } : {}),
  };
}

/**
 * SEC-015: decode a JWT's claims WITHOUT verifying its signature. This is NOT
 * an authorization check -- never use it to make an access-control decision.
 * It's only safe when the token's provenance is already trusted through a
 * channel OTHER than this decode: e.g. apps/web's OAuth callback route calls
 * this on a token it just obtained directly from Keycloak's own token
 * endpoint (a server-to-server HTTPS call it made itself), purely to read
 * sub/tid/sid so it can populate the body of a subsequent call. That
 * subsequent call is what actually establishes trust: identity-service
 * re-verifies the same bearer token independently (verifyJwt, via
 * authPlugin) before any of these claims are relied on. Returns null if the
 * token is structurally not a JWT.
 */
export function decodeUnverifiedClaims(token: string): CivitasJwtPayload | null {
  const decoded = jwt.decode(token);
  if (!decoded || typeof decoded === "string") return null;
  return decoded as CivitasJwtPayload;
}

// ── RBAC helpers ─────────────────────────────────────────────────────────────

/**
 * EVT-4 (04-T4): derive a stable id from a client idempotency key so a
 * double-submit produces the same messageId/entity id and dedupes at the
 * consumer (`_inbox.processed`). Falls back to a random UUID when no key is set.
 *
 * BUG FIX (accounting-critical #4): this previously hashed the raw
 * client-supplied idempotencyKey ALONE, with no tenant (or other caller)
 * scoping. `_inbox.processed` dedups purely on messageId (no tenant_id
 * column), so two unrelated requests that happened to send the SAME
 * x-idempotency-key value -- most plausibly two DIFFERENT TENANTS, since nothing
 * about the key format ties it to a caller -- collided on the identical derived
 * id/messageId. Whichever request's message the consumer processed second was
 * then silently discarded by markProcessed's ON CONFLICT DO NOTHING no-op path:
 * the HTTP caller still got 202 Accepted with that shared id, but their actual
 * write never happened -- no DB row, no DLQ entry (markProcessed's early
 * `return` never throws), no differentiating log line. Reproduced live:
 * concurrent journal-create calls from two different tenants sharing one
 * x-idempotency-key header left one tenant's journal completely absent from
 * gl.finance_journals while `_inbox.processed` held only a single row for the
 * shared messageId.
 *
 * Mixing tenantId into the hash input (when the caller has one -- every real
 * RequestContext does) confines a given client-supplied key's dedup scope to
 * that tenant, so cross-tenant collisions can no longer happen. Behaviour is
 * unchanged for: a caller with no idempotencyKey (still a fresh random UUID);
 * a caller with no tenantId (falls back to the prior un-namespaced hash --
 * only reachable for the few call sites that build a bespoke, non-
 * RequestContext object, which should pass tenantId explicitly, see
 * gl/commands.ts reverseJournal and treasury/commands.ts publishDisposition);
 * and legitimate same-tenant, same-key double-submit protection (still
 * dedupes to the same id as before, since the tenantId prefix is constant for
 * that tenant).
 */
export function idempotentId(ctx: { idempotencyKey?: string; tenantId?: string }): string {
  if (!ctx.idempotencyKey) return cryptoRandomUUID();
  const scoped = ctx.tenantId ? `${ctx.tenantId}:${ctx.idempotencyKey}` : ctx.idempotencyKey;
  const h = cryptoCreateHash("sha256").update(scoped).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * P0-1 (queue/idempotency): deterministic messageId for a state-change command
 * publish, so a client retry dedupes at the consumer (`_inbox` / command_results
 * keyed on message_id) instead of creating a duplicate that only a DB unique
 * constraint can (noisily) reject. Companion to idempotentId() above.
 *
 * Precedence:
 *   1. explicit client idempotency key (x-idempotency-key) -> idempotentId(ctx)
 *      (tenant-scoped; same key => same id across distinct correlation ids).
 *   2. else a stable hash of (tenant, entity, action, correlationId): a retried
 *      HTTP request reuses its x-correlation-id so it collapses to one effect,
 *      while genuinely distinct operations keep their own correlation id and
 *      stay distinct (not silently swallowed).
 * The ctx param is structural so command contexts that are not a full
 * RequestContext (e.g. parks-service CommandCtx, which carries no
 * idempotencyKey) still get the correlationId fallback.
 */
export function commandMessageId(
  ctx: { idempotencyKey?: string; tenantId?: string; correlationId?: string },
  entity: string,
  action: string,
): string {
  if (ctx.idempotencyKey) return idempotentId(ctx);
  const scoped = `${ctx.tenantId ?? ""}:${entity}:${action}:${ctx.correlationId ?? ""}`;
  const h = cryptoCreateHash("sha256").update(scoped).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function hasAnyRole(ctx: RequestContext, required: string[]): boolean {
  return required.some((r) => ctx.roles.includes(r));
}

export function hasAllRoles(ctx: RequestContext, required: string[]): boolean {
  return required.every((r) => ctx.roles.includes(r));
}

/** Prefer ctx set by authPlugin; fall back for tests without plugin. */
export function contextFromRequest(req: FastifyRequest): RequestContext | null {
  const ctx = (req as FastifyRequest & { ctx?: RequestContext }).ctx;
  if (!ctx || ctx.actorId === "system") return null;
  return ctx;
}
