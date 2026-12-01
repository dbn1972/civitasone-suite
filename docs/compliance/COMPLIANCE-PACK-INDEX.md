---
title: "CivitasOne Compliance Pack: Index, Audit of Existing Docs and Posture Summary"
doc_type: compliance
status: draft
owner: Compliance Documentation Lead
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/COMPLIANCE.md
  - docs/SECURITY.md
  - docs/SECURITY-REVIEW.md
  - docs/GIGW-COMPLIANCE-CHECKLIST.md
  - docs/compliance/VAPT-ASSESSMENT-2026.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - docs/specs/audit/FRS.md
  - docs/specs/identity/FRS.md
  - docs/architecture/MULTI-TENANCY.md
  - docs/design/SECURITY-ARCH.md
---

# CivitasOne Compliance Pack: Index, Audit of Existing Docs and Posture Summary

## Purpose

This is the entry point to the CivitasOne compliance pack. It tells an auditor, a department CISO or an STQC assessor what compliance documentation exists, how reliable each existing document is, and where the product currently falls short of each Indian regime that applies to it. It is deliberately honest: it records what is built, what is a documented gap, and what is only a plan. It does not claim any certification. No STQC, GIGW, CERT-In empanelled-auditor or ISO certificate is evidenced in the repository (src: `docs/design/SAD.md` risk list, item 7; `docs/design/HLD.md` R-7).

## Scope

In: the six compliance topics below, for all segments (`govt_dept`, `psu`, `section8`, `msme`, `education`) unless a doc says otherwise. Out: legal advice, statute interpretation, and any control not visible in the repository. Statutory timings quoted here (6-hour CERT-In reporting, 180-day logs) are taken from repo docs, not from the directions themselves, and are flagged for legal verification.

## The pack

| # | Document | Regime | One-line posture |
|---|---|---|---|
| 1 | [CERT-IN-READINESS.md](./CERT-IN-READINESS.md) | CERT-In directions | Audit fields and a 180-day retention marker exist; no purge, no incident runbook, no automated reporting |
| 2 | [DPDP-DATA-PROTECTION.md](./DPDP-DATA-PROTECTION.md) | DPDP Act 2023 | Consent and field encryption exist in visitor-service only; erasure paths report success without fully erasing; plaintext Aadhaar and phone in several services |
| 3 | [DATA-LOCALISATION-RESIDENCY.md](./DATA-LOCALISATION-RESIDENCY.md) | Data residency | Mumbai and on-prem are design targets; silo residency wiring is open; no Tier-3 sovereign evidence |
| 4 | [GIGW-WCAG-CONFORMANCE-STATEMENT.md](./GIGW-WCAG-CONFORMANCE-STATEMENT.md) | GIGW 3.0, WCAG 2.2 AA | Automated axe gate and many component fixes; no manual assistive-technology test; self-assessment only |
| 5 | [STQC-READINESS-EVIDENCE-INDEX.md](./STQC-READINESS-EVIDENCE-INDEX.md) | STQC | Evidence index; no STQC engagement or certificate on record |
| 6 | [SOD-AND-AUDIT-INTEGRITY.md](./SOD-AND-AUDIT-INTEGRITY.md) | GFR, IT Act s.65B evidence | Strong SoD in workflow and finance; refund, project fund release and contract amendment lack it; audit hash chain is never verified |

## Audit of existing compliance documentation

| Existing doc | What it covers | Reliability and issues found |
|---|---|---|
| `docs/COMPLIANCE.md` (v0.1.0) | Regulation-to-feature mapping: DPDP, CERT-In, GFR, CSMOP, IT Act s.65B, RBI/PFMS | Mapping aid only. It states consent, erasure, PII encryption and audit verification as shipped. The FRS set and defect report contradict several: audit chain re-verification has no caller (DEF-06), visitor erasure-by-phone is a no-op (DEF-01), cdp erasure leaves the profile (DEF-04), PII is plaintext in vendor, refund, municipal services and notification (DEF-10 to DEF-12, DEF-41). Treat sections 2, 3, 6 and 9 as aspirational until the gaps close. |
| `docs/SECURITY.md` | Binding security programme, control families, SAST gate, compliance mapping | Policy, not evidence. Claims "CERT-In 6-hour incident reporting automated" (section 6); `docs/design/SECURITY-ARCH.md` Appendix A item A6 and the GIGW checklist rate this Partial and unverified. |
| `docs/SECURITY-REVIEW.md` | Security review record | ⚠ ASSUMPTION — verify: read only by size and title in this pass; findings not re-derived here. |
| `docs/GIGW-COMPLIANCE-CHECKLIST.md` | Internal GIGW 3.0 self-assessment, four sections, implementing paths | Honest and well scoped. Known stale items: its RPO/RTO line (1 h / 30 min) conflicts with the canonical 15 min / 4 h (SECURITY-ARCH Appendix A7); it says the lifecycle DR row is "Implemented" while also stating the conflict. Its own scope note says several GIGW checkpoints map poorly onto an internal ERP. |
| `docs/compliance/VAPT-ASSESSMENT-2026.md` | VAPT, 2026-06-21, 0 Critical / 3 High / 8 Medium / 12 Low open | Conditional pass for pilot only. Open: MFA not mandatory (VAPT-010), no proven restore drill (VAPT-011), DSC signing is a stub (VAPT-012). Dated 2026-06-21; ⚠ ASSUMPTION — verify which items have closed since. The report lists nine Open rows but the summary table says 3 High and 8 Medium; counts are not reconciled in the source. |
| `docs/design/SECURITY-ARCH.md` | Authn, authz, tenancy, audit, threats, compliance mapping | Best single source; it flags its own unverified claims in Appendix A. It cites a consent manager at `data-governance/consent.ts`; the real path is `packages/data-governance/src/consent.ts`. |
| `docs/security/THREAT-MODEL.md`, `SAST-FINDINGS-2026-06.md`, `SAST-REMEDIATION-2026-06.md` | Threat model and SAST outcomes | Referenced by the STQC index; not re-verified here. |

