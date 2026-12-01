---
title: CivitasOne Documentation Style Guide
doc_type: standard
status: draft
owner: Platform Docs
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - docs/UX-PLAIN-LANGUAGE-REVIEW.md
  - docs/STANDARDS.md
  - docs/GIGW-COMPLIANCE-CHECKLIST.md
  - packages/db/src/tenant-router.ts
  - docs/gap-ledger/ (Wave-1 catalogue vocabulary)
  - apps/web/src/messages/en.json (date, currency and timezone settings strings)
---

# CivitasOne Documentation Style Guide

## Purpose

This guide sets one house style for everything we write: product documentation, in-app text, help pages, runbooks, API references, PR descriptions and release notes. It adapts the Microsoft Writing Style Guide and the Google developer documentation style guide for a multi-segment government ERP whose readers range from a first-time office clerk to an IT administrator.

When this guide and an existing product rule differ, the existing rule wins and this guide must be fixed. Rules adopted from existing docs are cited inline.

## Scope

- Applies to all prose under `docs/`, in-app copy (`apps/web/src/messages/*.json`), help content, error messages and API descriptions.
- Does not govern code style. Code standards live in [docs/STANDARDS.md](../STANDARDS.md) section 8.
- Two audiences, two registers (see section 1.3): **end-user text** (clerks, officers) and **technical text** (administrators, developers, operators).

---

## 1. Voice and tone

### 1.1 The baseline (from Microsoft and Google)

- **Be clear and direct.** Lead with what the reader needs to do or know.
- **Use second person.** Write "you", not "the user" or "the operator".
- **Use present tense.** "The system saves the draft", not "will save".
- **Use active voice.** "Select Save", not "Save should be selected". Passive voice is acceptable only when the actor is unknown or irrelevant.
- **Use imperative mood for steps.** "Enter the sanction number."
- **Be warm, not casual.** No slang, jokes or exclamation marks in procedures.

### 1.2 Plain language for government users

Adopted from [UX-PLAIN-LANGUAGE-REVIEW.md](../UX-PLAIN-LANGUAGE-REVIEW.md): **write for a clerk, not an engineer.** If a word needs a glossary, rewrite it or give it a tooltip. That document's replacement table is binding for end-user text and is reproduced in section 3.

Also adopted from that review:

1. Give every primary screen a one-line plain description of what it is for and who it helps.
2. Every empty state says what to do next ("No bills yet. Add your first bill to get started"), not just "No records found".
3. Every destructive confirmation says what will happen and whether it can be undone.
4. Name the real thing, not the pattern: "Send for approval", not "Trigger maker-checker".
5. Show a real example beside inputs ("e.g. District Industries Centre, Bhubaneswar").
6. Keep an established government term and add a tooltip rather than inventing a new word (Sanction, Indent, UC).

### 1.3 Two registers

| Register | Reader | Rule |
| --- | --- | --- |
| End-user | Clerk, officer, approver | Plain words only. Never show internal plumbing (outbox, DLQ, idempotency, CQRS). |
| Technical | Administrator, developer, operator | Precise terms allowed, defined on first use. Link to the glossary term. |

### 1.4 Error and status messages

Per [STANDARDS.md](../STANDARDS.md) section 4: say what happened and what to do, place it near the cause, and never expose stack traces or internal identifiers to end users. Per section 3.2 of that document, state limits in the message ("Enter 1 to 200 characters").

---

## 2. Structure and readability

- **Short sentences.** Aim for 25 words or fewer. One idea per sentence.
- **Short paragraphs.** Three to four sentences.
- **Front-load.** Put the conclusion, the action or the condition first. "To archive an office, select Archive", not "If you want to, you can archive an office by selecting Archive".
- **Meaningful headings.** A heading states the topic or task ("Add a vendor"), not a vague label ("Overview" repeated). Use sentence case. Headings must nest without skipping levels (WCAG 2.2 SC 1.3.1, 2.4.6).
- **Task headings start with a verb.** "Set up your office". Concept headings use a noun phrase.
- **Use lists for sequences and sets.** Numbered lists for ordered steps, bulleted lists for unordered items. One action per step.
- **Use tables for comparisons** and for reference data with two or more attributes. Do not use tables for layout.
- **State prerequisites before the steps**, not inside them.
- **Say what the reader will see after a step** only where a wrong result is likely.
- **Define a term on first use** in each document, then use it consistently.

