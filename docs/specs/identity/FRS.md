---
title: "Identity and access: Functional Requirements Specification"
doc_type: frs
status: draft
owner: Platform/Identity
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/identity-service/src/app.ts
  - services/identity-service/src/topics.ts
  - services/identity-service/src/shared/context.ts
  - services/identity-service/src/shared/keycloak.ts
  - services/identity-service/src/shared/mfa-crypto.ts
  - services/identity-service/src/modules/users/routes.ts
  - services/identity-service/src/modules/users/commands.ts
  - services/identity-service/src/modules/users/grantable-roles.ts
  - services/identity-service/src/modules/users/onboarding-routes.ts
  - services/identity-service/src/modules/users/internal-routes.ts
  - services/identity-service/src/modules/users/schema.ts
  - services/identity-service/src/modules/rbac/domain.ts
  - services/identity-service/src/modules/rbac/routes.ts
  - services/identity-service/src/modules/operators/domain.ts
  - services/identity-service/src/modules/operators/commands.ts
  - services/identity-service/src/modules/operators/routes.ts
  - services/identity-service/src/modules/sessions/routes.ts
  - services/identity-service/src/modules/sessions/consumer.ts
  - services/identity-service/src/modules/mfa/routes.ts
  - services/identity-service/src/modules/mfa/schema.ts
  - services/identity-service/src/modules/webauthn/routes.ts
  - services/identity-service/src/modules/saml/routes.ts
  - services/identity-service/src/modules/scim/routes.ts
  - services/identity-service/src/modules/scim/token-domain.ts
  - services/identity-service/src/modules/apikeys/routes.ts
  - services/identity-service/src/modules/apikeys/domain.ts
  - services/identity-service/src/modules/breakglass/routes.ts
  - services/identity-service/src/modules/breakglass/domain.ts
  - services/identity-service/src/modules/devices/routes.ts
  - services/identity-service/src/modules/gov-integrations/routes.ts
  - services/identity-service/src/modules/tenant-onboard/consumer.ts
  - services/identity-service/migrations/0012_rls_tenant_isolation.sql
  - services/identity-service/migrations/0027_users_status_allow_locked.sql
  - packages/auth/src/index.ts
  - packages/auth/src/plugin.ts
  - packages/auth/src/context.ts
  - packages/auth/src/permissions.ts
  - packages/auth/src/denylist.ts
  - packages/types/src/gatewayPublic.ts
  - packages/db/src/tenant-tx.ts
  - apps/web/src/app/api/auth/dev-login/route.ts
  - services/gateway-service/src/jwt-edge.ts
  - services/gateway-service/src/app.ts
  - infra/keycloak/civitasone-realm.json
  - apps/web/src/app/api/auth/login/route.ts
  - apps/web/src/app/api/auth/callback/route.ts
  - docs/runbooks/identity.md
  - docs/gap-ledger/identity.md
  - docs/gap-ledger/auth.md
  - docs/architecture/MULTI-TENANCY.md
---

# Identity and access: Functional Requirements Specification

## Purpose

This document specifies what the Identity and access domain does today, as built in `services/identity-service` and the shared `packages/auth` library. It is written for security engineers, platform engineers, QA and auditors. It records behaviour the source proves. Where a capability is stubbed, partial or absent, the Gaps section records it instead of describing intended behaviour.

## Scope

In scope:

- `services/identity-service` (Postgres database `civitas_identity`; schemas `users`, `rbac`, `sessions`, `mfa`, `webauthn`, `saml`, `scim`, `apikeys`, `breakglass`, `devices`, `sync`).
- Token verification and tenant resolution in `packages/auth` and at the gateway edge (`services/gateway-service/src/jwt-edge.ts`).
- Keycloak realm configuration as committed in `infra/keycloak/civitasone-realm.json`.
- The browser sign-in flow in `apps/web/src/app/api/auth/*`.

Out of scope: tenant registry and isolation tier management (tenant-service, see `docs/architecture/MULTI-TENANCY.md`), the policy-evaluate service behind `requirePermission`, and per-module role gates inside other services. Segments: the source has no segment-specific identity behaviour, so `segments` is empty.

## Module overview

Keycloak is the token issuer. identity-service is the system of record for users, sessions, RBAC rows, MFA, API keys and break-glass grants, and it drives Keycloak's Admin API for user and role changes (`services/identity-service/src/shared/keycloak.ts`). Every other service verifies the Keycloak token itself through `authPlugin` (`packages/auth/src/plugin.ts`). `docs/runbooks/identity.md` states the Tier 0 SLO: 99.95% availability, p95 token validation under 150 ms, zero auth bypass.

Write operations are asynchronous: a route validates, publishes a command from `topics.ts`, and answers 202; a worker consumer applies it (`services/identity-service/src/worker.ts`, `src/topics.ts`).

## Actors & permissions

