---
doc_type: catalogue
status: draft
owner: Product
segments: [govt_dept, psu, section8, msme, education]
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - packages/tenant-profile/src/index.ts
  - services/admin-service/migrations/0025_module_composition.sql
  - services/admin-service/migrations/0026_erp_composition_registry.sql
  - services/admin-service/migrations/0056_field_module_catalogue.sql
  - services/admin-service/migrations/0062_tenant_profile_segment_bundles.sql
  - services/admin-service/migrations/0064_govt_small_office_bundle.sql
  - services/finance-service/migrations/0160_finance_accounting_basis_stores_memo.sql
  - services/finance-service/migrations/0173_finance_settings_commercial_gst.sql
  - services/finance-service/migrations/0186_finance_settings_accounting_standard.sql
  - packages/db/src/tenant-router.ts
  - docs/design/TENANT-PROFILE-SWITCH.md
  - docs/design/MSME-COMMERCIAL.md
  - docs/design/PSU-SEGMENT.md
  - docs/design/SECTION8-NONPROFIT-FINANCE.md
---

# Segment Profile Catalogue

One reference for how each organisation segment is expressed as **data**. Facts below were re-derived from the `PROFILES` array in `packages/tenant-profile/src/index.ts` and the admin-service composition migrations; they are not taken from memory. Items marked **GAP** do not exist in code; items marked **ASSUMPTION - verify** could not be confirmed from source.

## 1. Summary

| Segment | Profile key in code | Active today? | Accounting basis | Statutory pack | Isolation tier (natural) ⚠ ASSUMPTION — no per-profile tier binding in code |
|---|---|---|---|---|---|
| Government department | `govt_dept` (also `govt_small_office`) | Yes (both) | cash | `govt_in` | shared pool |
| PSU / Board | `psu` | Yes | accrual | `commercial_in` | dedicated (silo) |
| Section 8 company | `section8` | Yes | accrual + fund accounting | `nonprofit_in` | shared pool |
| MSME | `small_office` (no distinct `msme` key) | **No** (`active: false`) | accrual | `commercial_in` | shared pool |
| Education / University | **none** | **No - planned** | n/a | n/a | n/a |

"Active" = `active: true` in `PROFILES` **and** the `TENANT_PROFILES_ENABLED` flag on (default off). An inactive profile resolves to `LEGACY_SETTINGS` (cash basis, govt chart, `govt_in`, mandatory budget control) - `packages/tenant-profile/src/index.ts` (header comment; `LEGACY_SETTINGS`; `effectiveSettings`).

All profile definitions live in the `PROFILES` array (`packages/tenant-profile/src/index.ts:126-170`). Profile assignment is `tenant.tenants.profile_code`; finance materialises settings into `gl.finance_settings` at onboard.

## 2. Segments

### 2.1 Government department - `govt_dept`
- **Profile keys:** `govt_dept` (family `govt`, edition `govt`, admin edition `govt_dept`) and a second active govt profile `govt_small_office` (block/tehsil/section office; bundle added in admin migration 0064). Source: `packages/tenant-profile/src/index.ts` PROFILES.
- **Active:** yes. `composeOnOnboard: false` for `govt_dept` (legacy behaviour untouched); `true` for `govt_small_office` (shadow-mode composition).
- **Accounting basis:** cash; `budgetControl: mandatory`; `coaTemplate: govt`; `govt_small_office` adds `coaPacks: ["office-pack"]` and `defaultBillHead: "wizard"`. `gl.finance_settings.accounting_basis` default `'cash'` (finance migration 0160).
- **Statutory / compliance:** `statutoryPack: govt_in`; GPF, NPS, TDS, PT on; EPF/ESI off (`org_profile.statutory`, admin 0025). Rule-pack labels: `accounting_basis: govt_fund`, `procurement_rulebook: gfr_gem`, `audit_profile: cag_pac_gfr`, `revenue_type: tax_fee_challan` (admin 0026).
- **Pay-rule pack:** `pay: 7th_cpc`, `leave: ccs`, `appraisal: apar_dpc`, `separation: pension_dcrg` (admin 0025). Recruitment policy `requisition_first`.
- **Default modules:** wide govt set - employee, attendance, leave, recruitment, appraisal, career, ess, payroll, loans, benefits, separation, finance, budget, treasury, revenue, procurement, contract, inventory, asset, works, project, grant, citizen, helpdesk, knowledge, legal, inspection, analytics (admin 0026; `field` appended by 0056). `govt_small_office`: 17 listed modules + 5 implicit core (admin 0064).
- **Onboarding steps:** `govt_dept` -> `municipal-pack`; `govt_small_office` -> `ddo-allotment`.
- **Isolation tier:** shared pool by default. ASSUMPTION - verify: state-level / sovereign deployments would use a dedicated (silo) database; no per-profile tier mapping exists in source (see section 4).