---

## 3. Terminology and capitalization

One spelling per term. Lowercase common nouns; capitalize only proper nouns, product names and UI labels. Terms below are drawn from the Wave-1 gap-ledger catalogues (`docs/gap-ledger/`) and `docs/UX-PLAIN-LANGUAGE-REVIEW.md`.

### 3.1 CivitasOne platform terms

Use the **technical** form in technical text and the **end-user** form in anything a clerk reads.

| Concept | Technical text | End-user text | Notes |
| --- | --- | --- | --- |
| Tenant | tenant | your office, your organisation | Per UX-PLAIN-LANGUAGE-REVIEW.md. Never "client" or "customer account" for the isolated unit. |
| Module | module (lowercase; "Finance module") | the part you use / section | Module names are proper nouns: Finance, HRMS, Procurement. |
| Module enablement | enable a module | turn on the parts you use | Do not write "enablement" in end-user text. |
| Segment | segment | (avoid) | Means a market segment of customer (for example government small office, PSU). In the CDP catalogue, "segment" also means an audience group. Write "customer segment" or "audience segment" when both meanings could apply. |
| Tenant type / org-profile | org-profile (hyphenated, lowercase) | your office type | The code uses `org_profile`; write `org_profile` only in code formatting. ⚠ ASSUMPTION — verify that "org-profile" is the intended prose form. |
| Row-level security | row-level security (RLS) | (hide) | Spell out on first use in each document, then "RLS". Never "row level security". |
| Maker-checker | maker-checker | Submit for approval / Send for approval | Hyphenated. In technical text only, as the name of the control. |
| Entitlement | entitlement | what your plan includes | Means a feature or module a tenant is licensed for. Do not use for a staff benefit; write "staff entitlement" or the specific benefit (for example "leave entitlement") for that sense. |
| Isolation tier | isolation tier | (hide) | Values are `pool`, `silo` and `shard` (`TenantTier` in `packages/db/src/tenant-router.ts`). `pool` is the default: tenants share a per-service database. Write the value in code formatting; use "shared" only as a plain-English description of `pool`, never as a value. |
| Role / permission | role, permission | what people can do | "Role-based access control (RBAC)" on first use in technical text only. |
| Break-glass access | break-glass access | emergency access | The review writes "Breakglass"; this guide uses the hyphenated form in technical text. |
| Audit trail | audit trail | history of changes | Two words. |
| Correlation ID | correlation ID | (hide) | Header is `x-correlation-id`, in code formatting. |

### 3.2 Terms to hide from end users

Per UX-PLAIN-LANGUAGE-REVIEW.md: Outbox, DLQ / dead-letter queue, Revalidate, Idempotent, CQRS and similar engineering terms must never appear in end-user UI or help. Show "Setup health" or "Is everything ready?" instead of "Readiness score" and "Production gates".

### 3.3 Replacement table for end-user text

Adopted as written from UX-PLAIN-LANGUAGE-REVIEW.md section 1:

| Instead of | Write |
| --- | --- |
| Entity / Record entity | Record (a bill, a file, a person); name the actual thing |
| Empanelment | On our approved list |
| Beneficiary / Grantee | The person or group receiving the grant |
| Disbursement | Payment / money released |
| Org hierarchy | Your offices and branches |
| GRN | Goods received note (delivery check); spell out at least once per screen |
| GL | General ledger; spell out on first use |
| Sanction | Keep; established term |
| Indent | Keep; tooltip "a request to buy something" |
| UC / Utilisation Certificate | Keep; tooltip "proof the money was spent correctly" |

### 3.4 Capitalization rules

- Sentence case for headings, buttons, menu items and table headers.
- Capitalize product and module names: CivitasOne, Finance, HRMS.
- Capitalize statutory and scheme names as issued (see section 4.4). Do not capitalize generic uses ("a financial rule" vs "General Financial Rules (GFR)").
- Write acronyms in capitals without full stops: GRN, UC, GL, RLS.
- Spell out an acronym on first use per document, with the acronym in brackets.

---

## 4. Indian English and government conventions

