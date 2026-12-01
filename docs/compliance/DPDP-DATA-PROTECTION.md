---
title: "DPDP Act 2023 Data Protection: Consent, Purpose Limitation, Data-Principal Rights"
doc_type: compliance
status: draft
owner: Data Protection Lead
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/COMPLIANCE.md
  - docs/SECURITY.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - docs/specs/visitor/FRS.md
  - docs/specs/vendor/FRS.md
  - docs/specs/refund/FRS.md
  - docs/specs/engagement-platform/FRS.md
  - docs/specs/identity/FRS.md
  - docs/architecture/MULTI-TENANCY.md
  - docs/design/SECURITY-ARCH.md
  - services/visitor-service/src/shared/pii-crypto.ts
  - services/visitor-service/src/modules/dpdp/consent.ts
  - packages/data-governance/src/consent.ts
---

# DPDP Act 2023 Data Protection: Consent, Purpose Limitation, Data-Principal Rights

## Purpose

Records how CivitasOne handles personal data against the principal DPDP duties, what is really built, and what is open. It replaces the more optimistic DPDP table in `docs/COMPLIANCE.md` section 2 for audit purposes. Readers: Data Protection Officers (DPO), auditors, deploying departments acting as data fiduciaries.

## Scope

Personal data processed by the platform: visitors, street vendors, refund applicants, citizens in municipal services, employees (HRMS), CDP profiles, notification recipients. Out: the fiduciary's own legal notices and policies, and statute section numbers (not cited here; ⚠ ASSUMPTION — verify duties against the Act and the current DPDP Rules, owner Legal and Compliance). The "breach notice within 72 hours" in `docs/SECURITY.md` section 7 is a repo claim, not verified here.

## Control mapping