Role names below are read from the code that checks them. Role names that appear in the token come from Keycloak realm roles (`roles` claim).

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `super_admin` | Everything below. Passes `checkPermission` without a policy call. The only role that approves operator changes. | Cannot approve its own operator request. | `packages/auth/src/permissions.ts`, `services/identity-service/src/modules/operators/domain.ts` |
| `platform_admin` | User, RBAC, session, API key, SCIM, MFA admin routes. Create and close break-glass grants. Request operator changes. | Cannot approve or reject operator requests (only `super_admin`). | `services/identity-service/src/modules/breakglass/routes.ts`, `services/identity-service/src/modules/operators/routes.ts` |
| `tenant_admin` | User admin, RBAC admin, sessions, API keys, SCIM tokens, MFA for other users, security summary, read break-glass. | Cannot create break-glass grants. Cannot grant platform roles, `tenant_admin`, or an admin-tier role it does not hold. | `services/identity-service/src/modules/users/routes.ts`, `services/identity-service/src/modules/users/grantable-roles.ts` |
| `identity_admin` | Configure SAML (with `super_admin`). Call the government-integration routes. | No other identity admin route lists this role. | `services/identity-service/src/modules/saml/routes.ts`, `services/identity-service/src/modules/gov-integrations/routes.ts` |
| `security_admin` | Open a session and reveal its clear IP. | Not in the user-admin role list. | `services/identity-service/src/modules/sessions/routes.ts` |
| Any authenticated user | Read their own user record, create their own session row, set up and verify their own MFA, read their own effective access. | Cannot act on other users without an admin role. | `services/identity-service/src/modules/users/routes.ts`, `services/identity-service/src/modules/mfa/routes.ts`, `services/identity-service/src/modules/rbac/routes.ts` |
| SCIM client | Call SCIM `Users` routes with a per-tenant bearer token. | Cannot use SCIM routes with a user JWT. | `services/identity-service/src/modules/scim/routes.ts` |
| Internal service | Calls with `x-internal: 1`, `x-tenant-id` and a matching `x-service-secret` receive an elevated context. | Rejected with 401 when the secret is missing or wrong. | `packages/auth/src/plugin.ts` |

## Functional behaviours

### FR-IDN-001: Browser sign-in (OIDC authorisation code with PKCE)

- **Trigger / precondition:** A user opens the sign-in route in the web app.
- **Main flow:**
  1. The web app generates a PKCE pair and a random `state`, and stores both in httpOnly cookies with a 600-second life (`apps/web/src/app/api/auth/login/route.ts`).
  2. The browser is sent to Keycloak's authorisation endpoint.
  3. On callback, the web app checks `code`, `state`, the saved state and the PKCE verifier. Any mismatch fails the callback and clears the auth cookies (`apps/web/src/app/api/auth/callback/route.ts`).
  4. Tokens stay in httpOnly cookies and never reach browser JavaScript (`apps/web/src/app/api/auth/refresh/route.ts` header comment).
- **Alternate / error flows:** A failed callback must not leave stale PKCE or state cookies. The post-login destination is accepted only as a same-origin absolute path.
- **Postcondition:** The browser holds a session whose access token carries `sub`, `tid`, `roles` and `sid`.
- **Source (path):** `apps/web/src/app/api/auth/login/route.ts`, `apps/web/src/app/api/auth/callback/route.ts`

### FR-IDN-002: Token verification and tenant resolution

- **Trigger / precondition:** Any request to a service that registers `authPlugin`.
- **Main flow:**
  1. The gateway edge verify has three modes set by `GATEWAY_JWT_EDGE_VERIFY`: `true` (enforce, the default), `audit` and `off`. `off` skips verification. `audit` logs a failed verify and passes the request through without touching headers. Only enforce mode rejects an invalid token with 401 `TOKEN_INVALID` (`services/gateway-service/src/jwt-edge.ts`).
  2. In enforce mode, after a successful verify, the gateway overwrites `x-tenant-id` with the verified `tid`, or deletes the header when the token has no `tid`. It does the same for `x-actor-id` from `sub` (`services/gateway-service/src/jwt-edge.ts`).
  3. Each service verifies the token again; gateway-verified claims are not passed as trusted headers (`services/gateway-service/src/jwt-edge.ts` header comment). `verifyJwt` accepts RS256 only in production, checks the issuer `<KEYCLOAK_URL>/realms/<realm>` against the Keycloak JWKS, and checks the audience (`JWT_AUDIENCE` or `KEYCLOAK_CLIENT_ID`; production fails closed when neither is set) (`packages/auth/src/index.ts`).
  4. `toRequestContext` resolves the tenant as signed `tid`, else signed legacy `tenantId`, else the `x-tenant-id` header (dev or test only), else empty (`packages/auth/src/index.ts`). Dev and test are an allow-list: `isDevOrTestEnv` is true only when `NODE_ENV` is exactly `development` or `test`; unset, `staging`, `uat`, a typo or `production` are treated as production. `authPlugin` passes the header for RS256 verification only in HS256 shared-secret mode (`isSharedSecretJwtMode`). Separately, when `NODE_ENV` is `development` or `test`, `JWT_SECRET` is set and RS256 verification fails, `authPlugin` falls back to HS256 and passes the header unconditionally (`packages/auth/src/plugin.ts`). A deployment marked `DEPLOY_ENV=production` (or `prod`) refuses to boot if the dev or test posture is on (`assertDevPostureNotInProduction`). A verified RS256 token with neither `tid` nor `tenantId` gets an empty tenant.
  5. Roles come from the `roles` claim. The actor is `sub`. The session is `sid`.
  6. If `sid` is on the revocation denylist, the request is rejected with 401 (see FR-IDN-007).
  7. identity-service then enters its tenant scope from `req.ctx.tenantId`, so the Postgres setting `app.tenant_id` comes from the token (`services/identity-service/src/app.ts`).