### 4.1 Spelling

Use Indian English, which follows British spelling: **organisation**, **utilisation**, **programme** (for a government programme), **centre**, **licence** (noun) and **license** (verb). This matches existing text ("Utilisation Certificate", "Organisation name"). Code identifiers and API fields keep their existing American spellings (for example `organization` if it exists in code); do not rename them for prose style. ⚠ ASSUMPTION — verify that British spelling is the confirmed product choice for all modules.

### 4.2 Numbers and Indian numbering

- Use **lakh** (1,00,000) and **crore** (1,00,00,000) where the audience expects them: in-app amounts, help examples and finance explanations. The product already does this (for example "₹25 lakh", "₹48.6 lakh" in `en.json`).
- On first use in a document aimed at mixed audiences, give both: "₹25 lakh (₹2.5 million)".
- In tables, API output and technical text, use plain digits with no grouping ambiguity, or ISO-style grouping. Do not mix Indian and international grouping in one column.
- Money in the system is `bigint` minor units with an ISO 4217 code ([STANDARDS.md](../STANDARDS.md) section 8). Documentation shows the display value; API docs show the stored form.

### 4.3 Currency, dates and time

| Item | Rule | Source |
| --- | --- | --- |
| Currency symbol | Write ₹ before the amount with no space: ₹48,600. Use "INR" for the code in technical text and tables. | `en.json` (`curInr`) |
| Date format in prose and UI | dd/MM/yyyy (GFR 2017 setting). In running prose prefer "1 December 2026". | `en.json` (`dfGfr`) |
| Date format in code, logs, API | ISO 8601, yyyy-MM-dd | `en.json` (`dfIso`); STANDARDS.md section 8 |
| Doc metadata dates | yyyy-MM-dd | front-matter convention |
| Time zone | IST (Asia/Kolkata) +05:30 for display; stored in UTC | `en.json` (`tzIst`); STANDARDS.md section 8 |
| Financial year | Starts 1 April. Write "FY 2026-27". | `en.json` (`fyApril`). ⚠ ASSUMPTION — verify the "FY 2026-27" notation. |
| 24-hour clock | Use 24-hour time in technical text. ⚠ ASSUMPTION — verify for end-user text. | none |

### 4.4 Statutory and scheme terms

Capitalize as issued and spell out on first use in each document. These terms appear throughout the Wave-1 catalogues.

| Term | Write as | Notes |
| --- | --- | --- |
| GFR | General Financial Rules (GFR) | The product uses GFR 2017 for its date format. |
| 7th CPC | 7th Central Pay Commission (7th CPC) | Ordinal as "7th", not "seventh", in all text. |
| FCRA | Foreign Contribution (Regulation) Act (FCRA) | Write the Act name as issued. ⚠ ASSUMPTION — verify the exact title in legal review. |
| GeM | Government e-Marketplace (GeM) | Keep the mixed-case "GeM". |
| PFMS | Public Financial Management System (PFMS) | |
| TDS, GSTIN, IFSC, DSC | Spell out on first use | DSC = digital signature certificate. |
| Aadhaar | Aadhaar | One spelling. Never show a full Aadhaar number in examples; use a placeholder such as `XXXX XXXX 1234`. |

When a statutory rule changes (for example the gratuity ceiling in `en.json`), cite the effective date ("w.e.f. 01.01.2024") instead of writing "currently".

### 4.5 Transliteration and names

