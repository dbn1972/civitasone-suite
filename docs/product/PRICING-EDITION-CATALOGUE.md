---
title: "Pricing and Edition Catalogue (Draft Proposal)"
doc_type: reference
status: draft-proposal
owner: Product / Commercial (sign-off: Owner)
segments: [govt_dept, psu, section8, msme]
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - docs/product/SEGMENT-CATALOGUE.md
  - docs/product/ENTITLEMENT-MODULE-CATALOGUE.md
  - docs/runbooks/billing.md
  - docs/runbooks/tenant.md
  - services/tenant-service/src/modules/plans/schema.ts
  - services/billing-service/src/modules/usage/schema.ts
  - packages/schemas/src/module-catalogue.ts
---

# Pricing and Edition Catalogue

> **DRAFT PROPOSAL - NOT A PRICE LIST.** The edition structure and module mapping are derived from the real catalogues. **Every price point (INR), discount, per-unit rate and overage below is a ⚠ PROPOSAL for owner / product sign-off.** No price in this file is committed, tested against market, or approved. Nothing here may be quoted to a customer.

## 1. How pricing maps to the platform

Platform mechanics (real, from code):

- Plans: `plans.plans` in tenant-service. Fields: `edition` (enum **`small_office | psu | govt_dept` only**), `maxUsers`, `maxStorageGb`, `catalogueModules`, `priceMinor` (paise), `billingCycle` (`monthly | quarterly | annual`).
- Prices: `plan_prices`, effective-dated and append-only, `subjectKind` is `plan` or `addon` (addon key = catalogue module id), `currency` INR, `gstRateBps` default 1800 (18%, shown separately).
- Quotas: `users`, `storage_gb`, `api_calls_daily`, `documents`.
- Metering: billing-service records `billing_usage_events` and monthly `billing_usage_aggregates` per `metric_key`. No overage price list exists in code.
- Billing stack: subscriptions, invoices, Razorpay payments, NIC e-invoice, dunning, proration (`billing.md`).
- Entitlement: a plan resolves to catalogue modules plus hard dependencies; core modules (`identity`, `org`, `config`, `workflow`, `audit`) are always on and not sellable.

Structure proposed: **edition = segment platform fee (includes a default module bundle and user/storage quota) + optional add-on modules (per-module) + usage overage**.

## 2. Editions mapped to real segments

| Edition (⚠ PROPOSED name) | Real segment / profile code | Profile active in code? | Default module bundle (catalogue ids) | Natural tier | Plan `edition` enum value |
|---|---|---|---|---|---|
| **Office** | Small govt office, `govt_small_office` | Yes | employee, attendance, leave, appraisal, ess, payroll, loans, benefits, separation, finance, budget, treasury, procurement, inventory, asset, legal, analytics (17) | pool | `govt_dept` (no separate value; GAP) |
| **Department** | Government department, `govt_dept` | Yes (composeOnOnboard false) | Wide govt set: HR (employee, attendance, leave, recruitment, appraisal, career, ess), payroll set (payroll, loans, benefits, separation), finance set (finance, budget, treasury, revenue), P2P (procurement, contract, inventory, asset), delivery (works, project, grant), citizen (citizen, helpdesk, knowledge), legal, inspection, analytics, field | pool; silo on request | `govt_dept` |
| **Enterprise PSU** | PSU / Board, `psu` | Yes | Full commercial ERP: HR set, payroll set, finance set, P2P set, works, project, inspection, analytics, field (no citizen cluster, no grant) | silo (recommended) | `psu` |
| **Foundation** | Section 8 company, `section8` | Yes | employee, attendance, leave, appraisal, ess, payroll, finance, budget, grant, analytics (10) | pool | none in plan enum (GAP; use `small_office` as stopgap) |
| **Business (MSME)** | MSME, `small_office` (relabelled; no `msme` key) | **No (`active: false`)** | Currently the Section 8 set (stale; see SEGMENT-CATALOGUE gap 2). Intended: commercial accrual with GST | pool | `small_office` |
| **Campus** | Education / University | **Not built** | None | n/a | **Do not sell** |

Sources: SEGMENT-CATALOGUE sections 1-2; ENTITLEMENT-MODULE-CATALOGUE section 4 (module lists to be re-verified against migrations before commercial use, per that doc). The standalone SKU `smarttransfer_standalone` (modules exactly `{smarttransfer}`) is a sixth sellable bundle (admin migration 0049).

Gaps that block selling certain editions as listed:
1. MSME profile is inactive and carries Section 8 defaults; no GST-first bundle is defined.
2. Education has no profile, bundle, edition or domain service.
3. Plan edition enum lacks `section8` and a small-office govt value.
4. MSME has two or three competing default module sets (profile bundle vs gateway sector manifest).
5. CX services (`cdp`, `loyalty`, `journeys`, `ai`, `recommendations`, `catalogue`) are uncatalogued and not entitlement-gated, so they cannot be sold as modules until catalogued.
6. Per-module entitlement enforcement defaults to off/shadow; enforcement must be on before add-on pricing is credible.

