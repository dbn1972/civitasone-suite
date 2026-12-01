---
title: "ADR-0004: RS256 JWT identity with a tid tenant claim, and a shared secret for service-to-service"
doc_type: explanation
status: "Accepted (implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - packages/auth/src/index.ts
  - packages/auth/src/plugin.ts
  - packages/auth/src/context.ts
  - services/gateway-service/src/jwt-edge.ts
  - docs/specs/identity/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
---

# ADR-0004: RS256 JWT identity with a tid tenant claim, and a shared secret for service-to-service

- **Status:** Accepted (implemented)
- **Related:** [ADR-0001](ADR-0001-per-service-postgres-force-rls.md), [ADR-0005](ADR-0005-gateway-module-guard-off-shadow-enforce.md)

## Context

Tenant identity drives RLS (ADR-0001), entitlement (ADR-0005) and audit. If the tenant can be asserted by the caller (a header, or a token signed with a shared secret) isolation collapses. Early development used HS256 demo tokens.

## Decision

- **Keycloak OIDC, RS256 only in production.** `verifyJwt` (`packages/auth/src/index.ts`) verifies against the realm JWKS with `algorithms: ["RS256"]`, checks issuer and audience, and fails closed if the audience is unset (SAST-004). `JWT_ALGORITHM=HS256` is a fatal misconfiguration in production (SEC-1, `resolveAlgorithm`); it is allowed only when `NODE_ENV` is explicitly dev or test. Any unset or unknown `NODE_ENV` is treated as production.
- **Tenant comes from the signed `tid` claim** (custom user-attribute mapper in Keycloak), with roles in `roles` and session in `sid`. Resolution order: signed `tid`, signed legacy `tenantId`, and the `x-tenant-id` header only in dev or test with an HS256 token.
- **The gateway re-derives identity.** With `GATEWAY_JWT_EDGE_VERIFY=true` (default; `audit` and `off` exist) it verifies the token, strips internal headers, and overwrites `x-tenant-id` from `tid` and `x-actor-id` from `sub`. Each service's `authPlugin` verifies the token again.
- **Service-to-service uses `x-internal: 1` plus the `x-service-secret` header, checked against the `INTERNAL_SERVICE_SECRET` env var.** The `authPlugin` refuses to start in production without the secret and rejects `x-internal` calls whose secret does not match (compared with `timingSafeEqual`, `packages/auth/src/context.ts`); elevation is logged with the caller name.

## Consequences

Positive: the engine-level tenant is a cryptographically signed claim; HS256 cannot leak into production.

Known debt:

- **One fleet-wide secret.** `INTERNAL_SERVICE_SECRET` grants seven roles including `super_admin` in every service; one leak is full platform authority (DEF-14, High). Per-service secrets or scoped signed service tokens are the remediation.
- **Edge verify `off` or `audit`** leaves the tenant client-controlled at module-guard time (DEF-05; see ADR-0005).
- **Step-up and MFA.** The step-up token is a random UUID, never stored or validated (DEF-23); only TOTP MFA exists.
- `apps/web/src/app/api/auth/dev-login` mints HS256 demo tokens and must be off in production. SAML ACS returns 501; ePramaan and DigiLocker federation are missing or stubbed.
- `docs/API-GUIDE.md` is stale: it documents a `tenant_id` claim and 5 minute tokens; code uses `tid` and 1800 s.
- Live values of `GATEWAY_JWT_EDGE_VERIFY` on the pilot were not checked (SAD assumption 3).
