---
title: "GIGW 3.0 and WCAG 2.2 AA Accessibility Conformance Statement (VPAT-style)"
doc_type: compliance
status: draft
owner: Accessibility Lead
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/GIGW-COMPLIANCE-CHECKLIST.md
  - docs/design/SECURITY-ARCH.md
  - apps/web/tests/a11y/a11y-baseline.json
  - apps/web/src/lib/contrast.ts
  - apps/web/src/app/layout.tsx
  - apps/web/src/messages/en.json
  - .github/workflows/ci.yml
---

# GIGW 3.0 and WCAG 2.2 AA Accessibility Conformance Statement (VPAT-style)

## Purpose

A VPAT-style statement of where the CivitasOne web application stands against WCAG 2.2 Level AA and the four GIGW 3.0 sections. It is an internal self-assessment grounded in `docs/GIGW-COMPLIANCE-CHECKLIST.md`. It is not an STQC certificate and must not be presented as one.

## Scope

Product: the Next.js web app `apps/web` (English and Hindi via next-intl). The Flutter app `apps/mobile` is assessed only as "not yet reviewed". Evaluation method: repository evidence and CI gates; no manual assistive-technology testing has been recorded (src: GIGW checklist section 5.2). Conformance terms: **Supports**, **Partially supports**, **Does not support**, **Not evaluated**. Where the only evidence is automated testing, the entry says so, because automated tools detect only part of WCAG.

## Evaluation summary

| Item | Value |
|---|---|
| Standard | WCAG 2.2 Level AA; GIGW 3.0 (Quality, Accessibility, Cybersecurity, Lifecycle) |
| Product version | origin/main `74c6918cd`, 2026-12-01 |
| Overall claim | **Partially supports**, unverified by manual testing. No claim of full conformance is made. |
| Automated gate | axe-core job `accessibility` in `.github/workflows/ci.yml`, ratcheted against `apps/web/tests/a11y/a11y-baseline.json` (curated mode, generated 2026-09-17). The baseline file states its entries are known violations, not approved exceptions. It lists 2 incomplete-blocking items: `/dashboard` and `/finance/dashboard`, both `color-contrast`. ⚠ ASSUMPTION — verify the gate's route coverage against the 347 list screens quoted in the checklist |
| Language | `<html lang>` set from the active locale (`apps/web/src/app/layout.tsx:37`); Hindi and English message bundles (`apps/web/src/messages/en.json`, `hi.json`) |

## WCAG 2.2 conformance table (by principle)

| Principle and criteria area | Level | Conformance | Evidence and remarks |
|---|---|---|---|
| Perceivable: text alternatives (1.1.1) | A | Partially supports | `aria-label` audit on icon-only controls in line-item editors (task 23); chart data tables for forecast and radar charts (task 18). Coverage outside those areas not evaluated |
| Perceivable: tables and relationships (1.3.1) | A | Partially supports | Table captions for `AllotmentsTable` and equivalents; required-field `aria-required` and `aria-describedby` on GRN and allotment forms. Other modules not evaluated |
| Perceivable: use of colour (1.4.1) | A | Supports (limited scope) | Variance arrows plus sign plus colour, not colour alone (task 20); status chips use `role="status"` |
| Perceivable: contrast (1.4.3, 1.4.11) | AA | Partially supports | Token-level contrast tested with `apps/web/src/lib/contrast.ts` and `apps/web/tests/a11y/design-tokens.test.ts`; baseline still lists colour-contrast items on two dashboards |
| Perceivable: reflow and resize (1.4.10, 1.4.4) | AA | Not evaluated | Steering requires usability at 1024 px and 768 px; WCAG reflow at 320 px not tested. Table wrapper handles horizontal overflow (`.tbl-wrap`) |
| Operable: keyboard (2.1.1, 2.1.2) | A | Partially supports | `DataTable` rows keyboard-operable; `ConfirmDialog` focus trap. Other widgets not evaluated; no keyboard-trap audit recorded |
| Operable: bypass blocks (2.4.1) | A | Partially supports | Skip link in the root layout and in estab, inventory and procurement layouts. ⚠ ASSUMPTION — verify other module layouts |
| Operable: focus visible, focus not obscured (2.4.7, 2.4.11) | AA | Not evaluated | No test or evidence found |
| Operable: target size minimum (2.5.8) | AA | Not evaluated | No test or evidence found |
| Operable: dragging movements (2.5.7) | AA | Not evaluated | The board and designer features (drag) have no alternative recorded; ⚠ ASSUMPTION — verify |
| Understandable: language of page (3.1.1) | A | Supports | `lang` attribute from locale |
| Understandable: error identification, labels, help (3.3.1 to 3.3.3) | A, AA | Partially supports | Form wiring on selected forms; `HelpTip` exists but coverage across screens is not gated (checklist 5.1 Partial) |
| Understandable: consistent help, accessible authentication (3.2.6, 3.3.8) | A, AA | Not evaluated | Sign-in is a Keycloak flow; TOTP entry is a code field; not assessed |
| Robust: name, role, value, status messages (4.1.2, 4.1.3) | A, AA | Partially supports | `aria-live` on `NotificationsPanel`, DFA step change, movement chips. Custom widgets elsewhere not evaluated |
| Assistive-technology testing (screen reader, switch, magnifier) | n/a | Does not support / not done | "Not done" in checklist 5.2; the project's own steering says full validation needs manual testing and expert review |
| Native mobile app (GIGW app guidance) | n/a | Not evaluated | Flutter semantics widgets and `flutter analyze` gate exist; no GIGW mobile checklist has been run |

