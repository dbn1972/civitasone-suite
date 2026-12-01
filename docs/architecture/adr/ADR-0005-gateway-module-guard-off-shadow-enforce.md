---
title: "ADR-0005: Gateway module guard with off, shadow and enforce modes"
doc_type: explanation
status: "Accepted (partially implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - services/gateway-service/src/module-guard.ts
  - docs/product/ENTITLEMENT-MODULE-CATALOGUE.md
  - docs/architecture/SYSTEM-ARCHITECTURE.md
  - packages/module-licence/src/index.ts
  - docs/DEFECT-REMEDIATION-REPORT.md
---

# ADR-0005: Gateway module guard with off, shadow and enforce modes

- **Status:** Accepted (partially implemented)
- **Related:** [ADR-0004](ADR-0004-rs256-jwt-tid-claim-and-internal-service-secret.md); `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md`

## Context

Tenants buy different module sets (MSME, Government, PSU, standalone SmartTransfer). Entitlement must be enforced where a bypass is hardest, and rollout across live tenants must be reversible without an outage.

## Decision

The gateway is the single enforcement point; the web `ModuleGate` is a UX gate only.

- **Source of truth:** the admin-service composition projection (`GET /v1/admin/composition/internal/:tenantId/modules`), which also carries the tenant's enforcement mode (`services/gateway-service/src/module-guard.ts`, header comment).
- **Route registry:** `ROUTE_TO_MODULE` maps gateway route names to module keys (`module-guard.ts:60`); HRMS sub-routes resolve through `hrms-subroute-map.ts`. Public, health, auth and platform routes always pass.
- **Per-tenant modes:** `off` (legacy behaviour, fail OPEN on every ambiguous signal; the default), `shadow` (compute the enforce decision, log and count `module_guard_would_deny_total`, then allow), `enforce` (fail CLOSED: 403 `MODULE_DISABLED`, or 503 `MODULE_GUARD_UNAVAILABLE` when admin is unreachable). A last-known enforce mode is retained past the cache TTL so an outage does not silently relax an enforcing tenant.
- **Process switches:** `COMPOSITION_ENFORCEMENT=on` (process-wide per-module mode), `GATEWAY_TENANT_MODULE_MODE=on` (choose per tenant), `MODULE_SOURCE`. With them unset the legacy coarse allow-list applies.
- `@civitasone/module-licence` applies the same check to service-to-service calls when `MODULE_LICENCE_CHECK=on` (default off).

## Consequences

Positive: shadow mode lets operators soak a tenant before flipping, and the guard never relaxes a decision the legacy path would refuse.

Known debt:

- **Enforcement is off by default.** Both gateway switches default unset, so effective behaviour is the legacy fail-open list. Live pilot values were not checked (SAD assumption 3).
- **Tenant is read from the inbound `x-tenant-id` header** before identity is re-derived, so with edge verify `off` or `audit` the tenant is client-controlled at decision time (DEF-05, High).
- **Four disconnected entitlement stores** (composition profiles and bundles, the MSME manifest in `msme-modules.ts`, subscription plans in tenant-service, legacy `config.admin_module_configs`); which wins depends on four env switches. Three module vocabularies (composition, gateway, web) are reconciled by parity tests. Thirteen gateway routes are uncatalogued (DEF-37).
- Web `ModuleGate` fails open when enablement is unknown. The per-process module cache is invalidated across replicas only by a 60 s TTL.