| Duty | What is built (evidence) | Gaps and open items | Needed for conformance |
|---|---|---|---|
| Consent | Visitor-service writes a consent row before any visit-request PII write, with purpose and `retention_days` (default 365) (FR-VIS-017; `services/visitor-service/src/modules/dpdp/consent.ts`). A shared consent library exists at `packages/data-governance/src/consent.ts`. | No consent record for vendor Aadhaar (DEF-10, NFR-VEND-006). Which other services call the shared consent library was not traced. ⚠ ASSUMPTION — verify. `consent_log.visitor_ref` stores the raw visitor phone, so the consent table itself holds cleartext PII and is not covered by the purge worker (DEF-13). | Consent capture in every service that collects personal data, with purpose, version of notice and withdrawal; scrub existing `visitor_ref` rows |
| Purpose limitation and minimisation | Database per service plus row-level security isolate data by tenant and service (src: `docs/architecture/MULTI-TENANCY.md` sections 1 and 3; `docs/design/SECURITY-ARCH.md`). Visitor policy defaults limit retention. | Isolation is not purpose limitation: roles inside a tenant can over-read. Vendor roles read every registration including plaintext Aadhaar (DEF-21); works contractor phone and email unmasked (DEF-40); document and knowledge shares and ACLs are never consulted (DEF-34). The gateway can read the tenant from a client header in non-enforcing modes (DEF-05). | Per-field read policies, owner-scoped reads, masking by role; fix DEF-05 |
| Security safeguards: encryption at rest | Visitor-service field encryption helper `services/visitor-service/src/shared/pii-crypto.ts`. Identity stores MFA secrets AES-256-GCM (BRL-IDN-009). | Only visitor-service has a PII encryption helper; it is not shared (defect report, Privacy/DPDP theme). Plaintext at rest: vendor Aadhaar and phone (DEF-10), seven municipal services' Aadhaar, name, phone (DEF-11), refund applicant name and phone (DEF-12), notification recipients and bodies (DEF-41), visitor badge payload and `photo_ref` (DEF-42). `docs/COMPLIANCE.md` says PII is AES-256-GCM encrypted with `PII_ENC_KEY`; this holds for visitor fields only. ⚠ ASSUMPTION — verify the env var name in `pii-crypto.ts` | Extract one shared encryption helper, migrate columns, add blind indexes where lookup is needed, key rotation evidence |
| Security safeguards: access and audit | Audit trail with masked actor and IP and an audited reveal (FR-AUDIT-004). | Audit chain unverified (DEF-06); see [SOD-AND-AUDIT-INTEGRITY.md](./SOD-AND-AUDIT-INTEGRITY.md). Tenant config writes leave no audit record (DEF-55). | Close DEF-06, DEF-55 |
| Data-principal right: erasure | Visitor: DPO-submitted erasure request returns 202; purge worker overwrites PII with `[PURGED]` after retention (default 365 days) or erasure SLA (default 72 hours) and cascades to group members and vehicle driver name (FR-VIS-017). CDP: DSAR consumer deletes device tokens, identity links and segment memberships (FR-CDP-005). | Visitor erasure by phone never matches (random-IV ciphertext compared to plaintext), yet returns 202 and sends an "erasure accepted" SMS: PII is retained (DEF-01, Critical; FRS marks the mechanism ⚠ ASSUMPTION — verify by test). Erasure by `visitorRef` is unaffected. CDP erasure leaves the profile row and event-store rows; loyalty and recommendation are not told (DEF-04). Biometric photo deletion 24 h after check-out is not implemented (DEF-22). Evacuation roster in Redis may hold decrypted PII without TTL (DEF-42, unconfirmed). Knowledge and document retention apply is a no-op, no legal-hold gate (DEF-70). No erasure path exists for vendor, refund, municipal, notification data | Blind-index lookup, confirm-after-match SMS, cross-service erasure event with consumers, crypto-shredding or deletion for pool tenants, erasure tests per service |
| Right: access and correction | Rectification is modelled in CDP DSAR (deletes segment memberships on rectification). Visitor access log records PII reads (FR-VIS-017). | No single data-principal portal; visitor FRS found no public self-service route (⚠ ASSUMPTION — verify). Refund FRS: no citizen-facing route. | Define the grievance and access channel per segment; deploy fiduciary-side process |
| Retention limits | Visitor: 365-day default and daily purge worker. Audit: 180-day marker. | Audit, notification, knowledge and document retention are not enforced (DEF-43, DEF-41, DEF-70). Vendor and refund have no retention. | Retention schedule per data class; sweep jobs and evidence |
| Breach detection and notification | Alerting and the audit chain are the detection basis (COMPLIANCE.md section 2). | No DPDP breach-notification procedure or template in the repo. Detection of tampering is blind while the chain is unverified. | Breach runbook shared with the CERT-In IR runbook ([CERT-IN-READINESS.md](./CERT-IN-READINESS.md)) |
| Children, sensitive categories, significant fiduciary duties | Not addressed in the repo. | ⚠ ASSUMPTION — verify applicability per deployment (education segment may process minors' data) | Legal assessment per segment |
| Government identity numbers | Aadhaar stored as 12-character plain text in vendor and municipal services. | High-risk and outside the visitor helper (DEF-10, DEF-11). Aadhaar-specific legal handling not reviewed here. ⚠ ASSUMPTION — verify | Mask on every response, encrypt, restrict, consent; Aadhaar policy decision (vendor FRS open question 6) |

## Gaps

Ranked by risk: DEF-01 (Critical), then DEF-04, DEF-10, DEF-11, DEF-12, DEF-13, DEF-22 (High), then DEF-40, DEF-41, DEF-42, DEF-70 (Medium). The defect report notes the two erasure paths that exist (visitor, CDP) report success without removing everything. Until these close, a deployer must not represent erasure as complete. Remediation is reported in progress; ⚠ ASSUMPTION — verify per-DEF state on main.

## Interim controls a deployer can apply today

- Do not enable vendor, municipal or refund modules with real Aadhaar data until encryption lands, or restrict reads to named officers.
- Use erasure by `visitorRef`, not by phone, and verify the row was stamped.
- Keep the DPO manual-erasure checklist alongside the platform request, and record outcomes outside the platform.
- Mark which tenants use silo databases; erasure by dropping the database is then possible (MULTI-TENANCY.md section 7), but silo is only rolled out for estab-service.

## Assumptions & open questions

- ⚠ ASSUMPTION — verify: DPDP duties and any timelines against the Act and Rules (owner: Legal and Compliance).
- ⚠ ASSUMPTION — verify: which services call `packages/data-governance` consent code (owner: Platform/Identity).
- ⚠ ASSUMPTION — verify: `PII_ENC_KEY` naming and rotation in `pii-crypto.ts` (owner: Platform Security).
- Open: Aadhaar handling policy for vendor and municipal services (owner: Security and privacy owner, vendor FRS item 6).
- Open: DPO role definition per tenant and who receives data-principal requests (owner: deploying department).

## Change log

| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Compliance Documentation Lead | Initial draft |
