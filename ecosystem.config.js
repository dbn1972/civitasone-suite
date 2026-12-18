const BASE = "/home/ec2-user/CivitasOne/civitasone-suite";
const REDIS = "redis://localhost:6381";

// PERF-001: every PM2-managed, DB-backed process (130+ today — see
// `node -e` / scripts/ops/lib/fleet-topology.mjs for the live count, not a
// number hardcoded here; that hardcoding is exactly what let this gap
// regress once already) must go through the Connection_Proxy (PgBouncer,
// transaction-mode, :6432) rather than opening its own direct connection to
// Postgres (:5432, exposed on this host as :5435). Direct-per-process pools
// at the old default (max 10, see packages/db/src/pool.ts) demand well over
// a thousand backend connections worst-case fleet-wide against Postgres's
// max_connections=200 — see docs/architecture/CONNECTION-BUDGET.md for the
// full math. DB_HOST is now the PgBouncer listener. The direct-Postgres host
// it used to be ("localhost:5435") is what PgBouncer itself proxies to — see
// the `pgbouncer` service in infra/docker-compose.yml / infra/pgbouncer/
// pgbouncer.ini — no application code should connect there directly anymore.
const DB_HOST = "localhost:6432"; // PgBouncer (was "localhost:5435" — direct Postgres)

// PERF-001: applied to every svc()/worker() env below. DB_VIA_PGBOUNCER=true
// makes packages/db/src/pool.ts's createSqlClient() disable prepared
// statements (`prepare: false` — required under PgBouncer transaction-mode
// pooling, since a server-side prepared statement can outlive the specific
// backend connection it was prepared on) regardless of whether the
// connection string happens to contain ":6432"/"pgbouncer" literally (a
// production DATABASE_URL injected from the secret manager may point at an
// internal DNS name PgBouncer sits behind, e.g. a load balancer, without
// either substring). DB_POOL_MAX=5 caps each process's own client-side pool
// now that PgBouncer — not each process — is doing the real connection
// multiplexing; see docs/architecture/CONNECTION-BUDGET.md for the budget
// this size was chosen against.
const PGBOUNCER_ENV = {
  DB_VIA_PGBOUNCER: "true",
  DB_POOL_MAX: "5",
};

// ── Secrets (SEC-1 / SEC-2) ─────────────────────────────────────────────────
// Secrets are NEVER hardcoded in source control. They are injected at deploy
// time from the host environment / secret manager. In production we fail closed:
// if a required secret is missing the process config refuses to build rather
// than silently falling back to a public dev value.
//
// SEC-017: this used to be a DENY-list (`NODE_ENV === "production"` with an
// unset NODE_ENV defaulting to "production"). That default made an *unset*
// NODE_ENV safe, but anything set to a truthy value other than the literal
// "production" -- "staging", "uat", "qa", "preprod", a typo like
// "productoin" -- still evaluated to false and silently fell through to the
// dev-fallback secret for every one of the 8 secrets this const gates
// (DEVICE_TRUST_SECRET, JWT_SECRET, VISITOR_TENANT_SIGNING_KEY_PEM,
// PII_ENC_KEY, ID_CARD_QR_SECRET, MFA_ENC_KEY, CITIZEN_PII_KEY, CRM_PII_KEY)
// plus dbUrl()/scannerDbUrl()/piiKey(). Identical bug class to SEC-003's
// resolveCandSecret() (services/hrms-service/.../candidate-public-auth-routes.ts),
// fixed there the same way.
//
// Fixed as an ALLOW-list: only NODE_ENV exactly "development" or "test" is
// exempt from the fail-closed/prod posture; every other value -- unset,
// "staging", "uat", "qa", "preprod", a typo -- is treated as requiring real
// secrets. Unset already failed closed under the old code too (its
// `?? "production"` default happened to cover that one case) -- this
// preserves that, while closing the gap for every named non-production
// environment the old literal-string comparison missed. This is the single
// choke point for every current IS_PROD call site in this file AND every
// future one -- no call site needs to change.
const IS_PROD_FALLBACK_ALLOWED_ENVS = new Set(["development", "test"]);
const IS_PROD = !IS_PROD_FALLBACK_ALLOWED_ENVS.has(process.env.NODE_ENV ?? "");

function requireSecret(name) {
  const v = process.env[name];
  if (IS_PROD && (!v || v.length === 0)) {
    throw new Error(
      `[ecosystem] ${name} is required in production. ` +
        `Inject it from the secret manager (do not hardcode). Refusing to start.`,
    );
  }
  return v ?? "";
}

// ── Database credentials (SEC-1 / SEC-2) ────────────────────────────────────
// In production the DB connection string is injected from the secret manager,
// NEVER derived from a dev password pattern. We accept either:
//   • DATABASE_URL_<SVC>   e.g. DATABASE_URL_HRMS  (per-service override), or
//   • a single injected DATABASE_URL on the process env.
// Outside production (dev/test/CI) we fall back to the historical derived
// `_dev_pw` connection string so local workflows are unchanged.
// In production, if neither injected secret is present we fail closed (throw),
// mirroring requireSecret() — we never emit a derived dev password in prod.
function dbUrl(dbUser, dbName) {
  if (!dbUser) return undefined;

  const svcKey = dbUser.replace(/_svc$/, "").toUpperCase(); // identity_svc → IDENTITY
  const perService = process.env[`DATABASE_URL_${svcKey}`];
  const injected = perService ?? process.env.DATABASE_URL;

  if (IS_PROD) {
    if (injected && injected.length > 0) return injected;
    throw new Error(
      `[ecosystem] DATABASE_URL_${svcKey} (or DATABASE_URL) is required in production. ` +
        `Inject the DB connection string from the secret manager (do not derive dev passwords). ` +
        `Refusing to start.`,
    );
  }

  // dev/test/CI: prefer an explicit injected URL if provided, else derive the
  // historical dev-password connection string.
  if (injected && injected.length > 0) return injected;
  return `postgres://${dbUser}:${dbUser.replace("_svc", "_dev_pw")}@${DB_HOST}/${dbName}`;
}

// RS256/Keycloak only in production. HS256 shared-secret auth is forbidden in
// prod by packages/auth (resolveAlgorithm throws); JWT_SECRET is intentionally
// NOT set on production processes so the HS256 fallback path is unreachable.
// This RS256 default is also what non-production/UAT hosts should run unless
// the WHOLE host has been deliberately switched to the dev-login path below
// (RUNTIME_NODE_ENV non-production + JWT_SECRET set) — never override it to
// HS256 for one service just because another already-running service has it
// set that way; verify against Keycloak's own JWKS instead (see
// docs/runbooks/launch-undeployed-services.md §3b, corrected 2026-09-22 after
// exactly that reasoning produced a fleet-wide HS256/RS256 mismatch).
const JWT_ALGORITHM = process.env.JWT_ALGORITHM ?? "RS256";
// UAT/validation knob: runtime NODE_ENV the services see. Defaults to
// "production" so prod posture is unchanged unless RUNTIME_NODE_ENV is set.
// Setting it to a non-production value (with JWT_ALGORITHM=HS256) enables the
// dev-login HS256 path for end-to-end golden-path validation.
const RUNTIME_NODE_ENV = process.env.RUNTIME_NODE_ENV ?? "production";
const KEYCLOAK_URL = process.env.KEYCLOAK_URL ?? "https://civitasone.65-2-205-201.nip.io/auth";
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM ?? "civitasone";
// BUG (payroll-critical): this used to be a bare requireSecret() call, which
// (like DEVICE_TRUST_SECRET/JWT_SECRET below) only THROWS when unset in
// production -- outside production it silently returned "" with no fallback,
// unlike its two siblings just below which both derive a stable dev value.
// Confirmed live: every service PM2 launched on this host (payroll, payroll-
// worker, hrms, hrms-worker, ...) had INTERNAL_SERVICE_SECRET="" in its actual
// process env, so payroll-worker's internal calls to hrms-service always sent
// x-service-secret:"" -- and hrms-service's resolveServiceContextInner
// unconditionally rejects an empty configured secret before ever comparing
// the header (packages/auth/src/context.ts), so EVERY internal call 401'd,
// not just ones racing a concurrent duplicate run. Falls back to the same
// literal scripts/dev/start-stack.sh already uses
// (INTERNAL_SERVICE_SECRET:-civitasone-internal-dev-secret) so a mixed
// PM2/bash-script dev environment gets a matching secret on both sides.
const INTERNAL_SERVICE_SECRET = IS_PROD
  ? requireSecret("INTERNAL_SERVICE_SECRET")
  : (process.env.INTERNAL_SERVICE_SECRET ?? "civitasone-internal-dev-secret");