- **Alternate / error flows:** No bearer token gives 401 `UNAUTHORIZED`. An invalid or expired token gives 401. HS256 tokens are refused in production and accepted only in dev or test (`packages/auth/src/index.ts`).
- **Postcondition:** `req.ctx` holds `tenantId`, `actorId`, `roles`, `sessionId` and optional org claims (`office_id`, `position_id`, `dept_code`, `hierarchy_domain`, `jurisdiction_unit_ids`, `clearance_level`).
- **Source (path):** `packages/auth/src/plugin.ts`, `packages/auth/src/index.ts`, `services/gateway-service/src/jwt-edge.ts`
- **Note on the "no trusted tenant header" rule:** In enforce mode the gateway sets `x-tenant-id` only from the verified `tid` and removes any client-supplied value. The rule that holds in source is "a client-supplied tenant header is never trusted for an authenticated Keycloak token", not "the gateway sends no tenant header". The only privileged header-trusting path is `x-internal` (BRL-IDN-004). Two unauthenticated paths also take a tenant from the client: `authPlugin` sets `tenantId` from the `?tenantId` query parameter on routes marked `config.public` (`packages/auth/src/plugin.ts`), and `resolveRlsTenant` uses the `x-tenant-id` header for an anonymous context (`packages/db/src/tenant-tx.ts`), for example `/identity/password-setup/redeem`. These carry no actor and no roles.

### FR-IDN-003: User provisioning and lifecycle

- **Trigger / precondition:** A caller with `platform_admin`, `super_admin` or `tenant_admin` calls the user routes.
- **Main flow:**
  1. `POST /identity/users` publishes `identity.user.create`. A duplicate email in the tenant fails with 409 `DUPLICATE_EMAIL` (`modules/users/commands.ts`).
  2. The consumer creates the row and provisions the Keycloak user, then links `keycloak_user_id` (`modules/users/consumer.ts`, `modules/users/keycloak-link.ts`).
  3. `PATCH /identity/users/:id/status` moves a user among `active`, `suspended`, `locked`, `deactivated` (`migrations/0027_users_status_allow_locked.sql`). A caller cannot suspend, lock or deactivate their own account (409 `SELF_STATUS_CHANGE`). The last active tenant admin cannot be removed (409 `LAST_TENANT_ADMIN`) (`modules/users/commands.ts`).
  4. `POST /identity/users/bulk` creates many users when the tenant has usable logins enabled; otherwise 409 `USABLE_LOGINS_DISABLED`. Over the cap gives 413 `BULK_TOO_LARGE` (`modules/users/commands.ts`).
  5. `POST /identity/users/:id/reset-password` is limited to 3 requests per 15 minutes (429 `RESET_RECENTLY_REQUESTED`) (`modules/users/routes.ts`).
  6. Password setup links are issued by admins and redeemed on a public route limited to 10 per minute, with a per-key attempt counter (`modules/users/onboarding-routes.ts`).
- **Alternate / error flows:** Reads of another tenant's data fail with 403 `FORBIDDEN` "cross-tenant access denied" (`modules/users/routes.ts`). When Keycloak is not configured, role and password actions return 503 `KEYCLOAK_NOT_CONFIGURED`.
- **Postcondition:** The user exists in `users.users` and in Keycloak with the tenant attribute that feeds `tid`.
- **Source (path):** `services/identity-service/src/modules/users/`

### FR-IDN-004: Tenant bootstrap administrator

- **Trigger / precondition:** Event `tenant.tenant.onboarded` carrying `tenantId`, `adminEmail`, `adminName`, `edition`.
- **Main flow:** The consumer derives a stable message id, so redelivery is deduplicated, creates the first admin user, and assigns the realm roles `tenant_admin`, `finance_admin`, `hr_admin`, `payroll_admin`, `procurement_admin` (`modules/tenant-onboard/consumer.ts`).
- **Alternate / error flows:** Source comments record that there is no realm role that unlocks some module gates for a tenant admin (see Gaps).
- **Postcondition:** The tenant has an active administrator who can sign in.
- **Source (path):** `services/identity-service/src/modules/tenant-onboard/consumer.ts`

### FR-IDN-005: Role assignment by tenant admins (Keycloak realm roles)

- **Trigger / precondition:** `PUT /identity/users/:id/roles` or user create with roles, by a user-admin caller.
- **Main flow:**
  1. The requested roles are checked against an allow-list of staff roles and admin-tier roles (`modules/users/grantable-roles.ts`).
  2. Platform and governance roles are never grantable here: `super_admin`, `platform_admin`, `admin`, `tenant_admin`, `service_account`, `migration_admin`, `install_admin`, `security_admin`, `audit_admin`, `billing_admin`, `gate_terminal`, `citizen`, `data_principal`.
  3. An admin-tier role (for example `finance_admin`) may be granted only by a caller who holds it, or by `platform_admin` or `super_admin`.
  4. The check is all-or-nothing and runs again in the worker consumer.
  5. A caller cannot change their own roles (409 `SELF_ROLE_CHANGE`). The target must be active (409 `USER_NOT_ACTIVE`).
  6. If the role read from Keycloak fails, the command is refused with 503 `KEYCLOAK_UNAVAILABLE`.
- **Postcondition:** Realm roles in Keycloak match the request, and the next token carries them.
- **Source (path):** `services/identity-service/src/modules/users/grantable-roles.ts`, `services/identity-service/src/modules/users/commands.ts`

### FR-IDN-006: Database RBAC (roles, permissions, assignments)

- **Trigger / precondition:** Admin calls under `/identity/rbac/*`.
- **Main flow:** Admins create roles and permissions, attach permissions to roles, assign roles to users, and read a user's effective access. A user may read their own effective access.
- **Alternate / error flows:** Reserved keys (`super_admin`, `platform_admin`, `tenant_admin`, `system`, `owner`, `root`, `service_account`, and the prefixes `system.`, `platform.`, `rbac.admin`) can be created or conferred only by `super_admin` or `platform_admin`. Keys must match a lowercase dot, colon or hyphen namespaced format. A non-platform admin may attach a permission or assign a role only if they already hold every permission the role would confer (anti self-escalation).
- **Postcondition:** `rbac` tables updated; events `identity.rbac.*` emitted.
- **Source (path):** `services/identity-service/src/modules/rbac/domain.ts`, `services/identity-service/src/modules/rbac/routes.ts`
- **Note:** Source comments state that platform authority is read from the token roles, not from these tables. Whether other services call the policy service for DB RBAC is outside this document (see Gaps).