## 3. Add-on module groups (⚠ PROPOSED packaging of the real 59-module catalogue)

| Add-on group | Catalogue modules | Cluster |
|---|---|---|
| HR core | employee, attendance, leave, ess | hr |
| Talent | recruitment, appraisal, career | hr |
| Workforce | workforce_core, smarttransfer | workforce |
| Payroll suite | payroll, loans, benefits, separation | payroll |
| Finance core | finance, budget | finance |
| Treasury and revenue | treasury, revenue | finance |
| Procure-to-pay | procurement, contract, inventory, asset | p2p |
| Delivery | works, project, grant | delivery |
| Citizen services | citizen, crm, helpdesk, knowledge | citizen |
| Governance | legal, inspection | governance |
| Insight | analytics | insight |
| Field and services | telephony, meeting, court, visitor, billing, field | services |
| Municipal pack | 17 modules: shop, trade, building, fire, advertisement, vendor, roadcut, event, refund, sewerage, swm, drainage, parks, animal, crematorium, parking, market | municipal |

Hard dependencies are pulled in automatically; a module cannot be removed while another enabled module hard-depends on it (`hardDeps` in `module-catalogue.ts`). Quote add-ons including their pulled-in dependencies.

## 4. Price points (⚠ PROPOSAL - all figures INR, excluding 18% GST, annual billing)

Illustrative placeholders to start owner discussion. They are not derived from cost data, market benchmarks, or tender rates. Government procurement often follows L1 / GFR norms and GeM catalogue pricing; the owner must set these against that reality.

| Edition | ⚠ Annual platform fee | Included users | Included storage | Extra user / year | Extra storage / GB / year |
|---|---|---|---|---|---|
| Office (`govt_small_office`) | 1,50,000 | 25 | 50 GB | 3,000 | 600 |
| Department (`govt_dept`) | 6,00,000 | 150 | 250 GB | 2,400 | 500 |
| Enterprise PSU (`psu`, silo) | 18,00,000 | 500 | 1 TB | 2,000 | 400 |
| Foundation (`section8`) | 1,20,000 | 25 | 50 GB | 3,000 | 600 |
| Business (MSME, not yet sellable) | 60,000 | 10 | 25 GB | 4,000 | 600 |
| Silo (dedicated DB) uplift | +25% of platform fee ⚠ | | | | Reflects dedicated database and operations |
| SmartTransfer standalone | 2,50,000 | 100 | 50 GB | 1,500 | 500 |

Add-on groups (⚠ annual, per group, flat, on top of the edition bundle): HR core 60,000; Talent 40,000; Payroll suite 90,000; Finance core 90,000; Treasury and revenue 60,000; Procure-to-pay 90,000; Delivery 75,000; Citizen services 75,000; Governance 40,000; Insight 50,000; Field and services 50,000; Municipal pack 1,50,000. Add-on rows in `plan_prices` use `subjectKind = addon` keyed by catalogue module id, so group pricing must be expanded per module or a bundle plan created.

Usage overage (⚠ PROPOSAL; metric names are not fixed in code): API calls above quota, e-invoice IRN generations, SMS/e-mail/telephony messages, document storage beyond quota. Rates TBD by owner; measure first via `billing_usage_aggregates`.

Billing cycle options: annual (list), quarterly (+5%), monthly (+10%) ⚠. Multi-year commit: 2-year -5%, 3-year -10% ⚠. Government payment terms (net 30-60 days, advance vs arrears) to be set by owner; dunning behaviour in billing-service suspends a subscription after `billing.dunning.exhausted`, which is inappropriate for government payers with slow PO cycles and needs a policy decision.

One-time fees (⚠): onboarding and configuration (from section D of `TENANT-ONBOARDING-PLAYBOOK.md`) 25-40% of year-one platform fee; data migration and training quoted per scope.

## 5. Support attachment (⚠ PROPOSAL; see SLA-SUPPORT-TERMS.md)

| Edition | Default support plan | Notes |
|---|---|---|
| Office, Foundation, Business | Standard | |
| Department | Business | |
| Enterprise PSU | Enterprise | Needs silo tier to be real |

Because no availability SLA can be honoured on the single-host pilot, **all editions are sold on Pilot / UAT terms until Phase B HA and PITR exist** (`DR-BCP-PLAN.md`). Recommended: discounted pilot pricing (for example 50% of list) with explicit "no SLA" wording. ⚠ PROPOSAL.

## 6. Open decisions for owner sign-off

1. All price points, discounts and the GFR / GeM / tender pricing approach.
2. Edition names and whether Office is a separate edition or a `govt_dept` variant (needs plan enum extension).
3. Whether to activate and clean up the MSME profile before selling it; whether Section 8 needs its own plan edition.
4. Whether to catalogue the CX services as sellable modules.
5. Overage metrics and rates; dunning policy for government payers.
6. Whether silo tier is a priced uplift or reserved for PSU and sovereign by contract.
7. Education segment: build or drop from roadmap and materials.