// SEC-3 device trust: identity mints/validates device trust tokens with this.
// Fail-closed in prod (no insecure default); dev/test gets a stable dev value.
const DEVICE_TRUST_SECRET = IS_PROD
  ? requireSecret("DEVICE_TRUST_SECRET")
  : (process.env.DEVICE_TRUST_SECRET ?? "civitasone-device-trust-dev-secret");
// Only honoured outside production (tests/dev). Empty in prod.
const JWT_SECRET = IS_PROD ? undefined : (process.env.JWT_SECRET ?? "civitasone-dev-secret");

// visit-request approval (the system-originated pass-generate cascade in
// modules/visit-request/consumer.ts#tenantSigningKeyPem, NOT the
// caller-supplied digital-pass/routes.ts call sites) signs the pass QR
// with this service-level RSA key. It was never wired into this file at
// all, for either svc("visitor") or worker("visitor") — confirmed live
// 2026-08-27: approving a visit request queued cleanly (202) but the
// worker's post-commit pass-generate step threw
// "VISITOR_TENANT_SIGNING_KEY_PEM is not configured" on every attempt, so
// no deployment started from this file could ever complete that cascade.
// Only the worker process calls tenantSigningKeyPem() — wired into
// worker("visitor") below, not svc("visitor"). Fail-closed in prod (no
// insecure default); dev/test gets a stable generated-for-this-repo
// RSA-2048 key (not used anywhere else, safe to keep in source).
const VISITOR_TENANT_SIGNING_KEY_PEM = IS_PROD
  ? requireSecret("VISITOR_TENANT_SIGNING_KEY_PEM")
  : (process.env.VISITOR_TENANT_SIGNING_KEY_PEM ?? `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQChgFyoBZkpVFCv
T9CNY0O6C3SbSofZGu4acnGo6WyRRJfUHokWS2vgnQBeXv1bHeUU0zFVRD/VOsnX
z00zhKoPKkLBzY/dEedIvLFT0Ho5hpCUtYeTI2DQtRcU+JBIgGjj3dsogQU180Dr
SD/VMp5Cr+5G4qj5I7o0Mpd1GIko0lJ4CDAihzfZqOODudTwKaxlC8gBBwU6gl/e
N0LNovbcy6dOq6WSx3Fr4gXFfEAD9ZntLhvEzoSWRwZ6q7rXhfcmHMO7N4Yv/UUG
8cTF4fAgEjTrW7SNUfJN+CVl1CL1VrDBOZpbG6iZdUWpmMYYxkXgcfTNXdYaG8NU
+CkN43W1AgMBAAECggEARNKGqbN5CXu8xnikzxu2CNpI3sRsD8DCJtMOTITslxs7
+FDq6m1Jk3ZUaeLg5Ktgq/cz1ro22Y8r5KOaqpGmRsAjoqMO4451mTGP/7+f1lPZ
2QViuPkikM4a//zMv5i5GiG4+xHAPrVivOEVEq13c8O1Ls/4YfMvrn7AvE2wZYxN
0s5vxsmXXE9xcuKpfmD3ZEHJAsAZsNPNqjQ3xWijB7fhPskJCTt4MmbX97xSAvUw
AmR2D0wtAKHkvz/pWz7bMgvXRcdb2bBbrP5HhKHh8jxoH4z2SY/s4ZQdhJ3CsQCy
ycnX2HwRKuLKdMKtrrlYnfaEDuuzP/v+KxOG8SQgIQKBgQDUQz1VjEBZbUH6QcaN
gk4Sa7c1/v2l8r2UNAGm+0DqX30RKJaRi57RyVw83mZn3g2cB/k7jKr3dYWYFTUP
dPWggunHBr5L+AdxJWTbwLwWL3qGVbIGATOZcfOTmNB+nvmz5ol7Nl4WaPNLa3Be
oIwZ886Zaxknz09RqHqBNTSMrwKBgQDCx31RoR4KS3y2DQppXz4IXPoaur+PYJPl
tz7ByuZC5eybXhYuCjKCnXi1xrT1Ht+tme1yaF7WRMV9DVmNJL5U3oh6vzFGPD+M
xhtHTDFzYn3GPAFVK3vuqWj38d6wcsjlldxTVYsamHSVDK91UQD6puhqqQkK4EFH
Jmzq5uGk2wKBgQDReIW3vc/nMJZSxMSP887eCOTl6X0hXnrOHcCfrAY1BQTkgPyO
J44VE7Tt8MB4sj8WAxxnMvupd5XeLteNKGwZ+feAzNvRFrUpaLCu2PYEotg0Z69m
k5r7S+QHfWAMBREBA3obWNzjGrE2dZGQILoCBoOVDYbmrYRmXnB+wCXaywKBgFp7
KS/+VGIb5vb639dLMxnXdydrkQkdqBaSJUkI5CY3gM47yrngas5aMHTgtbcYfHe8
hZ0b9tI6aDNLPEpgwznRljzPDCjAXBUdAhcAwggDvMGVpljWNmALuoNTjEsTR1e/
YfYkStYz9BQ5LFinJHlLh7PkihrPSgOvSfFlB3T5AoGAJrbcXAEkZ2Doihd5feBo
suVkXESdRMKJuD0fGy1TMnrkGvZ2/bEfS1S+EBVg3BbiBZmSgL81HeyGdGExbMG3
lAUCZOnu8SGRABd8kJsEDWy6DcHWTqAuTSDflJdKm+gCqt8O2YiPZowOyPRxCMW2
pthCQsCWknmFVyjDWGco5Yw=
-----END PRIVATE KEY-----`);

const AUTH_ENV = {
  JWT_ALGORITHM,
  // N-X8: header-tenant selection for tid-less HS256 dev tokens is opt-in only;
  // passed through from the operator env, never defaulted on.
  ...(process.env.ALLOW_HEADER_TENANT ? { ALLOW_HEADER_TENANT: process.env.ALLOW_HEADER_TENANT } : {}),
  KEYCLOAK_URL,
  KEYCLOAK_REALM,
  DEVICE_TRUST_SECRET,
  JWT_AUDIENCE: process.env.JWT_AUDIENCE ?? "account",
  NODE_EXTRA_CA_CERTS: "/etc/certs/keycloak-ca.pem",
  // /etc/certs/keycloak-ca.pem's fingerprint matches the live server cert
  // exactly (verified 2026-08-20), so NODE_EXTRA_CA_CERTS alone establishes
  // trust in the CA — but the cert's CN/SAN is the bare IP (65.2.205.201),
  // while every service connects via the KC_HOSTNAME
  // (civitasone.65-2-205-201.nip.io). That's a hostname-verification
  // mismatch, which CA trust does not fix — confirmed by reproducing the
  // JWKS fetch in isolation: NODE_EXTRA_CA_CERTS alone still fails with
  // "Hostname/IP does not match certificate's altnames". This additional
  // var is the same workaround already running (ad-hoc, un-persisted) on
  // hrms/crm/payroll/gateway; adding it here makes it apply consistently
  // and survive restarts, instead of silently vanishing whenever a
  // service happens to restart without it (as finance/works currently
  // do). This is NOT the correct long-term fix — the certificate itself
  // needs a SAN entry for the nip.io hostname (or the app needs to
  // address Keycloak by the bare IP everywhere). Tracked, not silently
  // left as a permanent workaround.
  NODE_TLS_REJECT_UNAUTHORIZED: process.env.NODE_TLS_REJECT_UNAUTHORIZED ?? "0",
  ...(JWT_SECRET ? { JWT_SECRET } : {}),
};

const LOG_DIR = "/var/log/civitasone";
const AWS_ENV = {
  QUEUE_DRIVER: "sqs",
  AWS_ENDPOINT_URL: process.env.AWS_ENDPOINT_URL ?? "http://localhost:4566",
  AWS_DEFAULT_REGION: process.env.AWS_DEFAULT_REGION ?? "ap-south-1",
  AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID ?? "test",
  AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY ?? "test",
  // Shared LocalStack: shorter long-poll frees sockets for outbox SendMessage.
  // Production AWS can override / unset (code default remains 20).
  SQS_WAIT_TIME_SECONDS: process.env.SQS_WAIT_TIME_SECONDS ?? "2",
  SQS_MAX_SOCKETS: process.env.SQS_MAX_SOCKETS ?? "512",
};