### FR-IDN-007: Session creation, revocation and denylist

- **Trigger / precondition:** `POST /identity/sessions`, `DELETE /identity/sessions/:id`, `POST /identity/users/:id/sessions/revoke-all`.
- **Main flow:**
  1. Creating a session requires the body tenant to equal the token tenant (403 otherwise). A user may create their own row; for another user the caller needs an admin role. A self-created row is keyed by the token's `sid`; a token with no `sid` gives 400 `MISSING_SESSION_ID`.
  2. Revoking a session flips the row and the consumer writes the session id to the Redis denylist (`modules/sessions/consumer.ts`, `packages/auth/src/denylist.ts`).
  3. Every service's `authPlugin` checks the denylist by `sid` after verifying the token.
  4. Revealing a session's clear IP needs `security_admin` and emits the audit command `identity.session.reveal_ip`.
- **Alternate / error flows:** The denylist check fails open on a Redis error, by documented design (`packages/auth/src/denylist.ts`). The denylist entry life defaults to 3600 seconds (`ACCESS_TOKEN_LIFESPAN_SECONDS`); the realm access token life is 1800 seconds.
- **Postcondition:** A revoked session's token is refused on every service until the entry expires.
- **Source (path):** `services/identity-service/src/modules/sessions/routes.ts`, `packages/auth/src/denylist.ts`

### FR-IDN-008: Multi-factor authentication (TOTP)

- **Trigger / precondition:** `POST /identity/mfa/setup` then `POST /identity/mfa/verify` by the user. Admins may enable MFA for another user with `POST /identity/users/:id/mfa`.
- **Main flow:**
  1. Setup generates a base32 secret and stores it AES-256-GCM encrypted (`mfa:v1:` envelope) using `MFA_ENC_KEY`; setup returns the secret and an `otpauth://` URI once (`modules/mfa/routes.ts`, `shared/mfa-crypto.ts`).
  2. Verify takes a 6-digit code and checks it with a constant-time compare over a plus or minus 1 step window of 30 seconds. `verifyTotpStep` returns the matched step, which the source uses to defeat replay (`shared/mfa-crypto.ts`). ⚠ ASSUMPTION — verify the replay rejection is persisted per user.
  3. After `MFA_MAX_FAILED_ATTEMPTS` (default 5) failures the account is locked for `MFA_LOCKOUT_MS` (default 15 minutes).
- **Alternate / error flows:** Setup on an enabled MFA gives 409 `ALREADY_ENABLED`. Verify with no setup gives 404.
- **Postcondition:** `mfa.configs.enabled` is true and `users.users.mfa_enabled` is updated by the consumer.
- **Source (path):** `services/identity-service/src/modules/mfa/routes.ts`, `services/identity-service/src/shared/mfa-crypto.ts`
- **Note:** The enable command schema lists `totp`, `sms` and `email`, but setup and verify accept only `totp` (see Gaps).

### FR-IDN-009: WebAuthn credentials

- **Trigger / precondition:** Routes under `/v1/identity/webauthn/*`.
- **Main flow:** Register options and register, authenticate options and authenticate, list credentials, delete a credential, rename a credential. Persistence is in the `webauthn` schema (`migrations/0021_saml_webauthn_persistence.sql`).
- **Source (path):** `services/identity-service/src/modules/webauthn/routes.ts`
- **Note:** ⚠ ASSUMPTION — verify the attestation and assertion verification depth and whether a WebAuthn assertion issues a Keycloak session; not traced in this pass.

### FR-IDN-010: Directory federation by SCIM

- **Trigger / precondition:** An admin issues a per-tenant SCIM token with `POST /identity/scim-tokens`. A directory then calls `/v1/identity/scim/Users`.
- **Main flow:** The token is `<prefix>.<secret>`; only its SHA-256 hash is stored (`scim/token-domain.ts`). The SCIM routes accept the bearer token instead of a user JWT. They support list, get, create, replace, patch and delete of users, each published as `identity.scim.user.*` commands. Deleting maps to `deactivated` (`migrations/0029_users_status_scim_disabled_to_deactivated.sql`).
- **Alternate / error flows:** A revoked token is refused. Tokens are tenant-scoped by RLS (`migrations/0024_sec025_scim_tokens_rls.sql`).
- **Source (path):** `services/identity-service/src/modules/scim/routes.ts`

### FR-IDN-011: Federation to government identity providers

- **Trigger / precondition:** Admin configures SAML, or calls `/identity/gov/*`.
- **Main flow (SAML):** `PUT /v1/identity/saml/config` saves a per-tenant SAML service-provider configuration (roles `identity_admin` or `super_admin`). `GET /v1/identity/saml/metadata` serves service-provider metadata. The source names MeriPehchaan, eSign and DigiLocker as intended providers (`modules/saml/routes.ts`).
- **Main flow (gov adapters):** Aadhaar eKYC, GSTN, NIC PAN validation, UMANG, BBPS and DigiLocker routes exist. Each returns 503 `NOT_CONFIGURED` when its key is absent.
- **Alternate / error flows:** `POST /v1/identity/saml/acs` returns 501 `NOT_IMPLEMENTED`. See Gaps for the gov adapters.
- **Postcondition:** Configuration is stored. No federated sign-in completes today.
- **Source (path):** `services/identity-service/src/modules/saml/routes.ts`, `services/identity-service/src/modules/gov-integrations/routes.ts`

