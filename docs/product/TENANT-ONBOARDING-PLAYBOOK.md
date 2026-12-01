---
title: "Tenant Onboarding Playbook"
doc_type: how-to
status: draft
owner: Product / Platform (customer-facing timeline is a ⚠ PROPOSAL pending owner sign-off)
segments: [govt_dept, psu, section8, msme]
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - docs/runbooks/tenant.md
  - docs/runbooks/billing.md
  - docs/product/SEGMENT-CATALOGUE.md
  - docs/product/ENTITLEMENT-MODULE-CATALOGUE.md
  - docs/operations/DR-BCP-PLAN.md
  - services/tenant-service/src/modules/tenant/onboard.ts
  - services/tenant-service/src/modules/tenant/placement-policy.ts
  - services/tenant-service/src/modules/tenant/routes.ts
  - services/tenant-service/src/modules/quotas/schema.ts
  - services/tenant-service/src/modules/plans/schema.ts
  - services/admin-service/src/modules/composition/routes.ts
  - services/billing-service/src/modules/usage/schema.ts
---

# Tenant Onboarding Playbook

> **Scope.** Section A-C (mechanics) is derived from code and runbooks and marked ASSUMPTION - verify where not confirmed. **Section D (customer-facing timeline) is a ⚠ PROPOSAL** for owner sign-off. Commercial terms are in `SLA-SUPPORT-TERMS.md` and `PRICING-EDITION-CATALOGUE.md` (both proposals).

## A. What actually happens when a tenant is created

One call, `POST /v1/tenant/onboard` (`routes.ts:185`), runs `createTenantPipeline` (`onboard.ts`). It does **no Postgres writes itself** (CQRS write-path rule); it publishes two commands and returns 202 Accepted with a `correlationId`:

1. `tenant.tenant.create` - consumer writes the tenant row (status `draft`), emits `tenant.tenant.created`.
2. `tenant.tenant.onboard` - consumer activates the tenant (`draft` to `active`), emits `tenant.tenant.onboarded`.
3. Downstream seeds fire on `tenant.tenant.onboarded`: **finance-worker seeds the chart of accounts**; **identity-worker provisions the first admin user** (from `adminEmail` / `adminName`).

Both commands are idempotent (`messageId`), so retrying the route is safe. Poll with `GET /v1/tenants/:tenantId`.

Request body (`OnboardTenantBody`): `name`, `domain`, `edition`, `region`, `residency`, `adminEmail`, `adminName`, optional `settings`, optional `profile`.

## B. Decisions to make before calling the API

### B.1 Edition and segment profile

`edition` accepted by the pipeline: `small_office | psu | govt | private | ngo | section8 | cooperative`. `profile` selects a profile inside the edition; absent means the edition default (`resolveProfileCode`). Map the customer to a real segment (`SEGMENT-CATALOGUE.md`):

| Customer | edition | profile_code | Active in code? | Notes |
|---|---|---|---|---|
| Government department | `govt` | `govt_dept` | Yes | Cash basis, `govt_in` pack, shared-pool by default |
| Block/tehsil/section office | `govt` | `govt_small_office` | Yes | Composes on onboard (shadow); onboarding step `ddo-allotment` |
| PSU / Board | `psu` | `psu` | Yes | Accrual, `commercial_in`, `cag_caro` audit profile; silo recommended |
| Section 8 company | `section8` | `section8` | Yes | Accrual + fund accounting, `nonprofit_in` |
| MSME | `small_office` | `small_office` | **No (`active: false`)** | No distinct `msme` key; behaves as legacy until activated. Do not onboard paying MSME customers until activated |
| Education / University | none | none | **Not built** | Do not offer |

Profile behaviour is gated by `TENANT_PROFILES_ENABLED` (default off). With it off, every tenant resolves to `LEGACY_SETTINGS` (cash basis, govt chart). Confirm the flag state on the target environment first (ASSUMPTION - verify).

### B.2 Isolation tier (pool vs silo)

Tier is decided by the pure function in `placement-policy.ts` from the edition, using env `TENANT_PLACEMENT_POLICY`, for example `{"version":"2026-07-01","mapping":{"govt":"silo","psu":"silo"}}`. Any edition not mapped, or unset/malformed env, falls back to **`pool`** (shared DB + RLS). The result and its provenance are stored as `isolation_tier`, `policy_version`, `policy_reason` (`policy_mapped` or `fallback_default`).