// -- PII at-rest encryption key (DPDP) ---------------------------------------
// hrms-service encrypts sensitive PII (pan / aadhaar / bank) at the app layer
// with AES-256-GCM. The 32-byte key is derived from this secret. Read from the
// env if injected by the secret manager, else from a stable on-host key file so
// the key survives restarts and is identical for the hrms svc + worker.
const PII_ENC_KEY = (() => {
  if (process.env.PII_ENC_KEY && process.env.PII_ENC_KEY.length >= 16) return process.env.PII_ENC_KEY;
  try {
    const fs = require("fs");
    const p = require("path").join(process.env.HOME || "/home/ec2-user", ".civitasone-hrms-pii-key");
    const v = fs.readFileSync(p, "utf8").trim();
    if (v.length >= 16) return v;
  } catch (e) { /* fall through */ }
  if (IS_PROD) throw new Error("[ecosystem] PII_ENC_KEY required for hrms-service (inject from secret manager or provision the host key file). Refusing to start.");
  return "civitasone-hrms-pii-dev-key-not-for-prod";
})();

// -- ID-card QR HMAC secret (SEC, anti-forgery) -------------------------------
// hrms-service signs/verifies ID-card QR codes with this HMAC-SHA256 key
// (modules/id-cards/routes.ts, #903). Previously this var was never wired
// into any deploy config at all -- the app silently ran on the source-visible
// hardcoded fallback in routes.ts with no way to override it in production.
// Same injection contract as DEVICE_TRUST_SECRET: env var from the secret
// manager in production, fail closed if missing; a fixed non-secret dev value
// outside production. routes.ts itself also fails closed in prod as defense
// in depth, in case that module is ever started outside this file.
const ID_CARD_QR_SECRET = IS_PROD
  ? requireSecret("ID_CARD_QR_SECRET")
  : (process.env.ID_CARD_QR_SECRET ?? "civitasone-id-card-hmac-secret-change-in-prod");

// -- Candidate portal token secret (SEC-003, anti-forgery) -------------------
// hrms-service signs/verifies public careers-portal cand_tokens with this
// HMAC-SHA256 key (modules/recruitment/candidate-public-auth-routes.ts).
// Previously this var was never wired into any deploy config at all -- the
// app silently ran on the source-visible hardcoded fallback in routes.ts, in
// EVERY environment including production, with no way to override it. Same
// injection contract as ID_CARD_QR_SECRET/DEVICE_TRUST_SECRET: env var from
// the secret manager in production, fail closed if missing; a fixed
// non-secret dev value outside production. The dev/non-prod fallback below
// is a NEW literal (not the historic "dev-cand-secret-not-for-production"
// that shipped source-visible on the public repo) -- see SEC-003's PR for
// why: rotating the fallback string itself is the simplest way to make sure
// no cand_token ever forged (or legitimately issued) against the old,
// compromised secret keeps verifying once this deploys, in any environment
// that had been silently running on it. routes.ts itself also fails closed
// in prod as defense in depth, in case that module is ever started outside
// this file.
const CANDIDATE_JWT_SECRET = IS_PROD
  ? requireSecret("CANDIDATE_JWT_SECRET")
  : (process.env.CANDIDATE_JWT_SECRET ?? "civitasone-careers-portal-cand-token-dev-secret-2026-09-08");

// -- MFA at-rest encryption key (P0-3) ----------------------------------------
// identity-service stores TOTP secrets AES-256-GCM-encrypted at rest. The
// 32-byte key is derived from this secret. Same injection contract as
// PII_ENC_KEY: env -> on-host key file -> dev fallback; fail closed in prod.
const MFA_ENC_KEY = (() => {
  if (process.env.MFA_ENC_KEY && process.env.MFA_ENC_KEY.length >= 16) return process.env.MFA_ENC_KEY;
  try {
    const fs = require("fs");
    const p = require("path").join(process.env.HOME || "/home/ec2-user", ".civitasone-identity-mfa-key");
    const v = fs.readFileSync(p, "utf8").trim();
    if (v.length >= 16) return v;
  } catch (e) { /* fall through */ }
  if (IS_PROD) throw new Error("[ecosystem] MFA_ENC_KEY required for identity-service (inject from secret manager or provision the host key file). Refusing to start.");
  return "civitasone-identity-mfa-dev-key-not-for-prod";
})();

// -- Citizen PII at-rest encryption key (P0-1, DPDP) --------------------------
// citizen-service encrypts portal.citizen_profiles PII (email / mobile /
// digilocker_token / address) AES-256-GCM at rest. The 32-byte key is derived
// from this secret. Same injection contract as PII_ENC_KEY / MFA_ENC_KEY:
// env -> on-host key file -> dev fallback; fail closed in prod. NO secret literal.
const CITIZEN_PII_KEY = (() => {
  if (process.env.CITIZEN_PII_KEY && process.env.CITIZEN_PII_KEY.length >= 16) return process.env.CITIZEN_PII_KEY;
  try {
    const fs = require("fs");
    const p = require("path").join(process.env.HOME || "/home/ec2-user", ".civitasone-citizen-pii-key");
    const v = fs.readFileSync(p, "utf8").trim();
    if (v.length >= 16) return v;
  } catch (e) { /* fall through */ }
  if (IS_PROD) throw new Error("[ecosystem] CITIZEN_PII_KEY required for citizen-service (inject from secret manager or provision the host key file). Refusing to start.");
  return "civitasone-citizen-pii-dev-key-not-for-prod";
})();

// -- CRM PII at-rest encryption key (P1-2 / DPDP) -----------------------------
// crm-service encrypts contact email/phone AES-256-GCM at rest. Same injection
// contract as PII_ENC_KEY: env -> on-host key file -> dev fallback; fail closed
// in prod. NO secret literal in the prod path.
const CRM_PII_KEY = (() => {
  if (process.env.CRM_PII_KEY && process.env.CRM_PII_KEY.length >= 16) return process.env.CRM_PII_KEY;
  try {
    const fs = require("fs");
    const p = require("path").join(process.env.HOME || "/home/ec2-user", ".civitasone-crm-pii-key");
    const v = fs.readFileSync(p, "utf8").trim();
    if (v.length >= 16) return v;
  } catch (e) { /* fall through */ }
  if (IS_PROD) throw new Error("[ecosystem] CRM_PII_KEY required for crm-service (inject from secret manager or provision the host key file). Refusing to start.");
  return "civitasone-crm-pii-dev-key-not-for-prod";
})();


// -- Per-service PII at-rest key resolver (DPDP) ------------------------------
// Factory for the same injection contract used by CITIZEN_PII_KEY / CRM_PII_KEY
// above: env -> on-host key file -> dev fallback, fail closed in production.
// NO secret literal on the prod path.
//
// Added for court / meeting / visitor, which each fail closed on startup without
// their key. Boot-probed 2026-07-27: all three refused to start with
// "<SVC>_PII_KEY is required (>=16 chars) for at-rest PII encryption" — correct
// behaviour, but it left them undeployable because the ecosystem never supplied
// the key.
function piiKey(envName, fileSlug, serviceName) {
  const fromEnv = process.env[envName];
  if (fromEnv && fromEnv.length >= 16) return fromEnv;
  try {
    const fs = require("fs");
    const p = require("path").join(
      process.env.HOME || "/home/ec2-user",
      `.civitasone-${fileSlug}-pii-key`,
    );
    const v = fs.readFileSync(p, "utf8").trim();
    if (v.length >= 16) return v;
  } catch (e) { /* fall through */ }
  if (IS_PROD) {
    throw new Error(
      `[ecosystem] ${envName} required for ${serviceName} ` +
        `(inject from secret manager or provision the host key file). Refusing to start.`,
    );
  }
  return `civitasone-${fileSlug}-pii-dev-key-not-for-prod`;
}


// admin-service seals tenant integration secrets (eSign / DSC / bank API) with the
// fleet's PII envelope: PII_ENC_KEY from env -> on-host ~/.civitasone-admin-pii-key ->
// dev fallback. Unlike the services that refuse to boot, admin-service must keep serving
// every other route when the key is absent in production: it then simply has no key and
// secret writes answer 503 ENCRYPTION_UNAVAILABLE (fail closed), nothing is stored.
const ADMIN_PII_ENV = (() => {
  try {
    return { PII_ENC_KEY: piiKey("ADMIN_PII_KEY", "admin", "admin-service") };
  } catch (e) {
    return {};
  }
})();