- Use the official spelling used by the issuing authority for place names, schemes and offices (for example "Bhubaneswar").
- Transliterate Hindi and regional terms in the Latin script only when no English term is established. Give the English meaning in brackets on first use.
- Do not translate an established statutory name or a proper noun inside running text. Keep it as issued and add the meaning separately.
- Use the same Latin spelling for a transliterated term everywhere. Record the chosen spelling in the glossary. ⚠ ASSUMPTION — verify that a shared glossary of transliterations will be owned by Platform Docs.
- Examples use realistic Indian names, offices and amounts, never "Test" or "UAT placeholder" as display text. (Reflects the owner's seed-data preference recorded for UAT; apply it to documentation examples too.)

---

## 5. Accessibility and inclusive language

Aligned to GIGW 3.0 (Accessibility section, built on WCAG 2.2 AA) as tracked in [GIGW-COMPLIANCE-CHECKLIST.md](../GIGW-COMPLIANCE-CHECKLIST.md). Note that checklist's own caveat: automated checks alone do not establish full conformance.

- **Alt text.** Every informative image has alt text that states what the image shows and why it matters. Decorative images have empty alt text. Do not start with "Image of". The checklist records `aria-label` on icon-only controls and screen-reader data tables beside charts; do the same in docs: describe a chart's finding in the text next to it.
- **Descriptive link text.** Link text names the destination ("Help Centre: Procurement guide"), never "click here" or "read more". Do not use a bare URL as link text in running prose.
- **No sensory-only cues.** Do not rely on colour, shape, position or sound: not "the red button" or "the menu on the right". Name the control: "Select Archive". This matches the checklist's non-colour-only status rule (arrows plus sign plus colour) and [STANDARDS.md](../STANDARDS.md) section 3.4 ("colour is never the only error indicator").
- **Tables.** Give tables a header row and, where it helps, a caption. Keep them simple: no merged cells.
- **Headings and lists.** Use real headings and list syntax so assistive technology can navigate.
- **Plain terms.** Prefer common words. Spell out abbreviations on first use.
- **Keyboard and screen-reader instructions.** When you describe a step, state the control name, not the mouse action. Say "select", not "click", so the instruction works for keyboard and touch.
- **Inclusive language.** Use gender-neutral wording ("they", "the officer"). Do not use ableist or violent metaphors. Prefer "allow list" and "block list" to older terms. Prefer "primary" and "replica". Describe people by role, not by assumed ability, caste, religion or region.
- **Error and form guidance** follow [STANDARDS.md](../STANDARDS.md) section 3.4: visible labels, programmatically associated errors, required state announced.

---

## 6. Localization readiness

Bilingual content (Hindi and English) is implemented through next-intl (`apps/web/src/messages/en.json`, `hi.json`), per the GIGW checklist. Regional languages are anticipated; [STANDARDS.md](../STANDARDS.md) section 3.2 already requires Hindi, Odia and Bengali text to render safely. Write so that translation is cheap and correct.

- **Externalize every UI string.** No user-visible text in code. Add it to the message files with a descriptive key.
- **Do not build sentences by concatenation.** Use whole sentences with named placeholders: "{count} bills are waiting for approval". Word order differs by language.
- **Use ICU plural and select forms** for counts and gender-dependent text. ⚠ ASSUMPTION — verify that the project's next-intl setup uses ICU message syntax (next-intl does support it).
- **Avoid idioms, metaphors and humour.** "Get the ball rolling" cannot be translated.
- **Keep sentences short and complete.** One clause where possible. Avoid noun stacks ("tenant module entitlement audit report").
- **Avoid phrasal verbs** where a plain verb exists ("start", not "kick off").
- **Do not embed text in images.** Provide it as live text.
- **Leave room for expansion.** Hindi and regional text is often longer than English; do not design fixed-width labels around the English length.
- **Do not hard-code formats.** Dates, numbers and currency come from the locale and tenant settings (see section 4.3).
- **Mark non-translatable text.** Product names, code, API paths, statutory acronyms and field names stay as written.
- **Give translators context.** Add a note for ambiguous strings ("Bill" the invoice versus "Bill" the legislation).
- **Hide nothing in translation.** Terms hidden from end users in English (section 3.2) stay hidden in every language.

---

## 7. Formatting conventions

### 7.1 Files and headings

- Markdown, UTF-8, one H1 per file (the title), sentence-case headings, no skipped levels.
- Every doc in `docs/` that is a standard starts with the YAML front-matter shown at the top of this file: `title`, `doc_type`, `status`, `owner`, `version`, `last_updated`, `grounded_in`.
- Sections of a standard: Purpose, Scope, the body, Assumptions and open questions, Change log.
- Mark unverified claims with "⚠ ASSUMPTION — verify". Do not state a fact you have not grounded in the source.
- Never write real secrets, tokens, credentials or personal data. Use placeholders such as `<jwt>`, `<tenant-id>`, `cor_…`.

### 7.2 Lists and tables

- Numbered list for steps; bulleted list for sets. Parallel grammar in every item.
- Start list items with a capital letter. End with a full stop only if the item is a full sentence.
- Table columns have short headers in sentence case. Keep cell text brief.

### 7.3 Callouts

Use blockquote callouts with a bold label. Keep to three kinds.

```markdown
> **Note:** Extra information that helps but is not required.

> **Important:** Information the reader needs to complete the task correctly.

> **Warning:** An action that can lose data, break access or cannot be undone.
```

Do not stack callouts. Do not use a callout for ordinary content.

### 7.4 Code, commands and CLI

- Inline code in backticks for file names, paths, field names, flags, environment variables and values: `x-correlation-id`, `docs/STANDARDS.md`.
- Fenced code blocks with a language tag (`json`, `bash`, `sql`, `ts`).
- Show commands without a prompt character, one command per block where practical. Use `<placeholder>` for values the reader supplies and say what each is.
- Mark output separately from input.
- Never include real hostnames of live systems, credentials or tokens. Use `example` values.

### 7.5 API and endpoint notation

Consistent with [STANDARDS.md](../STANDARDS.md) section 2:

- Write an endpoint as method plus path in code font: for example `GET /v1/{resource}` or `POST /v1/<resource>`. Use `{name}` for path parameters.
- Name the response status and shape: commands return `202 Accepted` with `{ id, status: "accepted", correlationId }`; queries return `200`.
- Use the canonical error `code` values exactly as written (`VALIDATION_FAILED`, `FORBIDDEN`) in code font.
- Show the error envelope in a `json` block.
- Refer to headers by their lowercase wire name: `x-correlation-id`; and to `Authorization: Bearer <jwt>` with a placeholder.

### 7.6 UI element references

- **Bold** the exact label of a UI control as shown on screen: Select **Save**.
- Use "select" for buttons, links, menu items and options; "enter" for typing in a field; "turn on" and "turn off" for toggles; "open" for pages and dialogs.
- Write a path through the UI with a right angle bracket: **Settings** > **Organisation**.
- Refer to a screen by its title, not its route, in end-user text. Show routes (`/setup`, `/help`) in code font in technical text only.
- Refer to the Help Centre and per-module guides ("How this works") by their on-screen names.

---

## 8. Future enhancement: automated style linting

Not wired today. A future step is to enforce this guide in CI with Vale using the Microsoft and Google style packages, plus a project vocabulary file built from section 3. Until then, review against this guide manually.

---

## Assumptions and open questions

1. ⚠ ASSUMPTION — verify: "org-profile" is the intended prose spelling; the code uses `org_profile`.
2. Resolved: isolation tier values are `pool`, `silo` and `shard`, confirmed from `packages/db/src/tenant-router.ts`.
3. ⚠ ASSUMPTION — verify: British spelling is the confirmed choice for all modules and for Hindi-English mixed content.
4. ⚠ ASSUMPTION — verify: dd/MM/yyyy applies to end-user prose as well as the settings option (the setting is labelled "GFR 2017").
5. ⚠ ASSUMPTION — verify: "FY 2026-27" notation and 24-hour time for end-user text.
6. ⚠ ASSUMPTION — verify: the exact legal title of FCRA and other statutes in legal review.
7. ⚠ ASSUMPTION — verify: ICU message syntax in next-intl, and which regional languages are in scope after Hindi.
8. Open: "segment" has two meanings in the Wave-1 catalogues (customer segment, CDP audience segment). Decide whether to rename one.
9. Open: UX-PLAIN-LANGUAGE-REVIEW.md spells "Breakglass"; this guide uses "break-glass". Confirm and update the glossary source.
10. Open: UX-PLAIN-LANGUAGE-REVIEW.md still lists "Sample-data toggle" as not started. Terminology for that feature is not yet set.
11. Open: who owns the shared glossary and the transliteration list (proposed: Platform Docs).
12. Open: this guide was written without reading `hi.json` terminology; Hindi equivalents of section 3 terms are not yet defined.

## Change log

| Version | Date | Author | Change |
| --- | --- | --- | --- |
| 0.1 | 2026-12-01 | Platform Docs | Initial draft. |
| 0.1.1 | 2026-12-01 | Platform Docs | Fix isolation tier values (pool/silo/shard); replace non-CivitasOne endpoint example. |
