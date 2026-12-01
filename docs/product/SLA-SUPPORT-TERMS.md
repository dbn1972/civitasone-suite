---
title: "SLA and Support Terms (Draft Proposal)"
doc_type: reference
status: draft
owner: Product / Commercial (sign-off: Owner, SRE Lead, Legal)
segments: [govt_dept, psu, section8, msme]
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - docs/operations/SLO-SLI-RUNBOOKS.md
  - docs/operations/DR-BCP-PLAN.md
  - docs/runbooks/tenant.md
  - docs/runbooks/billing.md
  - docs/product/SEGMENT-CATALOGUE.md
---

# SLA and Support Terms

> **DRAFT PROPOSAL - NOT A COMMITMENT.** This file encodes business decisions that cannot be derived from code. **Every availability percentage, response time, credit, window and exclusion below is a ⚠ PROPOSAL for owner / product / legal sign-off.** Nothing here may be quoted to a customer or put in a contract until approved. Figures marked **target (not yet met in pilot)** are aspirations, not capabilities.

## 1. Honest baseline: what the pilot can actually support

Read `docs/operations/DR-BCP-PLAN.md` first. Facts that bound any SLA today:

| Fact | Source | SLA consequence |
|---|---|---|
| The pilot is **one EC2 host = one failure domain**; no HA, no automatic failover | DR-BCP section 1 | No contractual availability % can be offered for the pilot. |
| Backups are logical `pg_dump`, partial coverage (at most 31 of 66 DB-backed services), no PITR/WAL | DR-BCP sections 1, 3.1 | Effective RPO is up to about 24 h for covered databases; unbounded for uncovered ones. The 15 min charter RPO is **not met**. |
| Restore is a manual rebuild; a weekly drill proves Tier-0/1 restore only | DR-BCP sections 1, 4 | RTO is "hours, manual", unproven against 4 h. |
| PII/MFA key files have no documented backup | DR-BCP section 3.2 | Loss of the host can make restored PII unreadable. |
| Silo (dedicated DB) is supported in code; no sovereign tier exists | SEGMENT-CATALOGUE section 4 | Tiered SLAs below apply only once the tier is real. |

Note: `docs/runbooks/tenant.md` and `billing.md` quote per-service SLOs (99.95% / 99.9%) and a tenant recovery of RPO 15 min / RTO under 15 min. Those are **engineering objectives**, not demonstrated service levels, and the tenant.md recovery figures are not supported by the DR plan. Do not reuse them in customer material.

## 2. Service level tiers

Platform SLO targets come from Charter section 28 / `SLO-SLI-RUNBOOKS.md` section 1 (core 99.9%, 99.95% enterprise; p95 read 300-500 ms; RPO 15 min; RTO 4 h) and the per-service table in section 3 of that file (Tier 0 gateway/identity/queue 99.95%; Tier 1 finance, estab, workflow, hrms/payroll, audit 99.9%; Tier 2 99.5%).

### 2.1 Availability (monthly, measured at the gateway, excluding section 6)

| Service level | ⚠ PROPOSED availability | Status | Applies to |
|---|---|---|---|
| **Pilot / UAT** | **None. Best effort, no SLA, no credits.** | Current reality | All tenants on the single-host pilot |
| **Standard** (shared pool, multi-AZ) | 99.5% ⚠ PROPOSAL | **target (not yet met in pilot)**; needs multi-AZ DB and 2+ app nodes | `section8`, `msme` (not sellable until activated) (shared pool) |
| **Business** (shared pool, HA + PITR) | 99.9% ⚠ PROPOSAL (Charter core) | **target (not yet met in pilot)**; needs Phase B HA | `section8`, `govt_small_office`, `govt_dept` on pool |
| **Enterprise** (dedicated / silo) | 99.95% ⚠ PROPOSAL (Charter enterprise) | **target (not yet met in pilot)**; needs RDS Multi-AZ per tenant | `psu`, `govt_dept` on silo |
| **Sovereign** | Set per contract | Tier does not exist | Central govt / strategic PSU |

Availability = 1 - (minutes of Full or Partial outage / minutes in month), using the impact levels in `SLO-SLI-RUNBOOKS.md` section 4 (Degraded does not count). Allowed downtime: 99.5% about 3 h 39 min/month; 99.9% about 43 min; 99.95% about 22 min. ⚠ PROPOSAL: measurement method.

### 2.2 Recovery objectives (⚠ PROPOSAL, mirrors DR plan section 2)

| Service level | RPO | RTO | Status |
|---|---|---|---|
| Pilot | about 24 h (covered DBs only) | Hours, manual, unproven | Honest current state |
| Standard / Business (shared pool) | 15 min | 4 h | **target (not yet met in pilot)**; needs PITR |
| Enterprise (dedicated) | 5 min | 2 h | **target (not yet met in pilot)**; tier does not exist |
| Sovereign | Per contract | Per contract | Not available |

### 2.3 Performance (⚠ PROPOSAL; Charter section 28.2)

| Metric | Target | Status |
|---|---|---|
| p95 interactive read | under 500 ms (Tier 1), under 800 ms (Tier 2) | Alerts wired; **target (not yet met in pilot)** as an SLA |
| p95 auth/session validation | under 150 ms | Alert wired |
| Write path | `202 Accepted` immediately; command commit under 5 s (finance/estab), dispatch under 10 s (workflow) | Async SLI |
| Queue lag / DLQ | lag under 60 s; DLQ = 0 on critical topics | Operational SLI, not a customer SLA |