// Scanner (BYPASSRLS) DSNs for court/visitor outbox relay + maintenance scans.
// Must be distinct from the service DATABASE_URL in production — FORCE RLS on
// _outbox.messages would otherwise starve startRelay/startOutboxPurge.
function scannerDbUrl(scannerUser, dbName, envName) {
  const injected = process.env[envName];
  if (IS_PROD) {
    if (injected && injected.length > 0) return injected;
    throw new Error(
      `[ecosystem] ${envName} is required in production for ${scannerUser}. ` +
        `Inject the BYPASSRLS scanner DSN from the secret manager. Refusing to start.`,
    );
  }
  if (injected && injected.length > 0) return injected;
  return `postgres://${scannerUser}:${scannerUser}_dev_pw@${DB_HOST}/${dbName}`;
}

// FQ12-SEC (UAT items #69-#72): identity-service discovers an API key's tenant
// from the presented secret via the identity_scanner BYPASSRLS role
// (migrations 0020/0023, shared/scanner-db.ts). That DSN was never wired, so
// scanner-db.ts fell back to the NOBYPASSRLS identity_svc DATABASE_URL and
// FORCE RLS hid every row: POST /identity/api-keys/verify answered
// "unknown key" for every live key, and the worker's session-reaper /
// break-glass sweeps silently no-op'd. Same contract as every other
// scannerDbUrl() call site: production refuses to start without an injected
// IDENTITY_SCANNER_DATABASE_URL (a silent fallback reproduces the defect).
const IDENTITY_SCANNER_ENV = {
  IDENTITY_SCANNER_DATABASE_URL: scannerDbUrl("identity_scanner", "civitas_identity", "IDENTITY_SCANNER_DATABASE_URL"),
};

const COURT_PII_KEY = piiKey("COURT_PII_KEY", "court", "court-service");
// UAT F65: court DSC chain-of-trust config, read by court-service's
// dsc-provider.ts in BOTH the court API and the court worker (the API and the
// issue consumer both verify DSCs). Production court refuses to start without
// COURT_DSC_TRUST_STORE_PEM (concatenated PEM of the trusted CCA/CA roots), so
// it must be exported in the launching shell from the secret manager.
// Passed through ONLY when set: an unset var stays UNSET (never ""), so
// non-production (UAT, NODE_ENV=development) semantics are unchanged. No
// ecosystem-level throw here — the court service itself fails fast, which
// keeps a missing court PEM from blocking every other app in this file.
const COURT_DSC_ENV = Object.fromEntries(
  ["COURT_DSC_TRUST_STORE_PEM", "COURT_DSC_REQUIRE_CHAIN_TRUST"]
    .filter((k) => process.env[k] !== undefined)
    .map((k) => [k, process.env[k]]),
);
// UAT F84: document-worker's cross-tenant bulk-scan discovery (dispatcher, lease
// sweeper, upload expiry, retention) reads through the dedicated BYPASSRLS
// document_scanner role (document-service 0007, shared/scanner-db.ts). document_svc
// is NOBYPASSRLS (admin-service 0058), so a fallback to DATABASE_URL sees zero
// bulk_scan rows. Production document-worker refuses to start without this DSN
// (scanner-url.ts). Passed through ONLY when set, like COURT_DSC_ENV: an unset var
// stays UNSET (never ""), and no ecosystem-level throw, so a missing document DSN
// never blocks the other apps. Only the worker opens the scanner pool.
const DOCUMENT_SCANNER_ENV = Object.fromEntries(
  ["DOCUMENT_SCANNER_DATABASE_URL"]
    .filter((k) => process.env[k] !== undefined)
    .map((k) => [k, process.env[k]]),
);
const MEETING_PII_KEY = piiKey("MEETING_PII_KEY", "meeting", "meeting-service");
const VISITOR_PII_KEY = piiKey("VISITOR_PII_KEY", "visitor", "visitor-service");
// procurement-service's app-layer PII crypto (src/shared/pii-crypto.ts) reads
// the generic `PII_ENC_KEY` env var name (same contract as hrms-service), NOT
// a `PROCUREMENT_PII_KEY`-named var — but it still needs its OWN distinct key
// material rather than reusing HRMS's. Generate a procurement-specific secret
// via the same piiKey() factory (own env-var name + host key-file slug for
// injection), then plumb its VALUE into the `PII_ENC_KEY` env key both
// svc("procurement") and worker("procurement") actually read.
//
// Boot-probed 2026-08-02: procurement-service and procurement-worker were
// missing PII_ENC_KEY entirely (unlike hrms, the only other service reading
// this exact var), so every boot threw "PII_ENC_KEY is required and must be
// at least 16 characters" (src/shared/validate-env.ts) and pm2 autorestart
// looped both processes (117 restarts observed). Wiring it below stops the loop.
const PROCUREMENT_PII_KEY = piiKey("PROCUREMENT_PII_KEY", "procurement", "procurement-service");

// finance-service's app-layer PII crypto (src/shared/pii-crypto.ts) also reads
// the generic `PII_ENC_KEY` env var name (same contract as hrms/procurement),
// and was missing it entirely below — unlike hrms/procurement/citizen/crm,
// finance never got a *_PII_KEY entry wired in. readMasterSecret() throws
// synchronously the moment any PII field is touched (encryptedText columns:
// vendor pan/bank details, bank-account master), so every POST /vendors and
// every masters/bank-routes.ts call 500s. Same fix shape as PROCUREMENT_PII_KEY
// above: own env-var name + host key-file slug via the shared piiKey()
// factory (fail-closed in prod via IS_PROD, stable dev fallback otherwise),
// plumbed into the generic `PII_ENC_KEY` env key both svc("finance") and
// worker("finance") actually read.
const FINANCE_PII_KEY = piiKey("FINANCE_PII_KEY", "finance", "finance-service");

// payroll-service's pii-crypto (src/shared/pii-crypto.ts) reads the generic
// `PII_ENC_KEY` too and was never wired: every encryptedText write (pensioner
// PII, sponsor/statutory config) and every DSC-config upload threw "PII_ENC_KEY
// is required". The DSC passphrase / keystore are sealed with this key in the
// route handler (never plaintext on the queue) and opened only at signing time.
// Same shape as FINANCE_PII_KEY: own env name + host key file, fail closed in
// prod. Rotating it requires PII_ENC_KEYRING to keep old ciphertext readable.
const PAYROLL_PII_KEY = piiKey("PAYROLL_PII_KEY", "payroll", "payroll-service");

// vendor-service seals street-vendor Aadhaar (DEF-10) with the fleet enc:v2 envelope,
// read from the generic PII_ENC_KEY. A missing key must not stop the ecosystem loading:
// POST /v1/vendor/registrations then answers 503 ENCRYPTION_UNAVAILABLE (fail closed).
const VENDOR_PII_ENV = (() => {
  try {
    return { PII_ENC_KEY: piiKey("VENDOR_PII_KEY", "vendor", "vendor-service") };
  } catch (e) {
    return {};
  }
})();

// DEF-11: the seven municipal services (market, animal, crematorium, event, roadcut, shop,
// trade) seal citizen name / phone / Aadhaar at rest with the fleet enc:v2 envelope
// (@civitasone/pii-crypto), read from the generic `PII_ENC_KEY`. They share ONE municipal key,
// MUNICIPAL_PII_KEY (env -> ~/.civitasone-municipal-pii-key -> dev fallback). Like
// VENDOR_PII_ENV / REFUND_PII_ENV a missing key must NOT stop the whole ecosystem loading, but
// each municipal service then FAILS CLOSED at boot (assertPiiKeyConfigured) rather than ever
// storing cleartext. The SAME key must be exported when running
// scripts/ops/backfill-municipal-pii.mjs to seal legacy rows; rotating it needs PII_ENC_KEYRING.
const MUNICIPAL_PII_ENV = (() => {
  try {
    return { PII_ENC_KEY: piiKey("MUNICIPAL_PII_KEY", "municipal", "the municipal services") };
  } catch (e) {
    return {};
  }
})();

// refund-service seals the disbursement bank account number (UAT g3 #6) with the
// fleet PII envelope, read from the generic `PII_ENC_KEY`. Like ADMIN_PII_ENV, a
// missing key must NOT stop the whole ecosystem loading: refund-service then has
// no key and POST /v1/refund/disbursements answers 503 ENCRYPTION_UNAVAILABLE
// (fail closed, nothing stored in cleartext). Provision REFUND_PII_KEY or
// ~/.civitasone-refund-pii-key to enable disbursements.
const REFUND_PII_ENV = (() => {
  try {
    return { PII_ENC_KEY: piiKey("REFUND_PII_KEY", "refund", "refund-service") };
  } catch (e) {
    return {};
  }
})();