## GIGW 3.0 section status (from the checklist)

| GIGW section | Attributes (per checklist) | Implemented | Partial | Not done | Principal open items |
|---|---|---|---|---|---|
| 5.1 Quality | 25 | 8 | 1 | 0 | Help and feedback coverage is not CI-gated |
| 5.2 Accessibility | 50 | 10 | 2 | 0 | Manual AT testing absent; Flutter app review absent. The checklist rows count controls evidenced, not the 50 attributes individually |
| 5.3 Cybersecurity | 3 | 4 | 1 | 0 | CERT-In readiness Partial (see [CERT-IN-READINESS.md](./CERT-IN-READINESS.md)); ZAP baseline non-blocking |
| 5.4 Lifecycle | 10 | 3 | 0 | 2 | No re-certification cadence; no GIGW conformity dashboard. RPO/RTO row conflicts with canonical targets (see index) |

Note: the checklist's Summary table counts rows, not GIGW attributes; "Implemented 8 of 25" does not mean 8 attributes are met. Its own scope note says the checklist cannot cite stable attribute IDs. ⚠ ASSUMPTION — verify attribute-level mapping with STQC.

## Gaps

1. No manual assistive-technology test pass (blocks any full WCAG 2.2 AA claim).
2. New WCAG 2.2 criteria (focus not obscured, target size, dragging, accessible authentication) have no evidence.
3. Two known colour-contrast defects in the baseline; the gate's route coverage is unverified.
4. Flutter app not assessed.
5. Scope question unresolved: GIGW targets public websites; this is an internal ERP with some citizen-facing surfaces (municipal services, visitor pre-registration). Which pages are in GIGW scope must be agreed with the client (checklist open item 4).

## What is needed for conformance

Manual testing with NVDA, JAWS or TalkBack plus keyboard-only passes on the top user journeys; fix the two contrast items and regenerate the baseline; add tests for 2.4.11, 2.5.8 and reflow; run a mobile accessibility review; agree GIGW scope; engage STQC or an authorised agency (see [STQC-READINESS-EVIDENCE-INDEX.md](./STQC-READINESS-EVIDENCE-INDEX.md)); set an annual review cadence.

## Assumptions & open questions

- ⚠ ASSUMPTION — verify: axe gate covers all routes claimed (owner: Frontend Lead).
- ⚠ ASSUMPTION — verify: Hindi bundle completeness; visitor console is English only (visitor FRS gap GAP-VISITOR-HOME-05).
- Open: which surfaces are public-facing for GIGW (owner: Product with client agency).

## Change log

| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Compliance Documentation Lead | Initial draft |