- **Pool**: shared per-service DB with row-level security; default. Suits `section8`, `small_office`, `govt_small_office`.
- **Silo**: dedicated DB per tenant. DSN is held as a secret-manager reference (`db_dsn_ref`), never plaintext; optional per-tenant key reference `kms_key_ref`. The install-service provisions the silo DB (runbook: "Silo tenant DB not provisioned" if install-service is down). Suits `psu` and sovereign-leaning `govt_dept`.
- Manual override: `PATCH /v1/tenants/:tenantId/isolation` (routes.ts:146).
- **Pilot reality:** the pilot runs one host with shared Postgres; dedicated RDS-per-tenant and sovereign tiers are **not built** (`DR-BCP-PLAN.md` section 2). A silo tenant on the pilot gets a separate database on the same host, not a separate failure domain. Say so to customers.
- There is no profile-to-tier binding in source; the "natural tier" in the segment catalogue is a product recommendation.

### B.3 Plan and module entitlement

- Plans live in `plans.plans` (tenant-service): `code`, `edition` (**enum only `small_office | psu | govt_dept`**; no `section8`), `maxUsers`, `maxStorageGb`, `enabledModules`, `catalogueModules`, `priceMinor` (paise), `billingCycle` (`monthly | quarterly | annual`). Prices are effective-dated in `plan_prices` with `gstRateBps` default 1800 (18%).
- Apply the plan: `POST /v1/admin/composition/apply-plan` (admin-service) with `tenantId`, `moduleIds`, `profileCode`. This resolves the plan to catalogue modules plus hard dependencies (`plan-modules.ts`) and writes the tenant entitlement.
- Profiles with `composeOnOnboard: true` (`govt_small_office`, `psu`, `section8`) compose their default bundle automatically in **shadow** enforcement mode; `govt_dept` is `false` (legacy untouched).
- Enforcement mode per tenant (off, shadow, enforce): `PUT /v1/admin/composition/:tenantId/enforcement-mode`. Onboarding never sets `enforce`. Promotion to `enforce` is a manual step after a clean shadow soak; check the open route-mapping gaps in `ENTITLEMENT-MODULE-CATALOGUE.md` section 2 first (`revenue`, `works`, `meetings` would 403 under enforce).
- Process switches that decide whether the gateway honours this at all: `COMPOSITION_ENFORCEMENT`, `GATEWAY_TENANT_MODULE_MODE`, `MODULE_SOURCE` (ASSUMPTION - verify live values).

### B.4 Quotas

`PATCH /v1/tenant/:tenantId/quotas` (routes.ts:211). Resources: `users`, `storage_gb`, `api_calls_daily`, `documents`. Seed them from the plan (`maxUsers`, `maxStorageGb`).

## C. Provisioning checklist (operator)

| # | Step | How | Verify |
|---|---|---|---|
| 1 | Confirm domain eligibility and contract/PO | Commercial | Signed order form |
| 2 | Choose edition, profile, tier, plan (B.1-B.3) | Table above | Recorded in order form |
| 3 | Check environment flags | `TENANT_PROFILES_ENABLED`, `TENANT_PLACEMENT_POLICY`, enforcement envs | Values noted |
| 4 | Onboard | `POST /v1/tenant/onboard` | 202; capture `correlationId` and `tenantId` |
| 5 | Wait for activation | `GET /v1/tenants/:tenantId` | status `active` (not stuck `provisioning`; see tenant.md FM-02) |
| 6 | Silo only: provision DB | install-service status `GET /v1/install/status/:tenantId` | `dbStatus` ready; `db_dsn_ref` set |
| 7 | Identity: first admin and Keycloak | identity-worker consumes `tenant.tenant.onboarded` | Admin can log in; token carries tenant claim `tid` |
| 8 | Finance seed | finance-worker seeds CoA from the profile (`coa_template`) | `gl.finance_settings` row matches profile (basis, pack) |
| 9 | Apply plan and entitlement | `POST /v1/admin/composition/apply-plan` | `GET /v1/admin/composition/my-modules` lists expected modules |
| 10 | Set quotas | `PATCH .../quotas` | Values match plan |
| 11 | Segment onboarding step | `govt_dept` municipal-pack; `govt_small_office` ddo-allotment (profile `onboardingSteps`) | Step marked complete in admin |
| 12 | Seed data / go-live data load | Customer masters via data-migration tooling (tenant-service `data-migration` module) | Reconciled counts |
| 13 | Billing subscription | Create subscription in billing-service for the plan; usage metering via `POST /v1/billing/usage`, read via `GET /v1/billing/tenants/:id/usage` | Subscription `active` (not stuck `pending_activation`; billing FM-05) |
| 14 | Backup coverage | Confirm the tenant's databases are in `scripts/ops/backup-databases.sh`; for PII, confirm key backup | Gap DR-9 acknowledged in writing for pilot |
| 15 | Smoke test and handover | Login, one workflow per enabled module | Signed UAT acceptance |