// works-service (shared/pii-crypto.ts, contractor PAN / DPDP) reads the generic `PII_ENC_KEY` and
// worker.ts calls assertPiiKeyConfigured() at boot. Neither svc("works") nor worker("works") supplied it,
// so works-worker crash-looped, never subscribed, and every works CQRS write was accepted (202)
// but never applied (UAT DB sweep 2026-10-28: 73 write routes blocked). Same shape as PROCUREMENT_PII_KEY.
const WORKS_PII_KEY = piiKey("WORKS_PII_KEY", "works", "works-service");

// NOTE on inspection-service: it validates a required-env allowlist at boot
// (DATABASE_URL, QUEUE_DRIVER, S3_BUCKET_NAME, HRMS_SERVICE_URL — see its
// app.ts). All four are ALREADY supplied by its svc()/worker() entries below.
// The 2026-07-27 boot probe that reported it failing was run with a hand-built
// env missing S3_BUCKET_NAME/HRMS_SERVICE_URL — a defect in the probe, not in
// this config. No change needed here.

// REL-012: opt-in PM2 graceful-lifecycle flags for pm2 reload / rollback.
// wait_ready + listen_timeout make PM2 hold a (re)started process out of
// traffic rotation until it sends the 'ready' IPC message (see
// packages/observability/src/lifecycle.ts's signalReady(), called from the
// service's src/index.ts / src/worker.ts once it is actually able to do its
// job) or listen_timeout elapses, whichever is first. kill_timeout is the
// SIGTERM grace period before PM2 escalates to SIGKILL, giving
// registerGracefulShutdown()'s in-flight-request drain time to finish before
// the process is torn down.
//
// Deliberately opt-in per svc()/worker() call (pass { graceful: true } as
// the last argument), not a blanket default: setting wait_ready:true on a
// process whose code never calls signalReady() makes PM2 wait out the full
// listen_timeout on every start/reload before declaring that process failed
// -- pure downside, no upside, for any service not yet wired up. Rolled out
// so far to finance (svc + worker) and court (svc) as the representative
// subset validated for REL-012; extending it fleet-wide means adding the
// signalReady()/registerGracefulShutdown() call to each remaining service's
// entrypoint first (see docs/ENTERPRISE-GAP-REPORT-2026-09-07.md REL-012).
const GRACEFUL_LIFECYCLE = {
  wait_ready: true,
  // ms PM2 waits for the 'ready' IPC message after a (re)start before it
  // gives up and treats that start as failed.
  listen_timeout: 15000,
  // ms grace period after SIGTERM before PM2 sends SIGKILL. Kept above
  // registerGracefulShutdown()'s default forceExitMs (8000ms) so a healthy
  // process's own clean exit(0)/exit(1) wins the race against being killed.
  kill_timeout: 10000,
};

// H1: a municipal service whose required PII key is absent throws PiiKeyMissingError at boot and
// exits non-zero (node exits 1 on the rejected top-level await / module-eval throw). PM2's default
// min_uptime is 1s, so a boot that dies after ~1s is counted STABLE and restarted forever (restart
// counter climbing, status flapping online/launching) -- masked, never failed. A min_uptime well
// above the crash-at-boot time makes each such death an *unstable* restart, so max_restarts is
// honoured and PM2 stops retrying instead of crash-looping. Healthy processes live far longer
// than this and are unaffected. Opt-in via opts.failLoud (the municipal PII services).
const FAIL_LOUD_BOOT = { min_uptime: 10000 };

function svc(name, port, dbUser, dbName, extra = {}, opts = {}) {
  return {
    name,
    script: "dist/index.js",
    cwd: `${BASE}/services/${name}-service`,
    log_file: `${LOG_DIR}/${name}.log`,
    error_file: `${LOG_DIR}/${name}-error.log`,
    merge_logs: true,
    restart_delay: 3000,
    max_restarts: 10,
    ...(opts.graceful ? GRACEFUL_LIFECYCLE : {}),
    ...(opts.failLoud ? FAIL_LOUD_BOOT : {}),
    env: {
      // OBS-ATTR: unify service identity with the queue bus (bus.ts derives
      // `services/<name>-service` from pm_exec_path when SERVICE_NAME is unset);
      // setting it to the SAME value is a no-op for queue names (perServiceQueueName)
      // but gives the outbox relay health alarm a real service label instead of "service".
      SERVICE_NAME: `${name}-service`,
      NODE_ENV: RUNTIME_NODE_ENV,
      PORT: port,
      ...AUTH_ENV,
      INTERNAL_SERVICE_SECRET,
      REDIS_URL: REDIS,
      BIND_HOST: "127.0.0.1",
      ...AWS_ENV,
      ...(dbUser ? { DATABASE_URL: dbUrl(dbUser, dbName), ...PGBOUNCER_ENV } : {}),
      ...extra,
    },
  };
}

function worker(name, dbUser, dbName, extra = {}, scriptFile = "dist/worker.js", opts = {}) {
  return {
    name: `${name}-worker`,
    // Court: dist/worker.js only exports startWorker(); dist/worker-main.js boots it.
    script: scriptFile,
    cwd: `${BASE}/services/${name}-service`,
    log_file: `${LOG_DIR}/${name}-worker.log`,
    error_file: `${LOG_DIR}/${name}-worker-error.log`,
    merge_logs: true,
    restart_delay: 3000,
    max_restarts: 10,
    ...(opts.graceful ? GRACEFUL_LIFECYCLE : {}),
    ...(opts.failLoud ? FAIL_LOUD_BOOT : {}),
    env: {
      // OBS-ATTR: same service id as the app + the queue bus path-derivation
      // (`<name>-service`), so the relay health alarm attributes drift to the
      // service, and app/worker stay on the same per-service queues.
      SERVICE_NAME: `${name}-service`,
      NODE_ENV: RUNTIME_NODE_ENV,
      ...AUTH_ENV,
      INTERNAL_SERVICE_SECRET,
      REDIS_URL: REDIS,
      BIND_HOST: "127.0.0.1",
      ...AWS_ENV,
      DATABASE_URL: dbUrl(dbUser, dbName),
      ...PGBOUNCER_ENV,
      ...extra,
    },
  };
}