### 2.2 PSU / Board - `psu`
- **Profile key:** `psu` (family `commercial`, edition `psu`). Source: PROFILES.
- **Active:** yes; `composeOnOnboard: true`.
- **Accounting basis:** accrual; `budgetControl: advisory`; `coaTemplate: commercial`; `statutoryPack: commercial_in`. Only profile carrying finance identity: `entityType: company`, `govtOwned: true`, `auditProfile: cag_caro` (PROFILES; seeded to `gl.finance_settings` by `activateFinanceProfileTx`). Accounting standard (`as` / `ind_as`) is recorded only, no Ind AS behaviour built (finance 0186).
- **Statutory / compliance:** EPF, ESI, gratuity, bonus, PT, TDS (admin 0025); rule-pack labels `procurement_rulebook: psu_manual`, `audit_profile: cag_dpe` (admin 0026) vs `cag_caro` in code - the two audit labels differ; code value governs finance. Design: `docs/design/PSU-SEGMENT.md`.
- **Pay-rule pack:** `pay: ida_cda`, `leave: psu`, `appraisal: pms_prp`, `separation: epf_gratuity_superann` (admin 0025). Recruitment policy `direct`.
- **Default modules:** employee, attendance, leave, recruitment, appraisal, career, ess, payroll, loans, benefits, separation, finance, budget, treasury, revenue, procurement, contract, inventory, asset, works, project, inspection, analytics (+ `field`) (admin 0026, 0056); bundle `psu` = "full commercial ERP" (admin 0062).
- **Isolation tier:** ASSUMPTION - verify. Regulated / CAG-audited entity is a natural fit for dedicated (silo); source supports the tier (`packages/db/src/tenant-router.ts`: `pool | silo | shard`) but nothing binds it to this profile.

### 2.3 Section 8 company - `section8`
- **Profile key:** `section8` (family `nonprofit`, edition `section8`). Source: PROFILES.
- **Active:** yes; `composeOnOnboard: true`.
- **Accounting basis:** accrual with **fund accounting on** (`fundAccounting: true`, the only profile that sets it), `coaTemplate: nonprofit`, `budgetControl: advisory`, `statutoryPack: nonprofit_in`. Fund flag flips only through the guarded `setFundAccountingTx` path (see comment in `ProfileSettings`). Design: `docs/design/SECTION8-NONPROFIT-FINANCE.md`, `S8-G1-CTC.md`, `S8-G2-COMPONENTS.md`.
- **Statutory / compliance:** EPF, ESI, gratuity, PT, TDS (admin 0062). Label `audit_profile: fcra_12a_80g`, `accounting_basis: commercial_accrual_fcra`.
- **Pay-rule pack:** `pay: ctc`, `leave: shops_estab`, `appraisal: okr`, `separation: epf_gratuity` (admin 0062). Recruitment policy `direct`.
- **Default modules:** employee, attendance, leave, appraisal, ess, payroll, finance, budget, grant, analytics (admin 0062).
- **Isolation tier:** shared pool (small footprint). ASSUMPTION - verify.

### 2.4 MSME
- **No distinct `msme` profile key.** MSME is the **relabelled `small_office` profile**: label "Small business / MSME", family `commercial`, edition `small_office`, `manifestKey: "msme"` (the only profile using the `msme` screen manifest). Admin migration 0062 relabelled the org_profile from "Section-8 Company" to "Small business / MSME" **without changing rule_packs, default_modules or statutory** - so it still carries the Section 8 labels (`fcra`, `grants_donations`) - a **legacy mislabel / GAP** to clean up. Source: PROFILES (comment "Edition small_office is the MSME self-signup edition"); admin 0062 header.
- **Active:** **no** (`active: false`) - behaves as `LEGACY_SETTINGS` until activated, although its intended settings are recorded.
- **Intended accounting:** accrual, `coaTemplate: commercial`, `budgetControl: advisory`, `statutoryPack: commercial_in`. GST via `gl.finance_settings.gst_registered / gstin / entity_type` (finance 0173). Design: `docs/design/MSME-COMMERCIAL.md`.
- **Statutory / compliance:** EPF, ESI, gratuity, PT, TDS (admin 0025). GST registration is per-tenant data, not profile-level.
- **Pay-rule pack:** `pay: ctc`, `leave: shops_estab`, `appraisal: okr` (admin 0025).
- **Default modules:** employee, attendance, leave, appraisal, ess, payroll, finance, budget, grant, analytics (admin 0026 UPDATE; 0062 bundle `small_office`).
- **Isolation tier:** shared pool. ASSUMPTION - verify.