### FR-IDN-012: Platform operator maker-checker

- **Trigger / precondition:** A `platform_admin` or `super_admin` requests a change to a platform operator: `suspend`, `reactivate`, `role_change` or `grant`.
- **Main flow:**
  1. `POST /identity/operators/:id/requests` records a pending request (`modules/operators/commands.ts`).
  2. A different `super_admin` approves or rejects it. The requester can cancel their own request but never decide it (409 `SELF_ACTION`).
  3. The approving transaction re-checks the rules.
- **Alternate / error flows:** Nobody can act on themselves. The last active `super_admin` cannot be suspended or demoted (`LAST_SUPER_ADMIN`). A second pending request for the same operator is refused (`ALREADY_PENDING`). Direct status changes and platform role revocations that bypass this flow return 409 `OPERATOR_REQUIRES_APPROVAL`.
- **Postcondition:** The operator state changes only after a second `super_admin` approves.
- **Source (path):** `services/identity-service/src/modules/operators/domain.ts`, `services/identity-service/src/modules/operators/commands.ts`, `services/identity-service/src/modules/operators/routes.ts`

### FR-IDN-013: Break-glass emergency access

- **Trigger / precondition:** `platform_admin` or `super_admin` calls `POST /identity/break-glass` with a reason, scope and `ttlMinutes`.
- **Main flow:** The grant is active for 5 to 240 minutes. Only one active grant per user (409 `BREAK_GLASS_ALREADY_ACTIVE`). Close is idempotent and records who closed it and why. `tenant_admin` can read grants.
- **Source (path):** `services/identity-service/src/modules/breakglass/domain.ts`, `services/identity-service/src/modules/breakglass/commands.ts`, `services/identity-service/src/modules/breakglass/routes.ts`
- **Note:** ⚠ ASSUMPTION — verify what authority a grant actually confers; this pass did not trace a consumer of the grant outside the module.

### FR-IDN-014: API keys

- **Trigger / precondition:** `platform_admin`, `super_admin` or `tenant_admin` calls `/identity/api-keys`.
- **Main flow:** A key is `<prefix>.<secret>` with 32 bytes of secret entropy; only the SHA-256 hash is stored. Scopes are `resource:action` tokens. Keys can be rotated and revoked and may expire. The gateway verifies a presented key through identity-service and overwrites `x-tenant-id` with the key's tenant (`services/gateway-service/src/app.ts`, `modules/apikeys/internal-routes.ts`).
- **Source (path):** `services/identity-service/src/modules/apikeys/`

### FR-IDN-015: Device registration and step-up