Coverage gaps found by this audit (before this pack): no CERT-In incident-response runbook (`docs/runbooks/` has none; the GIGW checklist says so), no DPDP-specific document, no data-localisation document, no accessibility conformance statement, no STQC evidence index, and no single SoD map.

## Cross-cutting posture summary

1. Built and evidenced: per-service databases with forced row-level security on the audit store, SHA-256 chained audit rows with DB triggers against UPDATE, DELETE and TRUNCATE, workflow maker-checker (`SOD_SELF_APPROVAL`, `SOD_REPEAT_ACTOR`), finance creator-cannot-approve, 30-minute access tokens, CI security scanning (`.github/workflows/security.yml`), axe-core accessibility gate.
2. Documented and not yet working: audit chain verification, 180-day retention enforcement, DPDP erasure end to end, field encryption outside visitor-service, MFA enforcement at sign-in, step-up authentication, silo-tenant residency and BYOK.
3. Not started or not evidenced: STQC engagement, formal GIGW audit, manual assistive-technology testing, CERT-In incident runbook, DPDP breach-notification procedure, Tier-3 sovereign hosting evidence.

## Consolidated open-item register (compliance-relevant)

Severity and IDs are from `docs/DEFECT-REMEDIATION-REPORT.md` at origin/main `74c6918cd` (itself a documentation-grounded synthesis, not a fresh code audit). Remediation is reported as in progress; ⚠ ASSUMPTION — verify the current state of each row on main before relying on it, as some may already be merged.

| Item | Severity | Topic | Doc |
|---|---|---|---|
| DEF-01 Visitor erasure-by-phone no-op, "accepted" SMS still sent | Critical | DPDP | DPDP |
| DEF-04 cdp DSAR erasure leaves profile and events | High | DPDP | DPDP |
| DEF-10, 11, 12 Plaintext Aadhaar, phone, name (vendor, municipal, refund) | High | DPDP | DPDP |
| DEF-13 Visitor `consent_log` stores raw phone | High | DPDP | DPDP |
| DEF-22 Biometric photo purge not implemented | High | DPDP | DPDP |
| DEF-06 Audit chain never verified | High | Audit, CERT-In | SoD/Audit, CERT-In |
| DEF-43 Audit retention not enforced, no external chain anchor | Medium | CERT-In | CERT-In |
| DEF-08 Refund has no SoD between approve, disburse, reconcile | High | SoD | SoD/Audit |
| DEF-28 Project fund release created already approved | High | SoD | SoD/Audit |
| DEF-36 Contract amendment needs no approval or SoD | High | SoD | SoD/Audit |
| DEF-05 Gateway trusts client `x-tenant-id` in non-enforcing modes | High | Tenancy | DPDP, Residency |
| DEF-14, DEF-23 Fleet-wide `x-internal` secret; step-up token never validated | High | Security | STQC |
| DEF-44, DEF-68 Audit export signing and cross-tenant read controls | Medium | Audit | SoD/Audit |
| GIGW: manual AT testing, Flutter review, re-certification cadence | n/a | Accessibility | GIGW |

## Assumptions & open questions

- ⚠ ASSUMPTION — verify: per-item remediation status for every DEF row above (owner: Platform/QA).
- ⚠ ASSUMPTION — verify: statutory timings and thresholds cited from repo docs against the current directions and DPDP Rules (owner: Legal and Compliance).
- ⚠ ASSUMPTION — verify: `docs/SECURITY-REVIEW.md` content (owner: Security Lead).
- Open: whether the product is in scope of GIGW as a public site or only as an internal back-office suite (the GIGW checklist raises this; owner: client agency with Product).

## Change log

| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Compliance Documentation Lead | Initial pack index and audit of existing docs |