Notes and caveats:
- Step 7: `tenant.md` lists a Keycloak realm creation step ("`keycloak_realm`") and a stuck-state triage on it, but `onboard.ts` documents only the first-admin seed in its pipeline. Whether a per-tenant realm is created or one shared realm with a `tid` claim is used is **ASSUMPTION - verify**. A prior defect existed where users lacked the tenant attribute that maps to the `tid` claim; always confirm a fresh token carries `tid`.
- Billing mechanics (from `billing.md`): Razorpay payment collection, NIC e-invoice (IRN), dunning with suspension on `billing.dunning.exhausted`, usage metering tables `billing_usage_events` and monthly `billing_usage_aggregates` (`metric_key`, `period_month`). Metering is recorded; per-metric overage pricing is not defined in code and is a commercial decision (see pricing catalogue).
- Tenant records are never deleted, only suspended (`POST /v1/tenants/:tenantId/suspend`).
- Rollback of a failed onboarding: re-trigger is idempotent; stuck creates are redriven from the tenant-worker DLQ (tenant.md FM-02).

## D. Customer-facing onboarding timeline (⚠ PROPOSAL)

Durations are proposals for sign-off, not commitments; they assume the customer supplies data and decisions on time.

| Phase | Week | What happens | Customer owner | Exit gate |
|---|---|---|---|---|
| 0. Contract | before W0 | Order form, edition, plan, domain verification (`.gov.in` / `.nic.in` or organisation proof) | Procurement / Head of office | Signed PO |
| 1. Kickoff and discovery | W1 | Confirm segment profile, modules, org hierarchy, number of users, statutory settings (pay rules, GST, TDS, FCRA where relevant) | Project sponsor | Signed configuration sheet |
| 2. Provision | W1 (1-2 working days) | Steps 4-10 of section C; first admin invited | Customer IT nominee | Admin login confirmed |
| 3. Configure | W2-W3 | Org hierarchy, roles, workflow approvals, chart of accounts review, segment onboarding step | Finance / HR leads | Configuration sign-off |
| 4. Data load | W3-W4 | Master data, opening balances, employees; reconciliation | Data owners | Reconciliation report accepted |
| 5. Train | W4-W5 | Role-based training, admin training | Department heads | Attendance and sandbox exercise |
| 6. UAT | W5-W6 | Scripted scenarios per module; defects triaged | UAT lead | Signed UAT acceptance |
| 7. Go-live | W7 | Switch to production use; hypercare 2 weeks | All | Go-live confirmation |
| 8. Hypercare and handover | W7-W9 | Daily check-in, then support plan takes over | CivitasOne + customer | Handover to support |

Typical elapsed time: about 6-9 weeks, shorter for `govt_small_office` and `section8` (fewer modules) and longer for `psu` (silo plus commercial finance and statutory pack). ⚠ PROPOSAL.

Customer responsibilities: nominate a sponsor and admin; provide clean master data; attend training; complete UAT on time; confirm statutory parameters.

### D.1 What to tell the customer about the pilot (honesty clause)

Until HA and PITR exist (`DR-BCP-PLAN.md`): the environment is a pilot/UAT service on a single host, backups are daily logical dumps with partial coverage, restore is manual, and no availability SLA applies. Production go-live on this infrastructure should be a written, owner-approved exception.