### 2.5 Education / University - PLANNED, BUILD GAP
- **No profile.** `education` / `university` is absent from `EDITIONS`, `ADMIN_EDITIONS` and `PROFILES` (`packages/tenant-profile/src/index.ts`). A repo search of `packages`, `services` and `docs/design` finds no student-lifecycle domain (admissions, enrolment, fees, examinations, results); "student/education" hits are incidental (grievance routing, RTI authorities, fire-NOC). Treat as **net-new**.
- **GAP list (to be designed, not built):**
  - New edition + admin edition + DB CHECK values and a `PROFILES` entry (data, per section 3).
  - Student-lifecycle domain service and modules (admissions -> enrolment -> fees -> exams -> results -> alumni); none exist.
  - Pay-rule pack for UGC/AICTE scales (UGC pay scales are not in any rule-pack today); accounting basis (likely govt-grant + accrual hybrid) and statutory pack (UGC/AICTE reporting) undecided.
  - Default module set and isolation tier: ASSUMPTION - verify (likely dedicated for central universities).
- **Active:** no. Not to be shown as an existing segment in product materials.

## 3. How a segment is defined and governed

A segment is **data, not a code fork**:

1. **Org-profile data** - one `PROFILES` entry (`packages/tenant-profile/src/index.ts`) with typed `ProfileSettings` (basis, budget control, CoA template, statutory pack, fund accounting, entity identity) plus its `composition.org_profile` row (terminology, statutory, reservation, default modules).
2. **Rule packs** - `rule_packs` JSON (pay, leave, appraisal, separation, procurement, audit). **Current state: these are decorative display labels.** Admin migration 0062 states "the strings in rule_packs ... are DISPLAY LABELS, not behaviour; nothing reads them to decide behaviour". Behaviour comes from stored per-tenant settings (e.g. `gl.finance_settings`). Pay-rule packs (7th CPC, IDA/CDA, CTC, UGC) are therefore not yet driving payroll.
3. **Entitlement set** - `module_bundle` rows (`bundleCode`) composed at onboarding when `composeOnOnboard` is true, initially in shadow enforcement mode.

Per-tenant finance behaviour is keyed on `gl.finance_settings` (`accounting_basis`, `coa_template`, `fund_accounting`, `gst_registered`, `entity_type`, `accounting_standard`), changed only via the maker-checker approvals route; `profile_code`/`coa_template` are not API-settable (finance 0160, 0173, 0186).

**Governance:** a new or changed segment is **configurable-rule, never an edition fork** (enforced by `packages/tenant-profile/tests/no-edition-forks.test.ts`). Changes ship behind `TENANT_PROFILES_ENABLED` (default off), are additive and idempotent, and must pass the reviewer-panel approval (domain, data-model, architecture/isolation lenses) with golden tests proving other segments byte-identical (`docs/design/MSME-COMMERCIAL.md`, `PSU-SEGMENT.md`). Bump `PROFILE_CATALOGUE_VERSION` on any definition change.

## 4. Isolation tiers - what exists
`packages/db/src/tenant-router.ts` supports `pool` (shared per-service DB, default), `silo` (dedicated DB per tenant) and `shard`. There is **no "sovereign" tier** in source and **no per-profile tier assignment** - tier is a tenant-resolver concern. The "natural tier" column above is therefore a product recommendation, flagged ASSUMPTION - verify.

## 5. Open gaps (summary)
1. Education/University segment and student-lifecycle domain - not built.
2. No `msme` key; `small_office` is inactive and carries stale Section 8 rule-pack labels.
3. Rule packs (pay/leave/appraisal) are labels only.
4. PSU audit-profile label mismatch (`cag_dpe` in admin vs `cag_caro` in code); see docs/design/PSU-SEGMENT.md, which proposes dropping the `cag_dpe` label via a forward migration.
5. No profile-to-isolation-tier binding; no sovereign tier.
6. Inactive placeholders `private`, `ngo`, `cooperative` exist in `PROFILES` (legacy behaviour) - out of scope here.