- **Trigger / precondition:** `POST /v1/devices/register`, `POST /v1/devices/step-up`.
- **Main flow:** Registration mints a device trust token and stores only its hash. Step-up checks the device id and trust token for the caller and returns a `stepUpToken` valid for 5 minutes.
- **Source (path):** `services/identity-service/src/modules/devices/routes.ts`
- **Note:** See Gaps: the step-up token is not persisted and no service validates it.

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-IDN-001 | The tenant of an authenticated request comes from the signed `tid` claim (or the signed legacy `tenantId` claim). A client-supplied `x-tenant-id` is not trusted for a Keycloak (RS256) token; the header fallback exists only under the dev or test allow-list in FR-IDN-002. Unauthenticated public routes take a tenant from the query or header (FR-IDN-002 note). | `packages/auth/src/index.ts`, `packages/auth/src/plugin.ts` |
| BRL-IDN-002 | In enforce mode, the gateway overwrites or deletes `x-tenant-id` and `x-actor-id` from the verified token, so a forged header cannot survive. In `audit` and `off` modes it does not touch headers; services still re-verify the token and ignore the header for RS256. | `services/gateway-service/src/jwt-edge.ts` |
| BRL-IDN-003 | Production accepts RS256 only. HS256 is a dev and test convenience and is refused in production. | `packages/auth/src/index.ts`, `packages/auth/src/context.ts` |
| BRL-IDN-004 | The `x-internal` path is the only privileged header-trusting path. It requires `x-internal: 1`, a truthy `x-tenant-id`, and `x-service-secret` equal to `INTERNAL_SERVICE_SECRET` in constant time. It then trusts the `x-tenant-id` header and grants seven roles: `super_admin`, `tenant_admin`, `dept_head`, `officer`, `auditor`, `citizen`, `service_account`. Services refuse to start in production without the secret. The gateway strips `x-internal`, `x-internal-secret`, `x-internal-caller`, `x-service-secret` and `x-gateway-request` from client requests. | `packages/auth/src/plugin.ts`, `services/gateway-service/src/app.ts` |
| BRL-IDN-005 | Identity tables enforce row-level security on `tenant_id` with `FORCE ROW LEVEL SECURITY`. | `services/identity-service/migrations/0012_rls_tenant_isolation.sql` |
| BRL-IDN-006 | Least privilege: a tenant admin cannot grant platform roles, cannot grant an admin-tier role they do not hold, and cannot change their own roles or status. | `services/identity-service/src/modules/users/grantable-roles.ts`, `services/identity-service/src/modules/users/commands.ts` |
| BRL-IDN-007 | Anti self-escalation in DB RBAC: a non-platform admin may confer only permissions they already hold; reserved keys need platform authority. | `services/identity-service/src/modules/rbac/domain.ts` |
| BRL-IDN-008 | Maker-checker: operator changes need a different `super_admin` to approve. The last active `super_admin` is protected. The last active tenant admin is protected. | `services/identity-service/src/modules/operators/domain.ts`, `services/identity-service/src/modules/users/commands.ts` |
| BRL-IDN-009 | Secrets at rest are hashed or encrypted: API keys and SCIM tokens (SHA-256), device trust tokens (hash), MFA secrets (AES-256-GCM). | `services/identity-service/src/modules/apikeys/domain.ts`, `services/identity-service/src/modules/scim/token-domain.ts`, `services/identity-service/src/shared/mfa-crypto.ts` |
| BRL-IDN-010 | A role is checked by exact string match against the token `roles`; `hasAnyRole` has no implicit super-admin fast path. `checkPermission` has a `super_admin` fast path. | `packages/auth/src/index.ts`, `packages/auth/src/permissions.ts` |
| BRL-IDN-011 | The gateway exposes `/api/identity` as a public prefix, so identity-service must authenticate its own routes. It does so with `authPlugin`; only routes marked public opt out. | `packages/types/src/gatewayPublic.ts`, `services/identity-service/src/app.ts` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `users.users` | `id`, `tenant_id`, `email`, `name`, `emp_code`, `status`, `mfa_enabled`, `keycloak_user_id`, `version` | `status` in `active`, `suspended`, `locked`, `deactivated`. | `services/identity-service/src/modules/users/schema.ts` |
| `users.service_accounts` | `tenant_id`, `name`, `scopes`, `rotated_at`, `status` | Table exists. ⚠ ASSUMPTION — verify it has a live write path. | `services/identity-service/src/modules/users/schema.ts` |
| `rbac` roles, permissions, grants, assignments | `tenant_id`, `key`, `name`, `is_system`, `version` | Per tenant. | `services/identity-service/src/modules/rbac/schema.ts` |
| `sessions.sessions` | `ip`, `device`, `mfa_method`, `trusted`, `status`, `expires_at` | Session id equals Keycloak `sid` for self-created rows. | `services/identity-service/src/modules/sessions/schema.ts` |
| `mfa.configs` | `user_id`, `method`, `secret` (encrypted), `enabled`, `failed_attempts`, `locked_until` | Secret is never stored in clear. | `services/identity-service/src/modules/mfa/schema.ts` |
| `apikeys`, `scim` tokens, `breakglass` grants, `devices`, `webauthn`, `saml.tenant_config` | See module schema files | Each tenant scoped. | `services/identity-service/src/modules/*/schema.ts` |
| Operator change requests | kind, status, requester, decider | Migration 0028. | `services/identity-service/migrations/0028_operator_change_requests.sql` |
| Commands | `identity.user.create`, `.update`, `.deactivate`, `identity.user.roles.set`, `identity.user.reset_password`, `identity.session.create`, `.revoke`, `.revoke_all`, `.reveal_ip`, `identity.mfa.*`, `identity.scim.user.*`, `identity.rbac.*`, `identity.apikey.*`, `identity.device.upsert`, `identity.operator.request`, `.decide`, `.cancel` | Applied by identity-service consumers. | `services/identity-service/src/topics.ts` |
| Events emitted | `identity.user.created`, `.updated`, `.deactivated`, `identity.session.created`, `.revoked`, `.revoked_all`, `identity.user.password_reset_requested`, `identity.mfa.enabled`, `identity.rbac.role.created`, `.permission.created`, `.permission.granted`, `.permission.revoked`, `.role.assigned`, `.role.revoked` | A source search of `services/*/src` found no consumer of these events outside identity-service. | `services/identity-service/src/topics.ts` |
| Event consumed | `tenant.tenant.onboarded` | Creates the bootstrap administrator. | `services/identity-service/src/modules/tenant-onboard/consumer.ts` |

## API surface