## 3. Support tiers and response times

All figures ⚠ PROPOSAL. "Response" = first human acknowledgement; resolution targets are goals, not guarantees.

### 3.1 Severity definitions

| Sev | Definition | Runbook mapping |
|---|---|---|
| S1 Critical | Full outage; login impossible; data loss or cross-tenant exposure | Full outage; P0 (tenant isolation, FM-03 in tenant.md) |
| S2 High | Partial outage of a Tier-1 module (finance, payroll, workflow); queue backlog over 5 min; payments or e-invoice stuck | Partial outage; P1 |
| S3 Medium | Degraded performance; non-critical module erroring; workaround exists | Degraded; P2 |
| S4 Low | How-to, configuration, cosmetic, feature request | n/a |

### 3.2 Support plans

| | **Pilot / UAT** | **Standard** | **Business** | **Enterprise** |
|---|---|---|---|---|
| Hours | Business hours IST, Mon-Fri | Business hours IST, Mon-Sat | 08:00-20:00 IST Mon-Sat; S1 24x7 | 24x7 for S1/S2 |
| S1 response | Next business day | 2 h (business hours) | 30 min | 15 min |
| S2 response | Next business day | 4 h | 2 h | 1 h |
| S3 response | 3 business days | 1 business day | 8 h | 4 h |
| S4 response | Best effort | 2 business days | 1 business day | 1 business day |
| S1 update cadence | Best effort | Every 4 h | Every 2 h | Every 1 h |
| Channels | Email | Email + portal | Email, portal, phone | Email, portal, phone, named contact |
| Named technical account manager | No | No | No | Yes |
| Languages | English, Hindi | English, Hindi | English, Hindi | English, Hindi, regional by contract |

Status: runbooks reference on-call rotations (`platform-critical`, `billing-critical`), but 24x7 customer-facing staffing is an owner decision. **target (not yet met in pilot)** for every column except Pilot / UAT.

## 4. Maintenance windows (⚠ PROPOSAL)

| Item | Proposal |
|---|---|
| Scheduled window | Sundays 00:00-04:00 IST (low government-office load) |
| Notice | 7 days for planned downtime; 48 h for non-disruptive changes |
| Cap | Up to 4 h per month is excluded from availability; beyond it counts as downtime |
| Emergency maintenance | Security fixes; notice as soon as practical; counts as downtime if over the cap |
| Payroll / month-end freeze | No planned maintenance on the last 3 and first 3 calendar days of a month, or during a customer-declared payroll run |
| Migrations | Forward-only; no automatic schema rollback (restore from backup if needed), per `SLO-SLI-RUNBOOKS.md` section 5 |

## 5. Service credits (⚠ PROPOSAL)

Credits apply only to service levels with a real SLA (not Pilot / UAT) and only once the matching tier is built. Credit = percentage of the monthly fee for the affected tenant; sole financial remedy; claimed within 30 days; not payable in cash; capped at 30% of the monthly fee.

| Business (99.9%) monthly availability | Credit |
|---|---|
| below 99.9% to 99.0% | 5% |
| below 99.0% to 95.0% | 15% |
| below 95.0% | 30% |

Standard bands: 99.5 / 98.0 / 95.0. Enterprise bands: 99.95 / 99.5 / 98.0. Missed S1 response: 5% of monthly fee per incident. Government customers may require statutory penalty clauses (GFR / tender terms) instead; legal review needed.

## 6. Exclusions (⚠ PROPOSAL)

- Scheduled maintenance within the cap (section 4).
- Customer-side networks, devices, browsers, or identity providers.
- Third-party dependencies named in runbooks: Razorpay, NIC e-Invoice portal, GSTN, PFMS, eSign, NIC / GI Cloud, SMS and email gateways. The billing runbook shows CivitasOne queues safely during such outages but cannot guarantee their uptime.
- Force majeure; government-ordered suspension; DDoS beyond contracted mitigation.
- Beta or flagged-off features (`TENANT_PROFILES_ENABLED` defaults off; `small_office` / MSME profile is `active: false`).
- Customer-caused events: exceeding quotas (`users`, `storage_gb`, `api_calls_daily`, `documents`), unsupported customisation, credential misuse.
- Modules outside the customer's entitlement (403 `MODULE_DISABLED`) are not an outage.
- Pilot / UAT tenants: entire service.

## 7. Guardrails against over-promising

- Do not promise PITR, cross-region copy, or per-tenant restore until built (DR-BCP section 2, DR-9).
- Do not promise customer-managed keys until the silo `kmsKeyRef` flow is verified end to end. ASSUMPTION - verify.
- CERT-In reporting per `docs/COMPLIANCE.md` section 3 applies on every plan; comms template in tenant.md FM-03.
- Audit data is never restored to an earlier state; corrected forward (DR-BCP section 3.1).

## 8. Open decisions for owner sign-off

1. Which levels may be sold before Phase B HA exists. Recommendation: offer only Pilot / UAT terms until multi-AZ and PITR are live.
2. 24x7 staffing and on-call cost for S1/S2.
3. Credit model versus government tender penalty clauses.
4. Per-tenant versus platform-wide availability measurement.
5. Whether a sovereign tier is offered.
