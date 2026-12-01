---
title: "STQC Readiness and Evidence Index"
doc_type: compliance
status: draft
owner: Security Lead
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/GIGW-COMPLIANCE-CHECKLIST.md
  - docs/compliance/VAPT-ASSESSMENT-2026.md
  - docs/design/SECURITY-ARCH.md
  - docs/design/SAD.md
  - docs/security/THREAT-MODEL.md
  - docs/security/SAST-FINDINGS-2026-06.md
  - docs/security/SAST-REMEDIATION-2026-06.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - .github/workflows/security.yml
  - .github/workflows/dr-drill.yml
---

# STQC Readiness and Evidence Index

## Purpose

Lists the evidence a Standardisation Testing and Quality Certification (STQC) or empanelled-auditor assessment would ask for, where it lives in the repo, and how ready each item is. It does not claim that an assessment has started or passed. No STQC engagement, certificate or report is evidenced in the repository (src: `docs/design/HLD.md` R-7; `docs/design/SAD.md` risk 7).

## Scope

Application security testing, accessibility (GIGW), quality and process evidence for the web platform. The specific STQC scheme, test plan and fees are not defined in the repo. ⚠ ASSUMPTION — verify: scheme and scope with STQC or the customer.

## Evidence index

Readiness: **Ready** (artifact exists and is credible), **Partial**, **Missing**.

| # | Evidence item | Location | Readiness | Remarks |
|---|---|---|---|---|
| 1 | Architecture and security architecture | `docs/design/HLD.md`, `SAD.md`, `SECURITY-ARCH.md` | Ready | Self-flagging of unverified claims in SECURITY-ARCH Appendix A |
| 2 | Threat model and abuse cases | `docs/security/THREAT-MODEL.md` (2026-06-30) | Partial | ⚠ ASSUMPTION — verify freshness against current services |
| 3 | SAST results and fixes | `docs/security/SAST-FINDINGS-2026-06.md`, `SAST-REMEDIATION-2026-06.md`; CodeQL in `security.yml` | Partial | June 2026; re-run before submission |
| 4 | Dependency, container and secret scanning | `.github/workflows/security.yml` (dependency-audit, Trivy, gitleaks, CodeQL) | Ready | CI evidence needs exporting for the assessor |
| 5 | DAST | ZAP baseline in `security.yml` | Partial | Runs against a mock gateway and is non-blocking |
| 6 | VAPT report | `docs/compliance/VAPT-ASSESSMENT-2026.md` | Partial | In-house, 2026-06-21, conditional pass; 3 High open (MFA, restore drill, DSC stub). External pen-test recommended and not done |
| 7 | Access control and tenancy proof | `docs/architecture/MULTI-TENANCY.md`, `docs/TX-012-test-role-rls-posture.md`, `tests/quality-program/L6-security/` | Partial | RLS test roles verified NOBYPASSRLS; gateway tenant-header issue DEF-05 open |
| 8 | Audit trail and immutability | `docs/specs/audit/FRS.md`, `tests/quality-program/L6-security/audit-immutability.test.ts` | Partial | Chain never verified (DEF-06); trigger coverage per environment unverified |
| 9 | Authentication hardening | Realm export `infra/keycloak/civitasone-realm.json`; identity FRS | Partial | MFA not mandatory (VAPT-010); step-up not enforced (DEF-23); shared `x-internal` secret (DEF-14); dev-login route must be off in production (DEF-38) |
| 10 | Data protection evidence | [DPDP-DATA-PROTECTION.md](./DPDP-DATA-PROTECTION.md) | Partial | Plaintext PII in several services |
| 11 | Accessibility conformance | [GIGW-WCAG-CONFORMANCE-STATEMENT.md](./GIGW-WCAG-CONFORMANCE-STATEMENT.md), `docs/GIGW-COMPLIANCE-CHECKLIST.md`, axe CI job | Partial | No manual AT report |
| 12 | Backup, restore, DR | `.github/workflows/dr-drill.yml`, `scripts/ops/restore-drill.sh`, `docs/SELF-HOSTING.md` | Partial | Ephemeral-Postgres drill only; targets differ between docs |
| 13 | Operational runbooks | `docs/runbooks/` (per service) | Partial | No CERT-In incident runbook; no refund runbook |
| 14 | Test strategy and QA gates | `docs/TEST-STRATEGY.md`, `docs/QA-GATES.md`, `docs/QUALITY-SCORECARD.md`, `docs/qa/` | Partial | ⚠ ASSUMPTION — verify currency; not read in this pass |
| 15 | Functional specifications and defect register | `docs/specs/*/FRS.md`, `docs/DEFECT-REMEDIATION-REPORT.md` | Ready | The 93-defect register (3 Critical, 33 High, 57 Medium) is the honest open-risk list; share with the assessor under NDA |
| 16 | Release, change and migration control | `.github/workflows/ci.yml`, migrations under each service | Partial | Change-management policy document not located. ⚠ ASSUMPTION — verify |
| 17 | Source of truth for deployed version | UAT build and deploy notes | Missing | No signed release manifest or SBOM found in this pass. ⚠ ASSUMPTION — verify |
| 18 | Digital signature (DSC) | VAPT-012 | Missing | DSC signing is a stub; e-sign providers return fake output in estab, contract and document (DEF-78). Do not offer as legally valid |
| 19 | Formal certifications (ISO 27001, SOC 2, STQC) | none | Missing | Control mapping only (SAD risk 7) |

## Pre-submission blockers

An assessor is likely to find these quickly, so close or disclose them first:

1. DEF-06 (audit chain unverified), DEF-05 (tenant header), DEF-14 and DEF-23 (internal secret, step-up).
2. DEF-01, DEF-10, DEF-11, DEF-12 (erasure no-op, plaintext Aadhaar and PII).
3. DEF-08, DEF-28, DEF-36 (missing SoD in money and contract flows; see [SOD-AND-AUDIT-INTEGRITY.md](./SOD-AND-AUDIT-INTEGRITY.md)).
4. DEF-02 and DEF-03 (payments accepted on typed references) and DEF-18, DEF-19, DEF-17, DEF-78 (stubs that report success): these are false-success behaviours that a functional test will expose.
5. MFA enforcement and an external VAPT.

## Suggested sequence

1. Verify defect states on main and refresh this index. 2. Close the blockers above. 3. Re-run SAST, ZAP against the real gateway, and an external VAPT. 4. Commission a manual accessibility audit. 5. Assemble an evidence bundle (this index, CI exports, drill logs). 6. Engage STQC.

## Gaps

No STQC scheme definition, no test plan, no named assessor, no SBOM or signed release evidence, no manual accessibility report, no external VAPT.

## Assumptions & open questions

- ⚠ ASSUMPTION — verify: STQC scheme and scope (owner: Product with customer).
- ⚠ ASSUMPTION — verify: documents marked "not read in this pass" (owner: QA Lead).
- Open: who is the single accountable owner for certification (owner: Security Lead).

## Change log

| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Compliance Documentation Lead | Initial draft |
