---
doc_type: BRD
title: CivitasOne Suite — Master Business Requirements Document
status: draft
owner: Product
segments: [govt_dept, psu, section8, msme, education]
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/ (67 service directories plus services/adapters/)
  - docs/design/HLD.md
  - docs/design/SAD.md
  - docs/architecture/ERP-HIGH-LEVEL-ARCHITECTURE.md
  - docs/design/MSME-COMMERCIAL.md
  - docs/design/PSU-SEGMENT.md
  - docs/design/SECTION8-NONPROFIT-FINANCE.md
  - docs/design/TENANT-PROFILE-SWITCH.md
  - docs/product/CIVITASONE-UNIVERSAL-SERVICE-DESIGNER-BRD.md
  - docs/ROADMAP.md
  - docs/gap-ledger/INDEX.md
  - docs/SERVICES.md
  - docs/runbooks/*
  - docs/COMPLIANCE.md
  - docs/GIGW-COMPLIANCE-CHECKLIST.md
  - docs/architecture/MULTI-TENANCY.md
---

# CivitasOne Suite — Master BRD

**Reading rules.** Every capability claim cites a repo path. "GAP" means the product lacks the capability. "⚠ ASSUMPTION — verify" marks anything not confirmable from `services/` or the design docs. Design documents describe *intended* behaviour; where a design is unbuilt this BRD says so. Statutory figures are not restated here; they are configuration owned by named reviewers (see the VERIFY convention in `docs/design/PSU-SEGMENT.md`).

## 1. Vision and product thesis

CivitasOne is a single, configuration-driven ERP core serving several kinds of Indian organisation. It follows the SAP model: one codebase, with behaviour chosen by stored per-tenant configuration, never by forking the product per segment. This is stated as a binding contract in the segment designs:

- "Data-keyed, never edition-forked": no business-logic branch may read `edition`, `profileCode` or `family`; behaviour comes from stored settings such as `gl.finance_settings` (`docs/design/SECTION8-NONPROFIT-FINANCE.md`, cross-cutting contract; `docs/design/MSME-COMMERCIAL.md`; `docs/design/PSU-SEGMENT.md`).
- A tenant profile catalogue (`packages/tenant-profile`) seeds settings at onboarding; the profile is a sub-level of edition (`docs/design/TENANT-PROFILE-SWITCH.md`, owner decisions and §1).
- Pool/silo tenancy is a data flag, not a fork (`docs/architecture/MULTI-TENANCY.md` header).
- Segment features ship behind flags defaulting off, are additive-only, and must prove other tenant types are unaffected (golden byte-identical tests; `docs/design/SECTION8-NONPROFIT-FINANCE.md` contract item 4).

Business thesis: government and quasi-government organisations share a common backbone (ledger, people, procurement, approvals, audit) but differ in accounting basis, pay regime and statutory overlay. Serving them from one core avoids per-segment forks and lets one tenant run mixed regimes (for example a PSU with IDA, CDA and workmen pay in one tenant; `docs/design/PSU-SEGMENT.md` contract item 1).

Platform shape: CQRS and event-driven Fastify microservices with an outbox, Keycloak OIDC, gateway edge, Next.js web and Flutter mobile (`docs/ROADMAP.md` V1.0; `docs/SERVICES.md` §1–2). Maturity: the product's own roadmap calls v0.1.0 pre-production and advises treating deployments as design-partner or pilot engagements (`docs/ROADMAP.md`, V1.1 note).

## 2. Segments served

| Segment | Who they are | Dominant need | Status in product |
|---|---|---|---|
| Government department | Ministries, departments, directorates, local bodies; also the "small government office" sub-profile | GFR-governed budget-to-payment control, establishment and pay (7th CPC), eOffice file movement, citizen services, audit trail | Primary, live. Profiles `govt_dept` and `govt_small_office` active (`docs/design/TENANT-PROFILE-SWITCH.md` §1 profile table) |
| PSU / Board | Central and state public sector undertakings and statutory boards | Commercial accrual books plus government-ownership overlay: IDA/CDA pay, DPE guidelines, PRP, CAG supplementary audit, shareholding and dividend | Design only. `psu` profile is an inactive placeholder; no live PSU tenant; design recommends staying design-only until a named pilot or signed LOI (`docs/design/PSU-SEGMENT.md` §0, §0.5) |
| Section 8 / non-profit | Section 8 companies, trusts, societies; the one live pilot is Digital India Corporation (MeitY-sponsored, grant-in-aid funded) | Fund accounting, grants-in-aid accounting under GFR, and (if applicable) FCRA, 80G and CSR regimes | Design for review; `section8` profile inactive; nonprofit COA, fund model and statements unbuilt (`docs/design/SECTION8-NONPROFIT-FINANCE.md` §0, §0.5) |
| MSME | Small businesses needing sales invoicing, GST and commercial books | Customer master, GST sales invoicing, credit/debit notes, AR/AP, Schedule III statements | Design for review. Core sales-invoicing flow is absent today; edition `small_office` exists but the commercial profile is a placeholder (`docs/design/MSME-COMMERCIAL.md` §0; `docs/design/TENANT-PROFILE-SWITCH.md` §0 finding 1) |
| Education / University | Universities, colleges, schools, institutes | Student lifecycle (admissions, academics, fees), plus UGC-style pay and grants | **Intended segment. The core domain is a BUILD GAP.** See below |

### 2.1 Education / University — explicit position

There is **no student-lifecycle domain in the product today**. No service in `services/` covers admissions, enrolment, academics, examinations or fee collection against students, and no `education` profile exists in `packages/tenant-profile` (profiles are `govt_dept`, `govt_small_office`, `psu`, `private`, `ngo`, `cooperative`, `small_office`, `section8`; `docs/design/TENANT-PROFILE-SWITCH.md` §1). What exists is incidental only:

- A cosmetic `educational` org-type label in `apps/web/src/lib/orgConfig.ts` (the label itself is at `apps/web/src/lib/orgConfig.ts` lines 20, 84 and 126; that `orgType` is cosmetic and read by no service except meeting-service is per `docs/design/TENANT-PROFILE-SWITCH.md` §0 finding 2, which does not name `educational`). It flips UI flags (CPC pay shown, govt terms off), not behaviour.
- A hierarchy type vocabulary that includes `university` and `institute` for organisation trees (`docs/architecture/HIERARCHY-MODEL.md`, type vocabulary).
- Horizontal modules a university would reuse (finance, HRMS, payroll, procurement, assets, grant, citizen/helpdesk).
- A roadmap line "Education — institutions, admissions, academics, fees" under V2.0 *Vision* (`docs/ROADMAP.md`), explicitly "planned, not yet available; do not design integrations that assume them".

Required to serve this segment (all GAP, not scoped here): student master and lifecycle, admissions, academic/exam records, student fee billing and collection, hostel/library as applicable, UGC/AICTE-style pay and grant reporting, and an `education` tenant profile. ⚠ ASSUMPTION — verify: UGC pay-scale handling is assumed to ride on the CPC pay matrix (the `educational` org type shows "CPC Pay"; `docs/gap-ledger/tenant-admin.md` ~1416–1425 asks product to confirm this) — it is not a verified capability.

## 3. In-scope modules (service inventory)

Source: `ls services/` — 67 service directories plus `services/adapters/` (holds india-post). Core tiers are described in `docs/SERVICES.md` §2–4 and per-service runbooks in `docs/runbooks/`. The count in `docs/SERVICES.md` header (67) matches the directory listing; `docs/ROADMAP.md` still says "33 microservices" and is stale. Purposes marked † are inferred from the service name only (no README, runbook or design doc found) — ⚠ ASSUMPTION — verify.

### 3.1 Platform and tenancy
| Service | Business purpose |
|---|---|
| `services/gateway-service` | Edge: JWT verification, routing, rate limiting, module guard (`docs/SERVICES.md`; `docs/design/SECURITY-ARCH.md`) |
| `services/identity-service` | Users, roles, RBAC, sessions |
| `services/tenant-service` | Tenant lifecycle, org tree, config, edition and profile assignment |
| `services/admin-service` | Admin console backend; module composition (registry/bundles/profiles) |
| `services/policy-service` | Authorisation policies and entitlements |
| `services/install-service` | Bootstrap, seed and installation |
| `services/plugin-service`, `services/theme-service` | Plugin registry/enablement; per-tenant branding |
| `services/queue-service` | SQS transport and outbox relay library |
| `services/metadata-service` | Custom entity/field and business-rule engine so tenants define data models without code; early-stage scaffold (`docs/runbooks/metadata.md`) |
| `services/catalogue-service` † | Catalogue management (name only; gap-ledger has a `catalogue` module) |
| `services/audit-service` | Immutable append-only audit trail |
| `services/notification-service` | Email/SMS/push dispatch and templates |
| `services/location-service` | Geocoding, admin boundaries, GIS |
| `services/adapters/` | Integration adapters (holds india-post) |

### 3.2 Finance and revenue
| Service | Business purpose |
|---|---|
| `services/finance-service` | Double-entry GL, budget, sanction, bill, payment, treasury, GST/TDS, PFMS/e-Kuber/TRACES integration (`docs/runbooks/finance.md`) |
| `services/billing-service` | Checkout, invoicing, subscriptions, GSTN filing adapter, e-invoice (mock) (`docs/design/MSME-COMMERCIAL.md` §0.2) |
| `services/revenue-service` | Municipal revenue: rate engine, assessees, assessment, demand and collection (`docs/runbooks/revenue.md`) |
| `services/refund-service` † | Refunds (name only) |
| `services/grant-service` | Grant-giving: schemes, eligibility, beneficiaries, instalments, UC gate (`docs/runbooks/grant.md`). Not grant-receiving (`docs/design/SECTION8-NONPROFIT-FINANCE.md` §0 finding 1) |

### 3.3 HR, payroll and establishment
| Service | Business purpose |
|---|---|
| `services/hrms-service` | Employee lifecycle, leave, recruitment, appraisal, GPF, pension, service book, claims (`docs/runbooks/hrms.md`) |
| `services/payroll-service` | Salary structures, monthly runs, loans, tax declarations, NACH returns, F&F, Form 16, pensioners (`docs/runbooks/payroll.md`) |
| `services/estab-service` | Establishment: DAK/file/noting, committees, records retention, facilities (`docs/runbooks/estab.md`) |
| `services/meeting-service`, `services/visitor-service` | Meetings/minutes; visitor management (runbooks `meeting.md`, `visitor.md`) |
| `services/smarttransfer-service` | Transfer/posting management ⚠ ASSUMPTION — verify (name; `docs/smarttransfer/`) |

### 3.4 Procurement, contracts, stores, assets, works
| Service | Business purpose |
|---|---|
| `services/procurement-service` | Indent, vendor registration, PO, GRN, tendering, e-auction, EMD/PBG, rate contracts, GeM, 3-way match (`docs/runbooks/procurement.md`) |
| `services/vendor-service` † | Street-vendor licensing (ULB regulation, Street Vendors Act 2014); procurement suppliers are separate, in `services/procurement-service` |
| `services/contract-service` | Contract lifecycle and milestones |
| `services/stock-service`, `services/inventory-service` | Stores ledger, issues, receipts; item master, warehouses (`docs/INVENTORY-STOCK-UNIFICATION.md`) |
| `services/asset-service` | Fixed-asset register, depreciation, disposal |
| `services/works-service`, `services/project-service` | Works/project execution and physical progress (`docs/WORKS-MODULE-UPLIFT.md`) |
| `services/inspection-service`, `services/field-service` † | Inspections; field operations/attendance |

### 3.5 Governance, legal, eOffice and workflow
| Service | Business purpose |
|---|---|
| `services/workflow-service` | Approval orchestration engine (maker–checker, sanction chains) |
| `services/document-service` † | Document storage/rendering |
| `services/legal-service`, `services/court-service` | Cases, hearings, opinions; court case tracking |
| `services/knowledge-service`, `services/helpdesk-service` | Knowledge base and search; tickets/SLAs |
| `services/report-service`, `services/analytics-service` | Report definitions/runs; metrics and dashboards |

### 3.6 Citizen services and municipal operations
| Service | Business purpose |
|---|---|
| `services/citizen-service` | Grievance (CPGRAMS-style), RTI, service applications, certificates, fee payments (`docs/runbooks/citizen.md`) |
| `services/journey-service`, `services/event-service` † | Service journeys; event management |
| Municipal/line-department services † (names only; no design doc): `services/building-service`, `drainage-service`, `sewerage-service`, `swm-service`, `roadcut-service`, `crematorium-service`, `animal-service`, `fire-service`, `parks-service`, `parking-service`, `market-service`, `trade-service`, `shop-service`, `advertisement-service` | Local-body licensing, permissions and operations per civic function |

### 3.7 CRM, customer and intelligence
| Service | Business purpose |
|---|---|
| `services/crm-service` | Contacts, leads, engagements |
| `services/cdp-service`, `services/loyalty-service`, `services/recommendation-service` † | Customer data platform, loyalty, recommendations |
| `services/telephony-service` | Call logging, IVR, click-to-call |
| `services/ml-service` | Feature store, model registry, training and inference; predictions advisory only (`docs/runbooks/ml.md`) |
| `services/ai-agent-service` † | AI agent assistance (name only) |

No service exists for student lifecycle, health facilities or SHG/NRLM; these are V2.0 vision verticals (`docs/ROADMAP.md`).

## 4. Key business processes

Each is *intended* behaviour from the cited design/runbook; delivery status is in §7.

1. **Procure-to-pay.** Indent → vendor/tender (NIT/RFQ/RFP, e-auction, EMD/PBG) → award → contract → PO → GRN → 3-way match → bill → payment via PFMS (`docs/runbooks/procurement.md`, `docs/runbooks/finance.md`, `docs/runbooks/contract.md`). Today the bill path is govt-only: it requires a valid head of account and a DDO in the master (`docs/design/TENANT-PROFILE-SWITCH.md` §0 finding 6).
2. **Budget-to-report.** Budget → sanction → bill → payment → ledger → trial balance/statements → year-end (`docs/runbooks/finance.md`; budget control is mandatory for govt profiles, `docs/design/TENANT-PROFILE-SWITCH.md` owner decision 1). Cash-to-accrual switch takes effect only on 1 April (decision 3).
3. **Hire-to-retire.** Recruitment → onboarding → attendance/leave → confirmation/promotion/transfer → separation → F&F, gratuity, pension (`docs/runbooks/hrms.md`, `docs/runbooks/payroll.md`). Note three unreconciled gratuity paths today (`docs/design/PSU-SEGMENT.md` §0 finding 4).
4. **Payroll cycle.** Compute → approve → disburse via NACH/bank file → returns → Form 16 (`docs/runbooks/payroll.md`; `docs/BANK-FILE-SIGNING.md`).
5. **File-to-decision (eOffice).** DAK receive → file → note → approve → dispatch, tamper-evident hash chain, callback to source modules (`docs/runbooks/estab.md`; `docs/architecture/EOFFICE-INTEGRATION-ARCHITECTURE.md`).
6. **Grievance-to-resolution and RTI.** Registration, tracking, SLA auto-escalation, 30-day RTI deadline, appeals (`docs/runbooks/citizen.md`).
7. **Grant lifecycle (giving).** Scheme → application scoring → approval → instalment with maker–checker and UC gate → PFMS reconciliation → utilisation certificate (`docs/runbooks/grant.md`). Grant-*receiving* (Section 8 / grants-in-aid, fund accounting, FCRA/80G/CSR) is design-only (`docs/design/SECTION8-NONPROFIT-FINANCE.md` §0.5).
8. **Order-to-cash (MSME).** Customer master → GST sales invoice → credit/debit note → AR → GST return. Absent today; designed in `docs/design/MSME-COMMERCIAL.md` (M1+).
9. **Asset lifecycle.** Acquire → register → depreciate → dispose (`docs/runbooks/asset.md`).
10. **Tenant onboarding.** Onboard with edition/profile → settings seeded per service → module bundle applied via composition (`docs/design/TENANT-PROFILE-SWITCH.md` §1).
11. **Citizen/service configuration.** Configurable services via the Universal Service Designer (`docs/product/CIVITASONE-UNIVERSAL-SERVICE-DESIGNER-BRD.md`).

## 5. Compliance and statutory regime

Status below is as claimed by the repo's own compliance docs; none is an external certification. Consolidated matrix: `docs/COMPLIANCE.md` §8.

| Regime | Requirement served | Reference |
|---|---|---|
| GFR 2017 | Maker–checker, sanctions, procurement discipline, BigInt-paise precision, traceability | `docs/COMPLIANCE.md` §4 |
| Treasury / PFMS / RBI e-payment | Sanction-to-disbursement traceability, reconciliation; live rails are sandbox-first and listed as V1.1 planned | `docs/COMPLIANCE.md` §7; `docs/ROADMAP.md` V1.1 |
| DPDP Act 2023 | Consent, erasure, PII encryption (AES-256-GCM), residency via self-host | `docs/COMPLIANCE.md` §2 |
| CERT-In directions | Audit chain, ≥180-day log retention, incident response | `docs/COMPLIANCE.md` §3 |
| CSMOP / eOffice | Noting and file movement, establishment procedure | `docs/COMPLIANCE.md` §5 |
| IT Act §65B | Admissibility of electronic records via hash chain | `docs/COMPLIANCE.md` §6 |
| GIGW 3.0 | Quality, accessibility, cybersecurity, lifecycle. Checklist summary: Quality 8 implemented/1 partial; Accessibility 10/2; Cybersecurity 4/1; Lifecycle 3 implemented/2 not done. Manual assistive-tech testing and STQC certification are open | `docs/GIGW-COMPLIANCE-CHECKLIST.md` Summary |
| 7th CPC pay, DA, DCRG | Govt pay model `cpc7`; per-tenant DA rates | `docs/design/PSU-SEGMENT.md` §0 finding 3 |
| IDA/CDA, DPE, PRP (PSU) | **Not implemented**; design-only | `docs/design/PSU-SEGMENT.md` §0 findings 3, 5 |
| UGC pay (Education) | **Not implemented**; no verified capability | §2.1 |
| FCRA, 12A/80G, CSR | **Not implemented** in code (only an unwired rule-pack label); design-only | `docs/design/SECTION8-NONPROFIT-FINANCE.md` §0 finding 5, §0.5 |
| GST (GSTN returns, e-invoice, e-way bill) | Primitives scattered and disconnected from the books; e-invoice is a mock; GST ledger producer unwired | `docs/design/MSME-COMMERCIAL.md` §0 finding 2 |
| TDS / TRACES | Finance TDS and TRACES integration listed as intended; live status ⚠ ASSUMPTION — verify | `docs/runbooks/finance.md`; `docs/ROADMAP.md` |
| CAG / CVC | Govt inspection-para tracking exists; PSU statutory audit (s.139/143, CARO) absent; CAG as audit consumer of the immutable trail. CVC-specific controls ⚠ ASSUMPTION — verify | `docs/design/PSU-SEGMENT.md` §0 finding 6; `docs/COMPLIANCE.md` §4 |
| VAPT | Assessment on file | `docs/compliance/VAPT-ASSESSMENT-2026.md` |

All statutory thresholds must be effective-dated configuration with a named CA/counsel reviewer; none is asserted as current law in this BRD.

## 6. Non-functional requirements

Source: `docs/architecture/MULTI-TENANCY.md`, `docs/design/SECURITY-ARCH.md`, `docs/design/DATA-ARCH.md`, runbooks.

- **Multi-tenancy and isolation.** Tiered: *pool* (shared per-service DB, `tenant_id` plus Postgres RLS) or *silo* (dedicated DB holding every service's schema). One codebase; tier is a data flag. Tenant-aware routing exists in `packages/db` (`TenantRouter`). RLS enforcement end-to-end was still a V1.1 in-progress item (`docs/ROADMAP.md`); engagement runbook at `docs/architecture/RLS-ENGAGEMENT-RUNBOOK.md`.
- **Segment non-regression.** Any segment feature must prove byte-identical output for other tenant types, flags off and on (§1).
- **Availability.** Tier 1 services (finance, payroll, hrms, estab) target 99.9% availability, p95 reads under 400–500 ms, DLQ = 0; weekly automated DR drill claimed (`docs/runbooks/finance.md`, `payroll.md`, `hrms.md`, `estab.md`). Works and asset are Tier 3 at 99.5%. ⚠ ASSUMPTION — verify that targets are measured in production.
- **Auditability.** SHA-256 append-only audit chain; tamper-evident noting; ledger and journal lines append-only by trigger (`docs/COMPLIANCE.md` §1, §6; `docs/design/SECTION8-NONPROFIT-FINANCE.md` §0 finding 3).
- **Money precision.** BigInt paise throughout (`docs/COMPLIANCE.md` §4).
- **Security.** Keycloak OIDC RS256, gateway header strip and rate limiting, PII field encryption (`docs/design/SECURITY-ARCH.md`; `docs/SECURITY.md`).
- **Data residency.** Self-host on-prem option (Helm/Ansible) for DPDP residency; silo tier enables per-tenant placement, backup and erasure (`docs/COMPLIANCE.md` §8; `docs/architecture/MULTI-TENANCY.md` §1; `docs/SELF-HOSTING.md`).
- **Accessibility.** WCAG 2.2 AA target per GIGW checklist; Flutter mobile accessibility review pending (`docs/GIGW-COMPLIANCE-CHECKLIST.md` open items).
- **Scale and performance.** `docs/SCALE-TO-1-LAKH-ANALYSIS.md`, `docs/PERFORMANCE.md`.

## 7. Out of scope and known gaps

**Gap volume.** The gap ledger records 4,676 observations across 69 modules: 4,211 action items, 428 backend-verify, 14 cannot-verify, 23 refuted (`docs/gap-ledger/INDEX.md`). Counts will change; re-read the INDEX.

**Major gaps (each to be re-verified before commitment):**
1. **Module enforcement is off by default.** Gateway module gating is inactive unless a tenant's mode is `shadow` or `enforce`; a bundle alone hides nothing (`docs/design/TENANT-PROFILE-SWITCH.md` §0 finding 5; `services/gateway-service/src/module-guard.ts`).
2. **Rule packs are decorative.** Admin `rule_packs` (e.g. `ida_cda`, `pms_prp`, `cag_dpe`, `fcra_12a_80g`) are persisted and returned by API but have no business consumer (`docs/design/PSU-SEGMENT.md` §0 finding 2; `docs/design/TENANT-PROFILE-SWITCH.md` §1).
3. **No unified entitlement store.** Entitlement is split across module-guard/composition projection and `policy-service`; a gap-ledger probe found `/v1/admin/entitlements` absent (`docs/gap-closure/w0-report.md` GAP-ADMIN-ENTITLEMENTS-01; `docs/design/SECURITY-ARCH.md` L1). ⚠ ASSUMPTION — verify "no unified store" as a precise statement.
4. **No per-tenant account determination.** Posting heads come from one govt list and process-global env codes (`FINANCE_*`/`PAYROLL_GL_*`); `coa_template` is inert (`docs/design/SECTION8-NONPROFIT-FINANCE.md` §0 findings 4, 9; `docs/design/MSME-COMMERCIAL.md` §0 finding 3). ⚠ ASSUMPTION — verify no tenant-configurable posting-rule engine exists elsewhere.
5. **Segment profiles inactive.** `psu`, `section8`, `small_office` (commercial), `ngo`, `cooperative`, `private` are placeholders returning legacy settings (`docs/design/TENANT-PROFILE-SWITCH.md` §1; `docs/design/PSU-SEGMENT.md` §0 finding 1).
6. **Section 8 finance layer unbuilt:** no fund concept, no FCRA/12A/80G/CSR, no Schedule III statements (`docs/design/SECTION8-NONPROFIT-FINANCE.md` §0).
7. **MSME core flow absent:** no customer master or GST sales invoice; GST producers unwired; e-invoice mock (`docs/design/MSME-COMMERCIAL.md` §0).
8. **PSU overlay unbuilt:** IDA pay, DPE/PRP, statutory audit, dividend/DIPAM (`docs/design/PSU-SEGMENT.md` §0).
9. **Education / University unbuilt:** no student-lifecycle domain; no `education` profile (§2.1).
10. **Government-rail integrations** (PFMS, TRACES, GSTN, GeM) are sandbox-first, V1.1 planned (`docs/ROADMAP.md`). The ROADMAP service count (33) is stale versus 67.
11. **Compliance certification:** GIGW/STQC manual testing, mobile accessibility and recertification cadence open (`docs/GIGW-COMPLIANCE-CHECKLIST.md`).

Note: design docs cite `origin/main` at `730f7558d` (mid-Nov 2026); some "unbuilt" items may have moved since. Re-verify against current main before committing scope.

**Out of scope for this BRD:** health and SHG/NRLM verticals (V2.0 vision), iOS, plugin marketplace (`docs/ROADMAP.md` V2.0); detailed per-module functional specs (see `docs/runbooks/`, `docs/gap-ledger/`).

## 8. Open questions for Product
1. Is a named Education pilot identified? Without one, treat as roadmap only.
2. Confirm which Section 8 regimes apply to the DIC pilot (grants-in-aid vs FCRA/80G/CSR; `docs/design/SECTION8-NONPROFIT-FINANCE.md` §0.5).
3. PSU trigger: signed LOI or pilot CPSE (`docs/design/PSU-SEGMENT.md` §0.5).
4. Confirm purposes of †-marked services with their owners.