The gateway forwards `/api/identity` without a bearer check; identity-service enforces auth itself. Role lists are the arrays in each routes file.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST, GET | `/identity/users`, `/identity/users/:id`, `/identity/users/search`, `/identity/users/directory` | Create, read, list, search users | User admin roles; own record readable | `modules/users/routes.ts` |
| PATCH, DELETE | `/identity/users/:id`, `/identity/users/:id/status` | Update, change status, delete | User admin roles | `modules/users/routes.ts` |
| POST | `/identity/users/bulk`, `/identity/users/:id/password-setup-link`, `/identity/users/password-setup-links` | Bulk onboard, password setup links | User admin roles | `modules/users/onboarding-routes.ts` |
| PUT, GET | `/identity/users/:id/roles`, `/identity/users/grantable-roles`, `/identity/users/:id/realm-roles` | Realm role change and read | User admin roles | `modules/users/onboarding-routes.ts` |
| POST | `/identity/password-setup/redeem` | Set a password from a link | Public, rate limited 10 per minute | `modules/users/onboarding-routes.ts` |
| GET, PUT | `/identity/onboarding-settings` | Tenant onboarding switch | GET user admin; PUT platform roles | `modules/users/onboarding-routes.ts` |
| POST | `/identity/users/:id/keycloak-reconcile`, `/identity/users/:id/sessions/revoke-all`, `/identity/users/:id/reset-password` | Repair link, revoke, reset | User admin roles | `modules/users/routes.ts` |
| POST, GET, DELETE | `/identity/rbac/roles`, `/permissions`, `/roles/:id/permissions`, `/roles/:id/assignments`, `/users/:userId/effective` | DB RBAC | RBAC admin roles; effective access readable by self | `modules/rbac/routes.ts` |
| POST, GET, DELETE | `/identity/sessions`, `/identity/sessions/:id`, `/identity/sessions/:id/reveal-ip` | Sessions | Self, admin, `security_admin` for reveal | `modules/sessions/routes.ts` |
| POST | `/identity/users/:id/mfa`, `/identity/mfa/setup`, `/identity/mfa/verify` | MFA | Self; admin for others | `modules/mfa/routes.ts` |
| GET, POST, DELETE, PATCH | `/v1/identity/webauthn/*` | WebAuthn | Authenticated user | `modules/webauthn/routes.ts` |
| GET, POST, PUT | `/v1/identity/saml/metadata`, `/acs`, `/config` | SAML | Config: `identity_admin`, `super_admin`; ACS returns 501 | `modules/saml/routes.ts` |
| GET, POST, PUT, PATCH, DELETE | `/v1/identity/scim/Users`, `/ServiceProviderConfig` | SCIM | SCIM bearer token | `modules/scim/routes.ts` |
| POST, GET | `/identity/scim-tokens`, `/identity/scim-tokens/:id/revoke` | SCIM token admin | Admin roles | `modules/scim/routes.ts` |
| POST, GET, DELETE | `/identity/api-keys`, `/:id/rotate`, `/verify` | API keys | Admin roles | `modules/apikeys/routes.ts` |
| GET | `/identity/internal/user-summaries`, `/tenant-admins`, `/users/:id/email`, `/users/:id/status`, `/role-holders` | Internal reads | `super_admin` | `modules/users/internal-routes.ts` |
| POST, GET | `/identity/break-glass`, `/:id`, `/:id/close` | Break-glass | Create and close: `platform_admin`, `super_admin`; read adds `tenant_admin` | `modules/breakglass/routes.ts` |
| GET, POST | `/identity/operators`, `/requests`, `/candidates`, `/:id/requests`, `/requests/:id/approve`, `/reject`, `/cancel` | Operator maker-checker | Platform roles; decide: `super_admin` | `modules/operators/routes.ts` |
| GET | `/identity/security/summary` | Security summary | Admin roles, rate limited | `modules/security-summary/routes.ts` |
| POST | `/v1/devices/register`, `/v1/devices/step-up` | Devices | Authenticated user | `modules/devices/routes.ts` |
| POST | `/v1/sync/push`, `/v1/sync/pull` | Offline sync mailboxes | Role map per mailbox | `modules/sync/routes.ts` |
| POST, GET | `/identity/gov/*` | Government adapters | `identity_admin`, `super_admin`, `platform_admin` | `modules/gov-integrations/routes.ts` |

Paths in the Source column are relative to `services/identity-service/src/`.

## Non-functional requirements