module.exports = {
  apps: [
    // ── Core platform ──────────────────────────────────────────────────────────
    svc("identity",     3001, "identity_svc",     "civitas_identity", { MFA_ENC_KEY, ...IDENTITY_SCANNER_ENV }, { graceful: true }), // PERF-003
    svc("tenant",       3002, "tenant_svc",        "civitas_tenant", {}, { graceful: true }), // PERF-015
    svc("policy",       3003, "policy_svc",        "civitas_policy", {}, { graceful: true }), // PERF-015
    svc("audit",        3004, "audit_svc",         "civitas_audit", {}, { graceful: true }), // PERF-015
    svc("install",      3005, "install_svc",       "civitas_install", {}, { graceful: true }), // PERF-015
    svc("notification", 3006, "notification_svc",  "civitas_notification", {}, { graceful: true }), // PERF-015

    // ── Finance & procurement ──────────────────────────────────────────────────
    svc("finance",      3007, "finance_svc",       "civitas_finance", { PII_ENC_KEY: FINANCE_PII_KEY }, { graceful: true }), // REL-012: validated subset
    svc("procurement",  3008, "procurement_svc",   "civitas_procurement", { PII_ENC_KEY: PROCUREMENT_PII_KEY }, { graceful: true }), // PERF-003
    svc("contract",     3009, "contract_svc",      "civitas_contract", {}, { graceful: true }), // PERF-015

    // ── Establishment & physical assets ───────────────────────────────────────
    svc("estab",        3010, "estab_svc",         "civitas_estab", {}, { graceful: true }), // PERF-015
    svc("stock",        3011, "stock_svc",         "civitas_stock", {}, { graceful: true }), // PERF-015
    svc("hrms",         3012, "hrms_svc",          "civitas_hrms", { PII_ENC_KEY, ID_CARD_QR_SECRET, CANDIDATE_JWT_SECRET }, { graceful: true }), // PERF-003
    svc("payroll",      3013, "payroll_svc",       "civitas_payroll", { PII_ENC_KEY: PAYROLL_PII_KEY }, { graceful: true }), // PERF-003
    svc("project",      3014, "project_svc",       "civitas_project", {}, { graceful: true }), // PERF-015
    svc("asset",        3015, "asset_svc",         "civitas_asset", {}, { graceful: true }), // PERF-015

    // ── Reporting & plugins ────────────────────────────────────────────────────
    svc("report",       3016, "report_svc",        "civitas_report", {}, { graceful: true }), // PERF-015
    svc("plugin",       3017, "plugin_svc",        "civitas_plugin", {}, { graceful: true }), // PERF-015
    svc("theme",        3018, "theme_svc",         "civitas_theme", {}, { graceful: true }), // PERF-015

    // ── Government-specific ────────────────────────────────────────────────────
    svc("grant",        3019, "grant_svc",         "civitas_grant", {}, { graceful: true }), // PERF-015
    svc("citizen",      3020, "citizen_svc",       "civitas_citizen", { CITIZEN_PII_KEY }, { graceful: true }), // PERF-015
    svc("legal",        3021, "legal_svc",         "civitas_legal", {}, { graceful: true }), // PERF-015

    // ── Admin & billing ────────────────────────────────────────────────────────
    svc("admin",        3022, "admin_svc",         "civitas_admin", ADMIN_PII_ENV, { graceful: true }), // PERF-015
    svc("billing",      3023, "billing_svc",       "civitas_billing", {}, { graceful: true }), // PERF-015

    // ── CRM & operations ───────────────────────────────────────────────────────
    svc("crm",          3024, "crm_svc",           "civitas_crm", { CRM_PII_KEY }, { graceful: true }), // PERF-015
    svc("inventory",    3025, "inventory_svc",     "civitas_inventory", { PROCUREMENT_SERVICE_URL: "http://127.0.0.1:3008", STOCK_SERVICE_URL: "http://127.0.0.1:3011" }, { graceful: true }), // PERF-015
    svc("telephony",    3026, "telephony_svc",     "civitas_telephony", {}, { graceful: true }), // PERF-015
    svc("helpdesk",     3027, "helpdesk_svc",      "civitas_helpdesk", {}, { graceful: true }), // PERF-015

    // ── Intelligence & automation ──────────────────────────────────────────────
    svc("knowledge",    3028, "knowledge_svc",     "civitas_knowledge", {}, { graceful: true }), // PERF-015
    svc("workflow",     3029, "workflow_svc",      "civitas_workflow", {}, { graceful: true }), // PERF-015

    // ── CQRS workers (async writes + outbox relay) ─────────────────────────────
    worker("finance",      "finance_svc",      "civitas_finance", {
      PII_ENC_KEY: FINANCE_PII_KEY,
      FINANCE_SCANNER_DATABASE_URL: scannerDbUrl("finance_scanner", "civitas_finance", "FINANCE_SCANNER_DATABASE_URL"),
    }, "dist/worker.js", { graceful: true }), // REL-012: validated subset
    worker("procurement",  "procurement_svc",  "civitas_procurement", {
      PII_ENC_KEY: PROCUREMENT_PII_KEY,
      PROCUREMENT_SCANNER_DATABASE_URL: scannerDbUrl("procurement_scanner", "civitas_procurement", "PROCUREMENT_SCANNER_DATABASE_URL"),
    }, "dist/worker.js", { graceful: true }), // PERF-003
    worker("workflow",     "workflow_svc",     "civitas_workflow", { WORKFLOW_SCANNER_DATABASE_URL: scannerDbUrl("workflow_scanner", "civitas_workflow", "WORKFLOW_SCANNER_DATABASE_URL") }),
    worker("payroll",      "payroll_svc",      "civitas_payroll", {
      PII_ENC_KEY: PAYROLL_PII_KEY,
      PAYROLL_SCANNER_DATABASE_URL: scannerDbUrl("payroll_scanner", "civitas_payroll", "PAYROLL_SCANNER_DATABASE_URL"),
    }, "dist/worker.js", { graceful: true }), // PERF-003
    worker("hrms",         "hrms_svc",         "civitas_hrms", { PII_ENC_KEY }, "dist/worker.js", { graceful: true }), // PERF-003
    worker("grant",        "grant_svc",        "civitas_grant"),
    worker("project",      "project_svc",      "civitas_project"),
    worker("estab",        "estab_svc",        "civitas_estab"),
    worker("asset",        "asset_svc",        "civitas_asset", {
      ASSET_SCANNER_DATABASE_URL: scannerDbUrl("asset_scanner", "civitas_asset", "ASSET_SCANNER_DATABASE_URL"),
    }),
    worker("stock",        "stock_svc",        "civitas_stock"),
    worker("citizen",      "citizen_svc",      "civitas_citizen", { CITIZEN_PII_KEY }),
    worker("helpdesk",     "helpdesk_svc",     "civitas_helpdesk"),
    worker("audit",        "audit_svc",        "civitas_audit"),
    worker("legal",        "legal_svc",        "civitas_legal", {
      LEGAL_SCANNER_DATABASE_URL: scannerDbUrl("legal_scanner", "civitas_legal", "LEGAL_SCANNER_DATABASE_URL"),
    }),
    worker("crm",          "crm_svc",          "civitas_crm", {
      CRM_PII_KEY,
      CRM_SCANNER_DATABASE_URL: scannerDbUrl("crm_scanner", "civitas_crm", "CRM_SCANNER_DATABASE_URL"),
    }),
    // FQ12-SEC: the admin worker seals webhook HMAC secrets (and re-seals legacy
    // in-flight plaintext command payloads) with the same key as the API.
    worker("admin",        "admin_svc",        "civitas_admin", { ...ADMIN_PII_ENV }),
    worker("billing",      "billing_svc",      "civitas_billing"),
    worker("contract",     "contract_svc",     "civitas_contract", {
      CONTRACT_SCANNER_DATABASE_URL: scannerDbUrl("contract_scanner", "civitas_contract", "CONTRACT_SCANNER_DATABASE_URL"),
    }),

    // ── EVT-1 (04-T1): previously-missing workers now wired. Each ships a real
    //    src/worker.ts (consumers + outbox relay); without these entries their
    //    HTTP commands returned 202 but the async write never applied. ──────────
    worker("identity",     "identity_svc",     "civitas_identity", { MFA_ENC_KEY, ...IDENTITY_SCANNER_ENV }, "dist/worker.js", { graceful: true }), // PERF-003
    worker("tenant",       "tenant_svc",       "civitas_tenant"),
    worker("policy",       "policy_svc",       "civitas_policy"),
    worker("install",      "install_svc",      "civitas_install"),
    worker("notification", "notification_svc", "civitas_notification"),
    worker("report",       "report_svc",       "civitas_report"),
    worker("plugin",       "plugin_svc",       "civitas_plugin"),
    worker("theme",        "theme_svc",        "civitas_theme"),
    worker("knowledge",    "knowledge_svc",    "civitas_knowledge"),
    worker("analytics",    "analytics_svc",    "civitas_analytics"),
    worker("location",     "location_svc",     "civitas_location"),
    worker("inventory",    "inventory_svc",    "civitas_inventory", { PROCUREMENT_SERVICE_URL: "http://127.0.0.1:3008", STOCK_SERVICE_URL: "http://127.0.0.1:3011" }),
    worker("telephony",    "telephony_svc",    "civitas_telephony"),
    worker("ml",           "ml_svc",           "civitas_ml"),
    worker("ai-agent",     "ai_agent_svc",     "civitas_ai_agent"),
    worker("field",        "field_svc",        "civitas_field"),
    worker("catalogue",    "catalogue_svc",    "civitas_catalogue"),
    worker("journey",      "journey_svc",      "civitas_journey", { JOURNEY_SCANNER_DATABASE_URL: scannerDbUrl("journey_scanner", "civitas_journey", "JOURNEY_SCANNER_DATABASE_URL") }),
    worker("loyalty",      "loyalty_svc",      "civitas_loyalty"),
    worker("document",     "document_svc",     "civitas_document", { ...DOCUMENT_SCANNER_ENV }),
    worker("recommendation", "recommendation_svc", "civitas_recommendation"),
    worker("cdp",          "cdp_svc",         "civitas_cdp"),
    worker("meeting",      "meeting_svc",      "civitas_meeting", { MEETING_PII_KEY }),
    // court-service is the only service in the fleet whose worker.ts is split
    // into a pure, side-effect-free module (src/worker.ts, exports
    // startWorker() for in-process test use) plus a thin process entrypoint
    // (src/worker-main.ts) that actually calls it — matching its own
    // package.json ("worker": "tsx src/worker-main.ts"). Every other service's
    // worker.ts IS the entrypoint (runs queue.start()/startRelay()/etc. at
    // module top level), so this generic worker() helper's default
    // "dist/worker.js" is correct for them but WRONG for court: pointed at
    // dist/worker.js, pm2 loaded a module that only DEFINES startWorker() and
    // never calls it, so nothing kept the event loop alive — Node exited(0)
    // as soon as the module finished evaluating, and pm2's autorestart looped
    // it forever (restarts climbing, status "waiting restart"). Point pm2 at
    // the same compiled entrypoint the "pnpm worker" script uses.
    worker("court",        "court_svc",        "civitas_court", { COURT_PII_KEY, ...COURT_DSC_ENV, COURT_SCANNER_DATABASE_URL: scannerDbUrl("court_scanner", "civitas_court", "COURT_SCANNER_DATABASE_URL") }, "dist/worker-main.js"),
    worker("visitor",      "visitor_svc",      "civitas_visitor", { VISITOR_PII_KEY, VISITOR_TENANT_SIGNING_KEY_PEM, VISITOR_SCANNER_DATABASE_URL: scannerDbUrl("visitor_scanner", "civitas_visitor", "VISITOR_SCANNER_DATABASE_URL") }),
    worker("works",        "works_svc",        "civitas_works", { PII_ENC_KEY: WORKS_PII_KEY, WORKS_SCANNER_DATABASE_URL: scannerDbUrl("works_scanner", "civitas_works", "WORKS_SCANNER_DATABASE_URL") }),
    worker("revenue",      "revenue_svc",      "civitas_revenue", {}, "dist/worker.js", { graceful: true }), // PERF-003
    worker("inspection",   "inspection_svc",   "civitas_inspection", {
      S3_BUCKET_NAME: process.env.S3_BUCKET_NAME ?? "civitas-inspection",
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:4566",
      S3_REGION: process.env.S3_REGION ?? "ap-south-1",
      HRMS_SERVICE_URL: "http://127.0.0.1:3012",
      INSPECTION_SCANNER_DATABASE_URL: scannerDbUrl("inspection_scanner", "civitas_inspection", "INSPECTION_SCANNER_DATABASE_URL"),
    }),

    // T1-02: entities consumer + outbox relay were registered in worker.ts but
    // metadata-worker was never declared here, so CQRS writes black-holed.
    worker("metadata",     "metadata_svc",     "civitas_metadata"),

    // Municipal Sec5 — see svc() block above for context and history. All 17
    // now typecheck/build clean; all 17 ship src/worker.ts (no worker-main.ts
    // split like court's), so the default worker() script ("dist/worker.js")
    // applies to every one.
    worker("advertisement", "advertisement_svc", "civitas_advertisement"),
    worker("animal",        "animal_svc",        "civitas_animal", { ...MUNICIPAL_PII_ENV }, undefined, { failLoud: true }),
    worker("building",      "building_svc",      "civitas_building"),
    worker("smarttransfer", "smarttransfer_svc", "civitas_smarttransfer", { SMARTTRANSFER_SCANNER_DATABASE_URL: scannerDbUrl("smarttransfer_scanner", "civitas_smarttransfer", "SMARTTRANSFER_SCANNER_DATABASE_URL") }),
    worker("crematorium",   "crematorium_svc",   "civitas_crematorium", { ...MUNICIPAL_PII_ENV }, undefined, { failLoud: true }),
    worker("drainage",      "drainage_svc",      "civitas_drainage"),
    worker("event",         "event_svc",         "civitas_event", { ...MUNICIPAL_PII_ENV }, undefined, { failLoud: true }),
    worker("fire",          "fire_svc",          "civitas_fire"),
    worker("market",        "market_svc",        "civitas_market", { ...MUNICIPAL_PII_ENV }, undefined, { failLoud: true }),
    worker("parking",       "parking_svc",       "civitas_parking"),
    worker("parks",         "parks_svc",         "civitas_parks"),
    worker("refund",        "refund_svc",        "civitas_refund", { ...REFUND_PII_ENV }),
    worker("roadcut",       "roadcut_svc",       "civitas_roadcut", { ...MUNICIPAL_PII_ENV }, undefined, { failLoud: true }),
    worker("sewerage",      "sewerage_svc",      "civitas_sewerage"),
    worker("shop",          "shop_svc",          "civitas_shop", { ...MUNICIPAL_PII_ENV }, undefined, { failLoud: true }),
    worker("swm",           "swm_svc",           "civitas_swm"),
    worker("trade",         "trade_svc",         "civitas_trade", { ...MUNICIPAL_PII_ENV }, undefined, { failLoud: true }),
    worker("vendor",        "vendor_svc",        "civitas_vendor", { ...VENDOR_PII_ENV }),

    // Gateway catalogue CQRS — mutations publish gateway.catalogue.*; worker applies.
    worker("gateway",      "gateway_svc",      "civitas_gateway", {}, "dist/worker.js", { graceful: true }), // PERF-003

    // ── Infrastructure services ────────────────────────────────────────────────
    // Platform message-bus observability process (F9). Domain services embed the
    // bus via @civitasone/queue; this process exposes /ready + /v1/queue/* ops.
    {
      name: "queue",
      script: "dist/server.js",
      cwd: `${BASE}/services/queue-service`,
      log_file: `${LOG_DIR}/queue.log`,
      error_file: `${LOG_DIR}/queue-error.log`,
      merge_logs: true,
      restart_delay: 3000,
      max_restarts: 10,
      // PERF-015 tranche 5: hand-rolled object literal (not svc()), so
      // GRACEFUL_LIFECYCLE is spread directly rather than via the opts.graceful
      // flag — src/server.ts now calls signalReady()/registerGracefulShutdown()
      // (@civitasone/observability), matching gateway-service's PERF-003 pattern.
      ...GRACEFUL_LIFECYCLE,
      env: {
        NODE_ENV: RUNTIME_NODE_ENV,
        PORT: 3030,
        BIND_HOST: "127.0.0.1",
        ...AUTH_ENV,
        INTERNAL_SERVICE_SECRET,
        REDIS_URL: REDIS,
        ...AWS_ENV,
      },
    },

    svc("analytics",    3031, "analytics_svc",    "civitas_analytics", {}, { graceful: true }), // PERF-015
    svc("ml",           3032, "ml_svc",           "civitas_ml", {}, { graceful: true }), // PERF-015
    svc("meeting",      3033, "meeting_svc",      "civitas_meeting", { MEETING_PII_KEY }, { graceful: true }), // PERF-015
    svc("court",        3034, "court_svc",        "civitas_court", { COURT_PII_KEY, ...COURT_DSC_ENV }, { graceful: true }), // REL-012: validated subset
    svc("visitor",      3035, "visitor_svc",      "civitas_visitor", { VISITOR_PII_KEY, VISITOR_SCANNER_DATABASE_URL: scannerDbUrl("visitor_scanner", "civitas_visitor", "VISITOR_SCANNER_DATABASE_URL") }, { graceful: true }), // PERF-015
    // Previously absent from this file entirely, so they could never be started.
    // Boot-probed 2026-07-27: works listens cleanly with no extra config.
    svc("works",        3036, "works_svc",        "civitas_works", { PII_ENC_KEY: WORKS_PII_KEY }, { graceful: true }), // PERF-015
    svc("metadata",     3039, "metadata_svc",     "civitas_metadata", {}, { graceful: true }), // PERF-015
    svc("ai-agent",     3041, "ai_agent_svc",     "civitas_ai_agent", {}, { graceful: true }), // PERF-015
    svc("field",        3046, "field_svc",        "civitas_field", {}, { graceful: true }), // PERF-015
    svc("catalogue",    3044, "catalogue_svc",    "civitas_catalogue", {}, { graceful: true }), // PERF-015
    svc("journey",      3045, "journey_svc",      "civitas_journey", {}, { graceful: true }), // PERF-015
    svc("loyalty",      3048, "loyalty_svc",      "civitas_loyalty", {}, { graceful: true }), // PERF-015
    svc("document",     3049, "document_svc",     "civitas_document", {}, { graceful: true }), // PERF-015
    svc("recommendation", 3040, "recommendation_svc", "civitas_recommendation", {}, { graceful: true }), // PERF-015
    svc("cdp",         3047, "cdp_svc",         "civitas_cdp", {}, { graceful: true }), // PERF-015
    svc("revenue",      3038, "revenue_svc",      "civitas_revenue", {}, { graceful: true }), // PERF-003
    svc("inspection",   3037, "inspection_svc",   "civitas_inspection", {
      S3_BUCKET_NAME: process.env.S3_BUCKET_NAME ?? "civitas-inspection",
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:4566",
      S3_REGION: process.env.S3_REGION ?? "ap-south-1",
      HRMS_SERVICE_URL: "http://127.0.0.1:3012",
    }, { graceful: true }), // PERF-015
    svc("location",     4012, "location_svc",     "civitas_location", {}, { graceful: true }), // PERF-015

    // ── Municipal Sec5 services (BRD Section 5) ─────────────────────────────────
    // 17 municipal licence/permit services landed on `services/*` via an
    // unrelated commit (8d542ee0) and were never wired into this file — exactly
    // the defect the Architecture Guard (deployment-declaration-guard.mjs)
    // exists to catch.
    //
    // 2026-08-27: first pass found only sewerage/swm/vendor typecheck-clean;
    // the other 14 failed `tsc` (missing app.ts on advertisement/fire, missing
    // consumer.ts files on shop, a fleet-wide COMMANDS/EVENTS mismatch on
    // parks, exactOptionalPropertyTypes errors on the rest) and were left
    // deliberately unwired. Re-checked after main advanced ~36 commits
    // (#757 exact-optional-property-types-municipal, #761 parks-service
    // command/event keys, #762 recover-missing-municipal-modules, and others)
    // that fixed those exact defects: all 17 now typecheck clean, build clean
    // (`dist/{app,index,topics,worker}.js` present for every one), and have
    // zero TODO/FIXME/not-implemented markers. Re-verified directly — forced,
    // non-cached `tsc --noEmit` on the four worst offenders (advertisement,
    // fire, shop, parks) plus a manual read of advertisement's now-present
    // app.ts, shop's now-present consumer.ts files, and parks's now-consistent
    // topics.ts/commands.ts — rather than trusting the commit messages alone.
    // All 17 declared below.
    //
    // NOT yet true regardless of the above: none of the 17 has any test
    // coverage, and only advertisement/animal/vendor have a DB migration (see
    // scripts/dev/migrate-all.mjs) — civitas_building, civitas_fire, etc. don't
    // exist yet, so those services will fail any request that touches the DB
    // until migrations are authored. That's runtime readiness, a different
    // lane per this guard's own docstring, not a reason to withhold the
    // static "startable + reachable" declaration below.
    svc("advertisement", 3073, "advertisement_svc", "civitas_advertisement", {}, { graceful: true }), // PERF-015
    svc("animal",        3082, "animal_svc",        "civitas_animal", { ...MUNICIPAL_PII_ENV }, { graceful: true, failLoud: true }), // PERF-015
    svc("building",      3071, "building_svc",      "civitas_building", {}, { graceful: true }), // PERF-015
    svc("crematorium",   3083, "crematorium_svc",   "civitas_crematorium", { ...MUNICIPAL_PII_ENV }, { graceful: true, failLoud: true }), // PERF-015
    svc("drainage",      3080, "drainage_svc",      "civitas_drainage", {}, { graceful: true }), // PERF-015
    svc("event",         3076, "event_svc",         "civitas_event", { ...MUNICIPAL_PII_ENV }, { graceful: true, failLoud: true }), // PERF-015
    svc("fire",          3072, "fire_svc",          "civitas_fire", {}, { graceful: true }), // PERF-015
    svc("market",        3085, "market_svc",        "civitas_market", { ...MUNICIPAL_PII_ENV }, { graceful: true, failLoud: true }), // PERF-015
    svc("parking",       3084, "parking_svc",       "civitas_parking", {}, { graceful: true }), // PERF-015
    svc("parks",         3081, "parks_svc",         "civitas_parks", {}, { graceful: true }), // PERF-015
    svc("refund",        3077, "refund_svc",        "civitas_refund", { ...REFUND_PII_ENV }, { graceful: true }), // PERF-015
    svc("roadcut",       3075, "roadcut_svc",       "civitas_roadcut", { ...MUNICIPAL_PII_ENV }, { graceful: true, failLoud: true }), // PERF-015
    svc("sewerage",      3078, "sewerage_svc",      "civitas_sewerage", {}, { graceful: true }), // PERF-015
    svc("shop",          3060, "shop_svc",          "civitas_shop", { ...MUNICIPAL_PII_ENV }, { graceful: true, failLoud: true }), // PERF-015
    svc("swm",           3079, "swm_svc",           "civitas_swm", {}, { graceful: true }), // PERF-015
    svc("trade",         3070, "trade_svc",         "civitas_trade", { ...MUNICIPAL_PII_ENV }, { graceful: true, failLoud: true }), // PERF-015
    svc("vendor",        3074, "vendor_svc",        "civitas_vendor", { ...VENDOR_PII_ENV }, { graceful: true }), // PERF-015

    // ── SmartTransfer OS (ST-M01-12) ────────────────────────────────────────────
    // New workforce-movement service. GATEWAY_ADMIN_URL is where the in-service
    // entitlement re-check reads the module composition projection (fails CLOSED).
    svc("smarttransfer", 3086, "smarttransfer_svc", "civitas_smarttransfer", { GATEWAY_ADMIN_URL: process.env.GATEWAY_ADMIN_URL ?? "http://127.0.0.1:3022" }, { graceful: true }),

    // ── Gateway ────────────────────────────────────────────────────────────────
    // DATABASE_URL required to mount CAP-052 catalogue routes (FORCE-RLS reads)
    // and to let the proxy stay healthy when catalogue is enabled. Proxy routing
    // itself does not use the DB.
    {
      name: "gateway",
      script: "dist/index.js",
      cwd: `${BASE}/services/gateway-service`,
      log_file: `${LOG_DIR}/gateway.log`,
      error_file: `${LOG_DIR}/gateway-error.log`,
      merge_logs: true,
      restart_delay: 3000,
      max_restarts: 10,
      // PERF-003: hand-rolled object literal (not svc()), so GRACEFUL_LIFECYCLE
      // is spread directly rather than via the opts.graceful flag — src/index.ts
      // now calls signalReady()/registerGracefulShutdown() (@civitasone/observability).
      ...GRACEFUL_LIFECYCLE,
      env: {
        NODE_ENV: RUNTIME_NODE_ENV,
        PORT: 8080,
        BIND_HOST: "127.0.0.1",
        ...AUTH_ENV,
        INTERNAL_SERVICE_SECRET,
        // AWS_ENV supplies QUEUE_DRIVER=sqs for catalogue CQRS publishes.
        // REDIS_URL backs fleet-wide rate-limit + quota counters via ioredis.
        // app.ts creates a real ioredis client; @fastify/rate-limit RedisStore is safe.
        ...AWS_ENV,
        REDIS_URL: REDIS,
        DATABASE_URL: dbUrl("gateway_svc", "civitas_gateway"),
        // PERF-001: this app is a hand-rolled object literal, not a svc()
        // call — it was the ONE DB-backed process in the whole fleet that
        // PGBOUNCER_ENV didn't reach, because svc()/worker() are the only two
        // places that spread it in. Found by tests/security/connection-budget
        // .test.ts's fleet-wide wiring guard, which walks every app with a
        // DATABASE_URL rather than assuming svc()/worker() cover them all.
        ...PGBOUNCER_ENV,
        QUEUE_HEALTH_URL: process.env.QUEUE_HEALTH_URL ?? "http://127.0.0.1:3030/health",
        CORS_ORIGIN: process.env.CORS_ORIGIN ?? "http://localhost:3000",
      },
    },

    // ── Web (Next.js) ──────────────────────────────────────────────────────────
    {
      name: "web",
      script: "node_modules/next/dist/bin/next",
      args: "start",
      cwd: `${BASE}/apps/web`,
      log_file: `${LOG_DIR}/web.log`,
      error_file: `${LOG_DIR}/web-error.log`,
      merge_logs: true,
      restart_delay: 5000,
      max_restarts: 10,
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        ...(JWT_SECRET ? { JWT_SECRET } : {}),
        ENABLE_DEV_LOGIN: process.env.ENABLE_DEV_LOGIN ?? "",
        SAMPLE_DATA_ENABLED: process.env.SAMPLE_DATA_ENABLED ?? "",
        CIVITASONE_API_BASE_URL: "http://127.0.0.1:8080",
        NEXT_PUBLIC_API_BASE_URL: "http://127.0.0.1:8080",
        NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL ?? "https://civitasone.65-2-205-201.nip.io",
        KEYCLOAK_URL,
        KEYCLOAK_REALM,
        KEYCLOAK_CLIENT_ID: process.env.KEYCLOAK_CLIENT_ID ?? "civitasone-web",
        NODE_EXTRA_CA_CERTS: "/etc/certs/keycloak-ca.pem",
        // Same cert CN/SAN-vs-hostname mismatch as AUTH_ENV above — the
        // server-side OAuth code exchange in /api/auth/callback calls
        // Keycloak's token endpoint over HTTPS and needs this too.
        NODE_TLS_REJECT_UNAUTHORIZED: process.env.NODE_TLS_REJECT_UNAUTHORIZED ?? "0",
      },
    },
  ],
};