| ID | Category (performance, security, audit, availability, accessibility, i18n) | Requirement | Verification |
|---|---|---|---|
| NFR-IDN-001 | Availability | Tier 0: 99.95% availability, p95 token validation under 150 ms, zero auth bypass (`docs/runbooks/identity.md`). | Runbook SLO; ⚠ ASSUMPTION — verify the figures are measured on a dashboard. |
| NFR-IDN-002 | Security | RS256 with issuer and audience checks; production fails closed when no audience is set (`packages/auth/src/index.ts`). | Unit tests in `packages/auth`. |
| NFR-IDN-003 | Security | Realm access token life 1800 s, SSO idle 1800 s, SSO max 28800 s, brute-force protection with failure factor 5, password policy 12 characters with upper, lower, digit, special, history 5 (`infra/keycloak/civitasone-realm.json`). | Realm import review. |
| NFR-IDN-004 | Security | Request body cap 1 MiB; rate limits on password redeem, reset and security summary. | Route tests. |
| NFR-IDN-005 | Security | Boot guards: no HS256 or dev posture in production; `INTERNAL_SERVICE_SECRET` required (`packages/auth/src/plugin.ts`). | Boot tests. |
| NFR-IDN-006 | Audit | Privilege elevation through `x-internal` is logged with caller, tenant and path, never the secret. Mutations flow through audited commands. | Log review. |
| NFR-IDN-007 | Availability | Revocation denylist fails open on Redis errors. Revocation can therefore lag during a Redis outage (`packages/auth/src/denylist.ts`). | Accepted risk; owner to confirm. |
| NFR-IDN-008 | Availability | A Keycloak outage causes platform-wide 401s that fail closed (`docs/runbooks/identity.md`). | Game-day; the runbook records none. |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept, psu, section8, msme, education | None found in identity source. Silo tenants use a dedicated database per `docs/architecture/MULTI-TENANCY.md`, but identity-service itself has no silo routing in the files read. | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-IDN-001 | Given a PKCE verifier or state mismatch at callback, when the browser returns, then sign-in fails and auth cookies are cleared. | FR-IDN-001 |
| AC-IDN-002 | Given a valid RS256 token for tenant A and header `x-tenant-id` of tenant B, when called through the gateway in enforce mode, then the service sees tenant A. In `audit` or `off` mode the service still sees tenant A, because it ignores the header for RS256. | FR-IDN-002, BRL-IDN-002 |
| AC-IDN-003 | Given a valid RS256 token with no `tid`, when called directly on a service with a tenant header, then the context tenant is empty and RLS returns no rows. | FR-IDN-002, BRL-IDN-001 |
| AC-IDN-004 | Given production mode, when an HS256 token is presented, then it is refused. | FR-IDN-002, BRL-IDN-003 |
| AC-IDN-005 | Given a `tenant_admin`, when it requests the roles `super_admin` or `tenant_admin` for a user, then the whole request is refused. | FR-IDN-005 |
| AC-IDN-006 | Given a `tenant_admin` without `finance_admin`, when it grants `finance_admin`, then the request is refused with `CALLER_LACKS_ROLE`. | FR-IDN-005 |
| AC-IDN-007 | Given a user, when they change their own roles or status, then the call returns 409. | FR-IDN-003, FR-IDN-005 |
| AC-IDN-008 | Given a revoked session, when its still-valid token is used on any service, then the service returns 401 "Session has been revoked". | FR-IDN-007 |
| AC-IDN-009 | Given five wrong TOTP codes, when a sixth is sent, then the account is locked for the lockout window. | FR-IDN-008 |
| AC-IDN-010 | Given a pending operator request by user X, when X tries to approve it, then the call returns 409 `SELF_ACTION`. | FR-IDN-012 |
| AC-IDN-011 | Given one active `super_admin`, when a request would suspend or demote them, then it is refused with `LAST_SUPER_ADMIN`. | FR-IDN-012 |
| AC-IDN-012 | Given break-glass TTLs of 4 and 300 minutes, when each grant is created, then both are refused; 5 to 240 is accepted. | FR-IDN-013 |
| AC-IDN-013 | Given a request carrying `x-internal: 1` with a wrong `x-service-secret`, when it reaches a service, then it returns 401. | BRL-IDN-004 |
| AC-IDN-014 | Given a new tenant is onboarded, when `tenant.tenant.onboarded` is consumed twice, then one admin user exists. | FR-IDN-004 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| SAML assertion handling | stub: ACS returns 501 `NOT_IMPLEMENTED`; no signature validation or session link | `services/identity-service/src/modules/saml/routes.ts` |
| NIC SSO and ePramaan federation | missing: no ePramaan sign-in code found. Matches for the term are in an assessment doc and an admin-service test, not in identity-service. NIC appears only as a PAN-validation stub | `services/identity-service/src/modules/gov-integrations/routes.ts` |
| DigiLocker federation | stub: authorize and pull-document routes are gov-integration adapters, not sign-in federation | `services/identity-service/src/modules/gov-integrations/routes.ts` |
| Government adapters return fixed data | stub: when a key env var is set the handlers return fixed values (for example `verified: true`, "Verified Entity") without calling the provider. Do not rely on these for verification | `services/identity-service/src/modules/gov-integrations/routes.ts` |
| Step-up token | partial: minted as a random UUID, not stored, and no service validates it; only the gateway forwards the header | `services/identity-service/src/modules/devices/routes.ts`, `services/gateway-service/src/app.ts` |
| MFA methods | partial: only TOTP is implemented; the enable command accepts `sms` and `email` with no sender path found | `services/identity-service/src/modules/mfa/commands.ts` |
| MFA enforcement at sign-in | ⚠ ASSUMPTION — verify: no source in this pass ties `mfa_enabled` to the Keycloak browser flow; the realm export shows no OTP policy type | `infra/keycloak/civitasone-realm.json` |
| Runbook names a login endpoint | drift: `docs/runbooks/identity.md` shows `POST /api/identity/login`, but identity-service has no login route; sign-in is the web app OIDC flow | `docs/runbooks/identity.md`, `apps/web/src/app/api/auth/login/route.ts` |
| Realm roles versus gates in other modules | partial: source comments admit some modules have no realm role a tenant admin can obtain | `services/identity-service/src/modules/tenant-onboard/consumer.ts` |
| DB RBAC consumption | ⚠ ASSUMPTION — verify: comments say platform authority is read from the token, so the DB RBAC tables may not drive other services' gates | `services/identity-service/src/modules/rbac/domain.ts` |
| Identity events have no consumers | partial: no consumer outside identity-service found by search | `services/identity-service/src/topics.ts` |
| Denylist TTL default | partial: default 3600 s is independent of the realm token life (1800 s); the two are not mechanically linked | `packages/auth/src/denylist.ts`, `infra/keycloak/civitasone-realm.json` |
| `x-internal` elevation | partial: any holder of the service secret receives seven roles including `super_admin`; one shared secret across the fleet | `packages/auth/src/plugin.ts` |
| Dev-login route | risk: `apps/web/src/app/api/auth/dev-login` mints HS256 demo tokens, gated by `isDevLoginEnabled`. It must be off in production | `apps/web/src/app/api/auth/dev-login/route.ts` |
| Game-day for identity failure modes | missing: runbook records no game-day | `docs/runbooks/identity.md` |
| Open UI gap items | partial: `GAP-IDENTITY-HOME-03` is marked interim in the ledger and needs a backend decision | `docs/gap-ledger/identity.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | WebAuthn verification depth and whether it yields a Keycloak session. | Platform/Identity | open |
| 2 | Whether MFA is enforced at the Keycloak login, or only recorded in identity-service. | Platform/Identity | open |
| 3 | Whether `users.service_accounts` has a live write path. | Platform/Identity | open |
| 4 | Whether the SLO figures in the runbook are measured. | SRE | open |
| 5 | Whether the fail-open denylist is an accepted risk for the Tier 0 target. | Security Engineering | open |
| 6 | Whether DB RBAC tables drive any service gate. | Platform/Identity | open |
| 7 | Intended federation route for NIC SSO and ePramaan (Keycloak identity broker or SAML). | Product, Security Engineering | open |
| 8 | What authority a break-glass grant confers outside its own module. | Security Engineering | open |
| 9 | Whether TOTP replay rejection is persisted per user. | Platform/Identity | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft grounded in identity-service, packages/auth and the gateway |
