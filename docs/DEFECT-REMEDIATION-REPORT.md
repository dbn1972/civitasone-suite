---
title: CivitasOne Consolidated Defect and Remediation Report
doc_type: register
status: draft
owner: Platform/QA
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - docs/specs/finance/FRS.md
  - docs/specs/hrms/FRS.md
  - docs/specs/procurement/FRS.md
  - docs/specs/crm/FRS.md
  - docs/specs/works/FRS.md
  - docs/specs/estab/FRS.md
  - docs/specs/assets/FRS.md
  - docs/specs/contracts/FRS.md
  - docs/specs/legal/FRS.md
  - docs/specs/inventory/FRS.md
  - docs/specs/billing/FRS.md
  - docs/specs/grant/FRS.md
  - docs/specs/audit/FRS.md
  - docs/specs/identity/FRS.md
  - docs/specs/inspection/FRS.md
  - docs/specs/admin/FRS.md
  - docs/specs/analytics/FRS.md
  - docs/specs/knowledge/FRS.md
  - docs/specs/visitor/FRS.md
  - docs/specs/meetings/FRS.md
  - docs/specs/workflow/FRS.md
  - docs/specs/notification/FRS.md
  - docs/specs/project/FRS.md
  - docs/specs/document/FRS.md
  - docs/specs/catalogue/FRS.md
  - docs/specs/report/FRS.md
  - docs/specs/refund/FRS.md
  - docs/specs/field/FRS.md
  - docs/specs/smarttransfer/FRS.md
  - docs/specs/vendor/FRS.md
  - docs/specs/municipal-services/FRS.md
  - docs/specs/engagement-platform/FRS.md
  - docs/specs/ai-services/FRS.md
  - docs/specs/gateway/FRS.md
  - docs/specs/tenant/FRS.md
  - docs/gap-ledger/INDEX.md
---

# CivitasOne Consolidated Defect and Remediation Report

## 1. Executive summary

This report consolidates the **confirmed, material defects** recorded in the Gaps sections of the 35 functional requirements specifications (FRS) under `docs/specs/`. It is one prioritised, executable register. Every row cites the FRS it came from. Pure documentation drift, cosmetic items, items the FRS itself marked as unverified assumptions, and "no BRD found" notes are excluded. Where a row is still partly unconfirmed, its title carries an `[unconfirmed]` tag.

**Total defects: 93.**

### Counts by severity

| Severity | Count |
|---|---|
| Critical | 3 |
| High | 33 |
| Medium | 57 |
| Low | 0 |
| **Total** | **93** |

### Counts by theme

| Theme | Critical | High | Medium | Low | Total |
|---|---|---|---|---|---|
| Privacy/DPDP | 1 | 6 | 4 | 0 | 11 |
| Security | 0 | 4 | 7 | 0 | 11 |
| Financial-Integrity | 2 | 9 | 6 | 0 | 17 |
| Data-Integrity | 0 | 3 | 8 | 0 | 11 |
| Dead-Wiring | 0 | 3 | 6 | 0 | 9 |
| False-Success | 0 | 3 | 13 | 0 | 16 |
| Access-Control | 0 | 5 | 5 | 0 | 10 |
| Not-Built | 0 | 0 | 8 | 0 | 8 |

### Most urgent defects

- **DEF-01** (Critical, Privacy/DPDP): Visitor erasure-by-phone is a no-op, yet an 'erasure accepted' SMS is sent. Erasure by phone never matches: the lookup does eq(visitorPhone, plaintext) against a random-IV encrypted column, so 0 rows update; the route still returns 202 with recordsMarked 0 and the consumer still enqueues the erasure-accepted SMS. PII is retained.
- **DEF-02** (Critical, Financial-Integrity): Payments accepted on a client-supplied reference with no confirmation across municipal-services (16 services). Fee-payment, paymentRef, payBill and recordPayment trust a typed reference, so a fee can be marked paid with no money received.
- **DEF-04** (High, Privacy/DPDP): DSAR erasure in cdp leaves the profile row and event-store rows; downstream services not told. Erasure is reported done while the profile and events remain; loyalty enrolments and recommendations keep the person's data.
- **DEF-05** (High, Security): Gateway trusts a client-controlled x-tenant-id for module gating when edge-verify is off or in audit mode. Module entitlement is decided from a header the caller sets, so a tenant can read as another tenant and bypass module gating.
- **DEF-06** (High, Security): Audit hash-chain is never verified: verifyTenantChain has no caller, no scheduled check or ops endpoint. Tampering with the audit trail would go undetected; the runbook claims an alert and endpoint that do not exist.
- **DEF-07** (High, Financial-Integrity): Tenant plan upgrade fabricates a razorpayOrderId locally; no payment confirmation or activation exists. Upgrade returns an order id Razorpay never issued; no payment, webhook or activation path exists, so upgrades never complete or get charged.
- **DEF-08** (High, Financial-Integrity): Refund: no separation of duties between approve, disburse and reconcile; no reversal. One refund_approver can approve, disburse and stamp reconciliation; refund_approver and refund_admin are indistinguishable.
- **DEF-09** (High, Data-Integrity): Inventory GRN possible double-post: inventory-service and stock-service both subscribe to procurement.grn.accepted for default tenants. Possible double posting of stock receipts and valuation, exposed for default tenants (ledgerSource=stock); which tenants are on the stock ledger is an open question.

Severity rubric: **Critical** = exploitable security, silent privacy breach, or direct financial loss. **High** = integrity or control gap, or clear compliance exposure. **Medium** = functional gap or false success without direct loss. **Low** = minor.

## 2. Master register

Rows are ranked by severity, then urgency, then remediation wave. Source paths are relative to `docs/specs/`.

| ID | Title | Service(s) | Theme | Severity | Affected tenants/segments | Impact | Fix sketch | Source |
|---|---|---|---|---|---|---|---|---|
| DEF-01 | Visitor erasure-by-phone is a no-op, yet an 'erasure accepted' SMS is sent | visitor-service | Privacy/DPDP | Critical | all tenants using visitor | Erasure by phone never matches: the lookup does eq(visitorPhone, plaintext) against a random-IV encrypted column, so 0 rows update; the route still returns 202 with recordsMarked 0 and the consumer still enqueues the erasure-accepted SMS. PII is retained. | Add a keyed blind index on phone, match on it, and send the confirmation only after rows are matched and stamped. | visitor/FRS.md Gaps (erasure by `visitorPhone`); FR-VIS-017 step 3; confirmed in source: dpdp/routes.ts:59, consumer.ts:42 and :73, pii-crypto.ts:124-128 |
| DEF-02 | Payments accepted on a client-supplied reference with no confirmation across municipal-services (16 services) | municipal-services (16), billing BBPS pay-bill | Financial-Integrity | Critical | govt_dept / municipal | Fee-payment, paymentRef, payBill and recordPayment trust a typed reference, so a fee can be marked paid with no money received. | Subscribe to a finance payment-confirmed event; mark paid only on confirmation; verify BBPS callbacks. | municipal-services/FRS.md Gaps (Payment verification); billing/FRS.md Gaps (BBPS) |
| DEF-03 | Vendor licence fee-payment accepts any caller-typed transaction id; registration fee_paid never set; licence fee calculator is dead code | vendor-service | Financial-Integrity | Critical | govt_dept / municipal | Licences can be issued without payment, and the challan uses the registration fee instead of the licence fee schedule. | Wire to finance payment events; call calculateLicenceFeeMinor; gate issue on confirmed payment. | vendor/FRS.md Gaps (Payment confirmation; Licence fee) |
| DEF-04 | DSAR erasure in cdp leaves the profile row and event-store rows; downstream services not told | cdp-service (engagement-platform), loyalty, recommendation | Privacy/DPDP | High | all | Erasure is reported done while the profile and events remain; loyalty enrolments and recommendations keep the person's data. | Delete or irreversibly anonymise profile and events, and publish an erasure event that loyalty and recommendation consume. | engagement-platform/FRS.md Gaps (DSAR erasure does not delete the profile row) |
| DEF-05 | Gateway trusts a client-controlled x-tenant-id for module gating when edge-verify is off or in audit mode | gateway-service | Security | High | tenants on edge-verify off/audit | Module entitlement is decided from a header the caller sets, so a tenant can read as another tenant and bypass module gating. | Derive tenant from verified claims before the module guard in every mode; strip the inbound header. | gateway/FRS.md Gaps (Module guard reads tenant from the inbound `x-tenant-id` header) |
| DEF-06 | Audit hash-chain is never verified: verifyTenantChain has no caller, no scheduled check or ops endpoint | audit-service | Security | High | all | Tampering with the audit trail would go undetected; the runbook claims an alert and endpoint that do not exist. | Expose a verify route, schedule it and alert on mismatch. | audit/FRS.md Gaps (Chain verification is not exposed or scheduled) |
| DEF-07 | Tenant plan upgrade fabricates a razorpayOrderId locally; no payment confirmation or activation exists | tenant-service | Financial-Integrity | High | all | Upgrade returns an order id Razorpay never issued; no payment, webhook or activation path exists, so upgrades never complete or get charged. | Create a real gateway order, add webhook confirmation and an activation consumer. | tenant/FRS.md Gaps (Upgrade is not completed) |
| DEF-08 | Refund: no separation of duties between approve, disburse and reconcile; no reversal | refund-service | Financial-Integrity | High | all | One refund_approver can approve, disburse and stamp reconciliation; refund_approver and refund_admin are indistinguishable. | Enforce distinct actors per stage; add reversal. | refund/FRS.md Gaps (no separation of duty between approving and disbursing) |
| DEF-09 | Inventory GRN possible double-post: inventory-service and stock-service both subscribe to procurement.grn.accepted for default tenants | inventory-service, stock-service | Data-Integrity | High | default tenants (ledgerSource=stock) | Possible double posting of stock receipts and valuation, exposed for default tenants (ledgerSource=stock); which tenants are on the stock ledger is an open question. | Make inventory-service check ledgerSource before posting; cut over default. | inventory/FRS.md Gaps GAP-INV-001 (possible double posting); AC-INV-008 |
| DEF-10 | Street-vendor Aadhaar stored in plain text and returned in list/read responses | vendor-service | Privacy/DPDP | High | govt_dept / municipal | Full 12-digit Aadhaar is exposed to every role that can read registrations, with no masking, encryption or consent record. | Encrypt at rest (reuse visitor pii-crypto), mask in responses, record consent. | vendor/FRS.md Gaps (Aadhaar stored in plain text); NFR-VEND-006 |
| DEF-11 | Municipal services store Aadhaar as plain varchar(12) and applicant name/phone in plain text across market, animal, crematorium, event, roadcut, shop, trade | municipal-services (market, animal, crematorium, event, roadcut, shop, trade) | Privacy/DPDP | High | govt_dept / municipal | Citizen PII is unencrypted at rest in at least 7 services; none uses the visitor pii-crypto helper. | Extract one shared PII-encryption helper into the common scaffold and migrate columns. | municipal-services/FRS.md Gaps (PII: Aadhaar stored as plain varchar(12)) |
| DEF-12 | Refund applicant name and phone stored in cleartext | refund-service | Privacy/DPDP | High | all | Applicant contact data is unencrypted at rest. | Field-encrypt applicant name and phone; mask on read. | refund/FRS.md Gaps (Applicant name and phone are stored in cleartext) |
| DEF-13 | Visitor consent_log stores the raw visitor phone as visitor_ref in an append-only table the purge worker does not cover | visitor-service | Privacy/DPDP | High | all tenants using visitor | Cleartext phone numbers persist indefinitely and survive erasure. | Pass an opaque tracking ref instead of the phone; backfill and scrub existing rows. | visitor/FRS.md Gaps (`consent_log.visitor_ref` is documented as non-PII) |
| DEF-14 | x-internal elevation: one fleet-wide shared secret grants seven roles including super_admin | identity-service (all services) | Security | High | all | Leak of one shared secret yields full platform authority in every service. | Per-service secrets or signed service tokens with scoped roles; rotate. | identity/FRS.md Gaps (`x-internal` elevation) |
| DEF-15 | Refund not validated against the original payment; no duplicate-refund guard | refund-service | Financial-Integrity | High | all | original_transaction_ref and amount are caller-supplied, so one payment can be refunded twice or over-refunded. | Validate against billing/revenue payments and add a uniqueness constraint on the original ref. | refund/FRS.md Gaps (Original transaction is not validated; Duplicate-refund guard) |
| DEF-16 | court.case.created is dead wiring: workflow listens to it while court-service emits court.case.registered | court-service, workflow-service | Dead-Wiring | High | all | Court cases never enter the workflow case registry via events. | Align topic names and add a contract test. | legal/FRS.md Gaps G-LEG-04; workflow/FRS.md Gaps (Court case registration is dead-wired) |
| DEF-17 | Government adapters return fixed 'verified' data whenever a key env var is set, without calling the provider | identity-service (gov-integration adapters) | False-Success | High | all | Identity/entity checks can report verified: true for anyone; downstream trust in KYC is unfounded. | Fail closed unless a real provider call succeeds; label sandbox results. | identity/FRS.md Gaps (Government adapters return fixed data) |
| DEF-18 | Notification email stub marks the delivery delivered and counts quota and billing for a message never sent | notification-service | False-Success | High | all tenants with email on stub | Users and auditors see email notifications as delivered when none left; tenants are billed. | Fail closed like SMS/push when no real adapter is configured. | notification/FRS.md Gaps G-01, G-02 |
| DEF-19 | e-Invoice defaults to mock mode returning a fake IRN and QR | billing-service | False-Success | High | tenants billed for GST e-invoice | Invoices carry an IRN that GSTN never issued unless EINVOICE_MODE is changed. | Fail closed outside live mode; watermark mock output; assert mode at startup in production. | billing/FRS.md Gaps (e-Invoice live mode) |
| DEF-20 | Tenant admin can change own modules and featureFlags through PATCH /config | tenant-service | Access-Control | High | all | A tenant admin can self-grant modules and flags that are meant to be platform-only. | Reject modules/featureFlags in the tenant-admin PATCH body; require platform role. | tenant/FRS.md Gaps (A `tenant_admin` can change own `modules` and `featureFlags`) |
| DEF-21 | Vendor roles can list and read every registration and licence in the tenant; no owner link to the token user | vendor-service | Access-Control | High | govt_dept / municipal | Any vendor can read other vendors' records, including plaintext Aadhaar. | Add an owner link and filter vendor-role reads to own records. | vendor/FRS.md Gaps (Own-record access) |
| DEF-22 | Biometric photo deletion 24 h after check-out is not implemented | visitor-service | Privacy/DPDP | High | all tenants using visitor | Comments promise biometric purge after check-out; no column or worker exists, so photos live until the general purge (default 365 days). | Implement the purge flag and a worker sweep, or correct the stated policy. | visitor/FRS.md Gaps (Biometric photo deletion 24 hours after check-out) |
| DEF-23 | Step-up token is a random UUID that is never stored or validated by any service | identity-service, gateway | Security | High | all | Step-up authentication for sensitive actions is not enforced; the header is only forwarded. | Persist and validate step-up tokens with a short TTL at the guarded routes. | identity/FRS.md Gaps (Step-up token) |
| DEF-24 | Refund payouts never reach the finance ledger | refund-service, finance-service | Financial-Integrity | High | all | Money leaving the treasury is not booked; disbursement events have no consumer. | Add a finance consumer posting refund disbursements. | refund/FRS.md Gaps (No finance posting for refund payouts) |
| DEF-25 | Municipal demand, adjustment, write-off and waiver have no finance posting | revenue-service, finance-service | Financial-Integrity | High | govt_dept / municipal | Receivables are not booked for demands and write-offs, so the ledger diverges from municipal revenue. | Add finance consumers for the revenue demand/adjustment/waiver events. | billing/FRS.md Gaps (Municipal demand, adjustment, write-off and waiver posting) |
| DEF-26 | Grant release records a synthetic transaction id for DBT/cheque/RTGS and carries no fund id to the finance GL | grant-service, finance-service | Financial-Integrity | High | govt_dept | Disbursements show as paid with a mock id and are not posted by fund, so fund accounting is unreliable. | Include fund id in the payment command; require a real rail reference before marking paid. | grant/FRS.md Gaps (`finance.payment.made` handler; Fund-accounting link) |
| DEF-27 | Grant approval controls absent: approved amount not checked against requested or scheme limits; scheme window not enforced | grant-service | Financial-Integrity | High | govt_dept | Grants can be approved above the request or scheme cap and outside the open window. | Validate amount and window at submit and approve. | grant/FRS.md Gaps (Approved amount not checked; Scheme open/close window) |
| DEF-28 | Project fund release is created already approved; no separate approval step | project-service | Financial-Integrity | High | govt_dept | No maker-checker on fund release; pending/returned states are never set. | Insert as pending and require an approver distinct from the requester. | project/FRS.md Gaps (Fund release creation does not require a separate approval) |
| DEF-29 | Billing dunning never runs: no scheduler, retry handler makes no charge, and suspension is a no-op | billing-service | Financial-Integrity | High | all | Overdue invoices are never chased or suspended; a dunning.exhausted event fires after attempts that charged nothing. | Schedule evaluateOverdueSubscriptions, call the gateway, pass subscriptionId in the event. | billing/FRS.md Gaps (Dunning scheduler; Dunning charge; Dunning suspension link) |
| DEF-30 | Asset transfer, disposal and depreciation consumers swallow errors without rethrow or DLQ | assets-service | Data-Integrity | High | all | A failed command is dropped after the 202 is returned, so the asset register silently diverges. | Rethrow to the DLQ and surface status to the caller. | assets/FRS.md Gaps (Depreciation, transfer and disposal consumers catch and log errors) |
| DEF-31 | Workflow rejection of payroll_run and asset_disposal tasks dispatches no reject command | workflow-service, payroll, assets | Data-Integrity | High | all | The instance completes as rejected but the owning payroll run or disposal is untouched. | Dispatch a reject command to the owning service and handle it there. | workflow/FRS.md Gaps (Reject of `payroll_run` and `asset_disposal` tasks) |
| DEF-32 | Legal clearance gate is dead: no PO gate reads it and contract-service never consumes legal.contract_review.cleared | legal-service, procurement-service, contract-service | Dead-Wiring | High | all | High-value POs and contract activation proceed with no legal clearance, contrary to the runbook. | Call getLegalClearance in the PO path and consume the event in contracts. | legal/FRS.md Gaps G-LEG-02; contracts/FRS.md Gaps (Legal link) |
| DEF-33 | Workflow case registry: legal.matter.created, workflow.case.create and citizen.request.created have no emitter; helpdesk payload lacks the id the registry reads | workflow-service, helpdesk, citizen-service | Dead-Wiring | High | all | The registry fills only via manual POST; helpdesk tickets are silently skipped. | Add emitters or retire the topics; send id/sourceRefId in the helpdesk payload. | workflow/FRS.md Gaps (no emitter anywhere; payload mismatch) |
| DEF-34 | Document and knowledge share records are never consulted; any tenant document_user can read any file's metadata | document-service, knowledge-service | Access-Control | High | all | Sharing and per-file permission are cosmetic; access is tenant-wide, and there is no per-file ACL or classification. | Evaluate share/permission in every read path and add an ACL or classification column. | document/FRS.md Gaps G-DOC-05, G-DOC-06; knowledge/FRS.md Gaps (Share records are not consulted) |
| DEF-35 | Workflow task engine never enforces authority limits | workflow-service | Access-Control | High | all | Amount-based approval limits can be bypassed; /authority/check exists but completion paths never call it. | Call the authority check on task completion and escalate or reject over-limit decisions. | workflow/FRS.md Gaps (Authority limits are not enforced by the task engine) |
| DEF-36 | Contract approval-level matrix is advisory; amendments need no approval and no SoD | contract-service | Access-Control | High | all | Any admin can change an active contract's value and expiry at once, approved by themselves, with no cumulative cap. | Enforce the level matrix on approve/activate/amend and require a second approver. | contracts/FRS.md Gaps (Approval-level matrix is advisory; Amendments need no approval) |
| DEF-37 | Gateway: 13 routes are uncatalogued (admin-operators, ai, careers, catalogue, cdp, identity-v1, journeys, loyalty, meetings, metadata, recommendations, revenue, works) | gateway-service, catalogue, cdp, loyalty, recommendation, ai-services | Security | Medium | all | Ungated in off/shadow modes and 403 for every enforce tenant, so entitlement is inconsistent and unlicensable. | Add module keys or platform-route entries for all 13 and a registry-vs-map test. | gateway/FRS.md Gaps (Uncatalogued routes); crm, engagement-platform, ai-services, catalogue FRS Gaps |
| DEF-38 | Dev-login route mints HS256 demo tokens when enabled [unconfirmed in production] | web (apps/web auth), identity-service | Security | Medium | any environment with the flag on | If isDevLoginEnabled is on in production, anyone obtains a demo token. | Compile out of production builds; add a startup assertion. | identity/FRS.md Gaps (Dev-login route) |
| DEF-39 | Billing and finance statutory master data are placeholders: GST rates/HSN/SAC flagged verify_by_ca, TDS table unverified | finance-service | Financial-Integrity | Medium | all | Tax computed from unverified placeholders risks wrong deductions and returns. | CA review and sign-off of masters before go-live. | finance/FRS.md Gaps (TDS section and rate table; GST rate master) |
| DEF-40 | Works contractor phone and email returned unmasked to every read role | works-service | Privacy/DPDP | Medium | govt_dept | Contractor contact data is over-exposed; open in the ledger. | Mask for non-authorised read roles. | works/FRS.md Gaps (Contractor phone and email are returned unmasked) |
| DEF-41 | Notification message bodies and delivery recipients are stored in plain text with no retention policy | notification-service | Privacy/DPDP | Medium | all | Email addresses, phone numbers and message content persist unencrypted. | Encrypt recipient/body; add retention purge. | notification/FRS.md Gaps G-07 |
| DEF-42 | Visitor badge rendered_payload and photo_ref are plaintext columns; evacuation roster in Redis has no verified TTL or erasure [Redis part unconfirmed] | visitor-service | Privacy/DPDP | Medium | all tenants using visitor | Confirmed: badge payload and photo_ref are plaintext and cleared only by the purge cascade. Unconfirmed (FRS assumption): decrypted roster in Redis may lack TTL and erasure. consent_log phone is a separate row. | Encrypt fields; set Redis TTL; include in erasure cascade. | visitor/FRS.md Gaps (Evacuation roster; Badge `rendered_payload`) |
| DEF-43 | Audit retention is not enforced and chain heads are not anchored externally | audit-service | Security | Medium | all | Events are kept past policy by omission; a privileged actor who rewrites a tail and recomputes hashes is undetectable. | Add retention job/WORM archive and periodic external anchoring of chain heads. | audit/FRS.md Gaps (No retention enforcement; Immutability depends on the trigger) |
| DEF-44 | Audit exports are signed with a shared HMAC that falls back to JWT_SECRET and default to local /tmp | audit-service | Security | Medium | all | Export integrity relies on a shared symmetric secret; exports are short-lived local files. | Sign with KMS/asymmetric key; store exports in object storage. | audit/FRS.md Gaps (Export artifacts default to local /tmp) |
| DEF-45 | Journey api_call: residual SSRF risk from DNS rebinding and followed redirects [unconfirmed: egress controls may mitigate] | journeys (engagement-platform) | Security | Medium | all | Controls already exist (allowlist fail-closed, https-only, literal private and metadata-IP blocks, idempotency key); only the residual gap remains: the check is on the literal host, so a name resolving to a private IP or a redirect could reach internal addresses. | Add resolved-IP checks and disable redirects or re-validate each hop; keep existing controls. | engagement-platform/FRS.md Gaps (Journey `api_call` SSRF check) |
| DEF-46 | Knowledge version/share routes lack ownership checks and a version's s3Key is client-supplied | knowledge-service | Security | Medium | all | Any knowledge role can alter or point at arbitrary storage keys. | Add per-document ownership checks; generate keys server-side. | knowledge/FRS.md Gaps (Version and share routes need only a knowledge role; s3Key client-supplied) |
| DEF-47 | Document files registered by POST /files are not malware-scanned or sniffed (extension deny-list only) | document-service | Security | Medium | all | Unscanned content is accepted and served. | Apply the bulk-scan scanner to every ingress path. | document/FRS.md Gaps G-DOC-03 |
| DEF-48 | Duplicate vendor-bill-number refusal is off unless FINANCE_VENDOR_BILL_NO_UNIQUE is set | finance-service | Financial-Integrity | Medium | tenants without the flag | The same vendor bill can be entered and paid twice. | Default the guard on. | finance/FRS.md Gaps (duplicate vendor-bill-number refusal) |
| DEF-49 | Inventory: legacy physical-verification adjusts stock without approval; transfers emit no GL post | stock-service, inventory-service | Financial-Integrity | Medium | default tenants | Unapproved stock adjustments and unposted transfers distort valuation. | Route legacy path through maker-checker; emit finance.gl.post for transfers. | inventory/FRS.md Gaps GAP-INV-002, GAP-INV-005 |
| DEF-50 | Asset capitalization from GRN uses hard-coded category, life, rate and today's date; one asset per line | assets-service | Financial-Integrity | Medium | all | Depreciation and book values are wrong for non-default items. | Derive category, life and date from the PO/GRN; split by unit. | assets/FRS.md Gaps (GRN capitalization hard-coded; acquisition dated today) |
| DEF-51 | HRMS payroll run status: code FSM has 6 states, DB CHECK allows 8; paid and cancelled unreachable | hrms-service, payroll-service | Data-Integrity | Medium | all | States in the schema cannot be reached; reporting on paid/cancelled is unreliable. | Align FSM and CHECK. | hrms/FRS.md Gaps (Payroll run status set) |
| DEF-52 | Grant and scheme state machines: suspended has no setter, completed only referenced, no closure; milestone linkage not creatable | grant-service, project-service | Data-Integrity | Medium | govt_dept | CHECK-allowed states are unreachable; schemes and grants cannot close or suspend. | Add setters/routes or trim the CHECK; build closure. | grant/FRS.md Gaps (Scheme `suspended`; Closure of a grant); project/FRS.md Gaps (Scheme status; No project closure) |
| DEF-53 | Contract lifecycle states never advance: no expired state, obligations unsent, milestones never overdue, renewal does not extend | contract-service | Data-Integrity | Medium | all | Active contracts stay active past expiry; obligation reminders are written but never sent. | Add a lifecycle sweep for expiry, overdue and reminder dispatch. | contracts/FRS.md Gaps (Contracts never reach expired; Obligation reminders; Renewal workflow) |
| DEF-54 | Inspection: checklist completeness never validated, risk score constant 50, licences never expire, penalties unlinked to finance | inspection-service | Data-Integrity | Medium | all | Inspections can complete incomplete; risk ranking is meaningless; penalties are untracked financially. | Call validateCompletion, compute real risk, add expiry sweep and payment link. | inspection/FRS.md Gaps (Risk scoring; Checklist completeness; Licences; Penalty order) |
| DEF-55 | Tenant config writes return 202 yet write synchronously with no outbox event or audit record | tenant-service | Data-Integrity | Medium | all | Module, flag and billing config changes leave no audit trail. | Use the command pattern and emit audit events. | tenant/FRS.md Gaps (Config writes) |
| DEF-56 | Project: fund-release and UC rejections return 202 and surface only as events; illegal DPR transitions dropped silently | project-service | Data-Integrity | Medium | govt_dept | Users never learn their release or UC failed. | Return synchronous errors or a status resource. | project/FRS.md Gaps (Fund release and UC rejections; Illegal DPR transitions) |
| DEF-57 | Vendor renewal never extends the licence; licence expiry is never set; committee review is not binding | vendor-service | Data-Integrity | Medium | govt_dept / municipal | Renewed licences still show old validity; decisions skip reviews. | Apply renewal to vendor_licences; add expiry sweep; require review before decide. | vendor/FRS.md Gaps (Renewal does not extend; Licence expiry; Committee recommendation) |
| DEF-58 | Legal limitation alerts are all enqueued at creation; no sweep or ops endpoint exists | legal-service | Dead-Wiring | Medium | all | Limitation reminders may fire at creation instead of near the deadline, risking missed filing dates. | Add scheduled send time or a periodic sweep. | legal/FRS.md Gaps G-LEG-03 |
| DEF-59 | estab.rti.overdue is declared but never emitted; no RTI overdue sweep exists | estab-service | Dead-Wiring | Medium | govt_dept | Overdue RTI applications raise no alert, a statutory timeline. | Build the sweep and emit the event. | estab/FRS.md Gaps (`estab.rti.overdue` event) |
| DEF-60 | Gateway runtime config for rate limits and body limit is accepted by PATCH /internal/config but never applied | gateway-service | False-Success | Medium | all | Operators believe limits were tightened when only env values at startup apply. | Read live config or reject unsupported fields. | gateway/FRS.md Gaps (Runtime config fields `rateLimitMax`) |
| DEF-61 | MFA accepts sms and email methods with no sender path; TOTP only is real | identity-service | False-Success | Medium | all | Users can enable MFA methods that never deliver codes. | Reject unsupported methods until built. | identity/FRS.md Gaps (MFA methods) |
| DEF-62 | Report generation carries no real data: PDF is a title page, CSV/XLSX are empty | report-service | False-Success | Medium | all | Reports are produced without rows; formula engine, filters and aggregations are unwired. | Fetch data from the data-source catalogue and wire the engine. | report/FRS.md Gaps G-REPORT-01, G-REPORT-02 |
| DEF-63 | Report scheduled path and share are broken: no job row, cron emails without a link, share has no consumer | report-service | False-Success | Medium | all | Scheduled and shared reports silently produce nothing useful. | Insert the job row, include the link, add a share consumer. | report/FRS.md Gaps G-REPORT-03, G-REPORT-04, G-REPORT-06 |
| DEF-64 | Document POST /files stores metadata only; content bytes are never persisted and there is no download | document-service | False-Success | Medium | all | Uploads appear successful but the file is lost. | Persist bytes or return presigned upload; add download. | document/FRS.md Gaps G-DOC-01, G-DOC-02 |
| DEF-65 | Field offline sync is dead: pushed operations stay pending and are never applied; geo-fence, SLA and route transitions are unwired | field-service | False-Success | Medium | all | Mobile edits appear synced but never reach tasks or visits; geo-fence is not enforced. | Implement replay and call the validators. | field/FRS.md Gaps (Offline sync replay; Geo-fence; Route status transitions) |
| DEF-66 | ml-service model loader returns null; a zero-weight model yields constant 0.5 with fallback:false; billing forecasts use canned data | ml-service, billing-service | False-Success | Medium | all | Predictions look genuine but are constant, and events are emitted for each. | Set fallback true and block scoring until a model is registered. | ai-services/FRS.md Gaps (Model artifact loader; billing churn forecast) |
| DEF-67 | Module-entitlement enforcement defaults to off and fails open on admin outage; mode change not pushed to gateway | admin-service, gateway-service | Access-Control | Medium | tenants in mode off | Most tenants are not module-gated; a mode change can take up to 60 s and multi-replica gateways rely on TTL. | Default to enforce with a rollout plan; call notifyGatewayModuleCache on mode PUT. | admin/FRS.md Gaps (COMPOSITION_ENFORCEMENT; Enforcement-mode change); gateway/FRS.md Gaps |
| DEF-68 | Audit cross-tenant read has no break-glass gate; producers can lose committed events | audit-service | Access-Control | Medium | all | Cross-tenant reads are only audited after the fact; committed events have been found missing from the store. | Add a break-glass approval and real-time alert; make producer delivery reliable. | audit/FRS.md Gaps (Cross-tenant read; Producers can fail to deliver) |
| DEF-69 | Field service: route reorder, check-out and waypoint tasks lack assignee/ownership checks | field-service | Access-Control | Medium | all | Any field role can reorder any route or close another agent's visit. | Check assignee on route and visit mutations. | field/FRS.md Gaps (Route reorder; Check-out does not restrict) |
| DEF-70 | Knowledge and document retention apply is a no-op; no legal-hold check exists | knowledge-service, document-service | Privacy/DPDP | Medium | all | Retention policies emit an event but archive and destroy nothing; legal-held documents are unprotected. | Implement archive/destroy sweep and a legal-hold gate. | knowledge/FRS.md Gaps (Retention apply); document/FRS.md Gaps G-DOC-07 |
| DEF-71 | Billing revenue accrual is never triggered and deferred revenue has no GL link | billing-service, finance-service | Financial-Integrity | Medium | all | Daily revenue recognition never runs; finance books revenue at invoice issue only. | Schedule processAccrual and consume it in finance. | billing/FRS.md Gaps (Revenue accrual trigger; Recognition hand-off) |
| DEF-72 | Three unreconciled gratuity paths (payroll engine, HRMS F&F, estab) | hrms-service, payroll-service, estab-service | Financial-Integrity | Medium | all | The same employee can get different gratuity amounts by path. | Consolidate to one engine as designed. | hrms/FRS.md Gaps (Three unreconciled gratuity paths) |
| DEF-73 | CRM: three parallel grievance and two RTI implementations with no system of record | crm-service, citizen-service, helpdesk | Data-Integrity | Medium | govt_dept | Statuses diverge across stores; statutory reporting cannot be consistent. | Choose a system of record and map statuses. | crm/FRS.md Gaps (Three parallel grievance; Two RTI implementations) |
| DEF-74 | HRMS posting events to payroll and smarttransfer are not wired (consumers absent on main) | hrms-service, payroll-service, smarttransfer-service | Dead-Wiring | Medium | all | Postings and transfers do not change pay or DDO. | Build consumers or remove the flag-gated emission. | hrms/FRS.md Gaps (Posting events); smarttransfer/FRS.md Gaps |
| DEF-75 | contract.milestone.completed and project.fund_release events have no finance consumer | contract-service, project-service, finance-service | Dead-Wiring | Medium | all | Milestone and fund-release events do not move payment, retention or GL. | Add finance consumers or document as manual. | contracts/FRS.md Gaps (Finance link); project/FRS.md Gaps (Runbook says `project.fund_release`) |
| DEF-76 | Catalogue governed lifecycle is dead code; three competing lifecycle vocabularies | catalogue-service | Dead-Wiring | Medium | all | Product state cannot be governed consistently. | Adopt one machine and call it from routes. | catalogue/FRS.md Gaps (governed state machine) |
| DEF-77 | Notification per-contact frequency cap and delivery receipts are not wired | notification-service | Dead-Wiring | Medium | all | Contacts can be over-messaged; delivered status means only accepted by provider. | Call checkAndIncrementFrequency; ingest provider callbacks. | notification/FRS.md Gaps G-06, G-08 |
| DEF-78 | Contract e-sign records who signed but produces no DSC/Aadhaar artefact; estab e-sign providers return a fake CMS | contract-service, estab-service, document-service | False-Success | Medium | all | Documents appear signed without any legally valid signature. | Integrate a CCA-licensed provider or label as non-binding. | contracts/FRS.md Gaps (E-sign completion); estab/FRS.md Gaps (E-sign providers); document/FRS.md Gaps G-DOC-08 |
| DEF-79 | Engagement chain unwired: cdp activation sends nothing, journey triggers cannot fire, loyalty has no accrual source, recommendation consumes no events | cdp, journeys, loyalty, recommendation | False-Success | Medium | all | Activations are marked completed with no message sent; journeys and loyalty rely on manual API calls. | Wire activation to notification and the event consumers. | engagement-platform/FRS.md Gaps (cdp activation records `completed`; Journey triggers cannot fire) |
| DEF-80 | ai-agent has no LLM integration; endpoints accept and record only; copilot UI promises an answer | ai-agent (ai-services) | False-Success | Medium | all | Users see AI features that produce nothing; the ai route is unlicensable. | Integrate a provider or remove the UI copy. | ai-services/FRS.md Gaps (No LLM or provider integration) |
| DEF-81 | Analytics: pdf/xlsx exports return CSV/JSON; scheduled exports have no creator or delivery; AI insights always empty; only 11 inbound events | analytics-service | False-Success | Medium | all | Dashboards and exports claim capability that is not delivered. | Generate real formats or reject; add schedule route. | analytics/FRS.md Gaps (`pdf` and `xlsx`; scheduled_exports; AI insights; Only 11 inbound events) |
| DEF-82 | Meetings video-conference providers return stub join URLs, PINs and dial-in numbers | meeting-service | False-Success | Medium | all | Invites carry fake links. | Wire a provider or hide the feature. | meetings/FRS.md Gaps (Video-conference providers) |
| DEF-83 | Refund disbursement is bookkeeping only with manual reconciliation stamp | refund-service | False-Success | Medium | all | A refund shows disbursed with no rail call or bank match. | Integrate payment rail and statement matching. | refund/FRS.md Gaps (Disbursement is bookkeeping only; Reconciliation is a manual stamp) |
| DEF-84 | Municipal single-role services (drainage, parks, sewerage, swm) have no separation of duties; public verify endpoints rely on global rate limit only | municipal-services | Access-Control | Medium | govt_dept / municipal | One role can create and decide; public endpoints can be enumerated. | Introduce officer/citizen roles; add OTP or captcha to public verification. | municipal-services/FRS.md Gaps (Single-role services; Public verification endpoints) |
| DEF-85 | Division admin can move any officer's e-office files tenant-wide | estab-service | Access-Control | Medium | govt_dept | No scoping of handover to the admin's own division. | Scope handover by division. | estab/FRS.md Gaps (Division admin handover scope) |
| DEF-86 | SAML ACS returns 501; ePramaan, NIC SSO and DigiLocker federation are not built | identity-service | Not-Built | Medium | govt_dept | Government single sign-on promised for the segment does not exist. | Scope and build federation or remove from the sales surface. | identity/FRS.md Gaps (SAML; NIC SSO and ePramaan; DigiLocker) |
| DEF-87 | Finance posting heads are global env-var codes, not a per-tenant account-determination map | finance-service | Not-Built | Medium | all | Tenants cannot have their own GL heads for bill, payment, payroll, depreciation, stores, GRNI or TDS. | Introduce per-tenant mapping table. | finance/FRS.md Gaps (Per-tenant account determination) |
| DEF-88 | PFMS treasury advice, salary bill and status run in sandbox, returning synthetic SANDBOX- references | finance-service | Not-Built | Medium | govt_dept | No live treasury integration; references look like real ones. | Obtain NIC credentials/DSC; label sandbox output prominently. | finance/FRS.md Gaps (PFMS treasury advice) |
| DEF-89 | No credit notes or debit notes; waived status has no setter; no invoice due date; proration unwired | billing-service | Not-Built | Medium | all | Corrections cannot be issued; overdue computed from issue date. | Add credit-note entity and due-date column; wire proration. | billing/FRS.md Gaps (Credit notes; Invoice due date; Proration) |
| DEF-90 | Pay computations rely on a stub 7th CPC matrix (3 percent compounding, NOT OFFICIAL); IDA and UGC scales missing; rule packs are display labels | hrms-service, payroll-service, admin-service | Not-Built | Medium | govt_dept, PSU, education | Pay from an unofficial matrix would be wrong; segment packs change labels only. | Load the official matrix and scales; make packs evaluable. | hrms/FRS.md Gaps (Official 7th CPC pay matrix; IDA; UGC; Pay rule packs); admin/FRS.md Gaps (rule_packs) |
| DEF-91 | Tender award does not create or link a contract; works tender create and approving-authority tiers have no route or caller | procurement-service, contract-service, works-service | Not-Built | Medium | govt_dept | Award goes straight to a PO; value-based approval on tenders is not enforced. | Add award-to-contract link and call resolveApprovingAuthority. | procurement/FRS.md Gaps; contracts/FRS.md Gaps; works/FRS.md Gaps |
| DEF-92 | SmartTransfer: only cycle create is built; no transfer lifecycle, orders, events or consumers | smarttransfer-service | Not-Built | Medium | govt_dept | Presented module is a skeleton; HRMS posting is never driven. | Scope decisions D-ST-05 to D-ST-18, then build. | smarttransfer/FRS.md Gaps (Cycle lifecycle; Transfer requests; Domain events) |
| DEF-93 | Tenant lifecycle and billing state are manual: restricted/offboarding/archived unreachable, no trial expiry or past_due, plans endpoint is a hard-coded stub | tenant-service | Not-Built | Medium | all | Suspension, trials and renewals are not linked; plan listing disagrees with the real catalogue. | Build lifecycle routes and sweeps; serve plans from the table. | tenant/FRS.md Gaps (Tenant lifecycle; Trial expiry; GET /plans hard-coded) |

## 3. Theme clusters

### Privacy/DPDP (11)

Personal data is stored in clear (Aadhaar, phone, applicant names) in at least visitor, vendor, refund, notification and seven municipal services, and the two erasure paths that exist (visitor, cdp) report success without removing everything. Only visitor-service has a field-encryption helper; it is not shared.

Defects: DEF-01, DEF-04, DEF-10, DEF-11, DEF-12, DEF-13, DEF-22, DEF-40, DEF-41, DEF-42, DEF-70.

### Security (11)

Trust boundaries rely on headers and shared secrets: the gateway module guard reads a client-controlled tenant header in non-enforcing modes, one fleet-wide secret elevates to super_admin, step-up tokens are never validated, and the audit chain that would reveal tampering is never verified.

Defects: DEF-05, DEF-06, DEF-14, DEF-23, DEF-37, DEF-38, DEF-43, DEF-44, DEF-45, DEF-46, DEF-47.

### Financial-Integrity (17)

Payments are accepted on a client-supplied reference across about 20 services (16 municipal, vendor, BBPS, tenant upgrade, refund and grant). Money-moving flows also lack separation of duties (refund, project fund release, contract amendment) and several do not reach the finance ledger (refund payouts, municipal demands, billing accruals).

Defects: DEF-02, DEF-03, DEF-07, DEF-08, DEF-15, DEF-24, DEF-25, DEF-26, DEF-27, DEF-28, DEF-29, DEF-39, DEF-48, DEF-49, DEF-50, DEF-71, DEF-72.

### Data-Integrity (11)

State machines, CHECK constraints and consumers disagree (hrms payroll run, grant and scheme states, contract lifecycle) and several consumers swallow errors after returning 202 (assets, project, tenant config), so records silently drift from reality. The default-tenant GRN double-post is the sharpest example.

Defects: DEF-09, DEF-30, DEF-31, DEF-51, DEF-52, DEF-53, DEF-54, DEF-55, DEF-56, DEF-57, DEF-73.

### Dead-Wiring (9)

Events and gates exist on one side only: court.case.created vs registered, the legal clearance gate, workflow registry feeders, estab.rti.overdue, and finance consumers for contract and project events. A topic-contract test (emitter and consumer must both exist and match names) would catch the whole class.

Defects: DEF-16, DEF-32, DEF-33, DEF-58, DEF-59, DEF-74, DEF-75, DEF-76, DEF-77.

### False-Success (16)

The system reports success without doing the work: email stub marked delivered and billed, e-invoice mock IRNs, reports with no rows, document uploads with no bytes, offline sync that never applies, an AI agent with no model, a constant-0.5 ML score, and cdp activations that send nothing. The common fix is to fail closed or label the output as simulated.

Defects: DEF-17, DEF-18, DEF-19, DEF-60, DEF-61, DEF-62, DEF-63, DEF-64, DEF-65, DEF-66, DEF-78, DEF-79, DEF-80, DEF-81, DEF-82, DEF-83.

### Access-Control (10)

Authorisation is weaker than the surface suggests: share records and ACLs unevaluated in document and knowledge, vendor roles reading all vendors, tenant admins editing their own entitlements, workflow authority limits unenforced, and module gating defaulting to off.

Defects: DEF-20, DEF-21, DEF-34, DEF-35, DEF-36, DEF-67, DEF-68, DEF-69, DEF-84, DEF-85.

### Not-Built (8)

Skeletons that could be mistaken for shipped capability: SmartTransfer (cycle create only), tenant lifecycle and plans, government SSO federation, per-tenant account determination, official pay scales and live PFMS. These need scope decisions rather than patches.

Defects: DEF-86, DEF-87, DEF-88, DEF-89, DEF-90, DEF-91, DEF-92, DEF-93.

## 4. Recommended remediation sequence

Tags: **quick win** = days, local change; **big build** = multi-sprint or cross-service work.

### Wave A: critical security, privacy and financial (do first)

- DEF-01 (Critical): Visitor erasure-by-phone is a no-op, yet an 'erasure accepted' SMS is sent [quick win]
- DEF-02 (Critical): Payments accepted on a client-supplied reference with no confirmation across municipal-services (16 services) [big build]
- DEF-03 (Critical): Vendor licence fee-payment accepts any caller-typed transaction id; registration fee_paid never set; licence f [quick win]
- DEF-04 (High): DSAR erasure in cdp leaves the profile row and event-store rows; downstream services not told [big build]
- DEF-05 (High): Gateway trusts a client-controlled x-tenant-id for module gating when edge-verify is off or in audit mode [quick win]
- DEF-06 (High): Audit hash-chain is never verified: verifyTenantChain has no caller, no scheduled check or ops endpoint [quick win]
- DEF-07 (High): Tenant plan upgrade fabricates a razorpayOrderId locally; no payment confirmation or activation exists [big build]
- DEF-08 (High): Refund: no separation of duties between approve, disburse and reconcile; no reversal [quick win]
- DEF-09 (High): Inventory GRN possible double-post: inventory-service and stock-service both subscribe to procurement.grn.acce [quick win]
- DEF-10 (High): Street-vendor Aadhaar stored in plain text and returned in list/read responses [quick win]
- DEF-11 (High): Municipal services store Aadhaar as plain varchar(12) and applicant name/phone in plain text across market, an [big build]
- DEF-12 (High): Refund applicant name and phone stored in cleartext [quick win]
- DEF-13 (High): Visitor consent_log stores the raw visitor phone as visitor_ref in an append-only table the purge worker does  [quick win]
- DEF-14 (High): x-internal elevation: one fleet-wide shared secret grants seven roles including super_admin [big build]
- DEF-15 (High): Refund not validated against the original payment; no duplicate-refund guard [quick win]
- DEF-16 (High): court.case.created is dead wiring: workflow listens to it while court-service emits court.case.registered [quick win]
- DEF-17 (High): Government adapters return fixed 'verified' data whenever a key env var is set, without calling the provider [quick win]
- DEF-18 (High): Notification email stub marks the delivery delivered and counts quota and billing for a message never sent [quick win]
- DEF-19 (High): e-Invoice defaults to mock mode returning a fake IRN and QR [quick win]
- DEF-20 (High): Tenant admin can change own modules and featureFlags through PATCH /config [quick win]
- DEF-21 (High): Vendor roles can list and read every registration and licence in the tenant; no owner link to the token user [quick win]
- DEF-37 (Medium): Gateway: 13 routes are uncatalogued (admin-operators, ai, careers, catalogue, cdp, identity-v1, journeys, loya [quick win]
- DEF-38 (Medium): Dev-login route mints HS256 demo tokens when enabled [quick win]
- DEF-39 (Medium): Billing and finance statutory master data are placeholders: GST rates/HSN/SAC flagged verify_by_ca, TDS table  [quick win]

### Wave B: integrity and wiring

- DEF-22 (High): Biometric photo deletion 24 h after check-out is not implemented [quick win]
- DEF-23 (High): Step-up token is a random UUID that is never stored or validated by any service [big build]
- DEF-24 (High): Refund payouts never reach the finance ledger [quick win]
- DEF-25 (High): Municipal demand, adjustment, write-off and waiver have no finance posting [big build]
- DEF-26 (High): Grant release records a synthetic transaction id for DBT/cheque/RTGS and carries no fund id to the finance GL [big build]
- DEF-27 (High): Grant approval controls absent: approved amount not checked against requested or scheme limits; scheme window  [quick win]
- DEF-28 (High): Project fund release is created already approved; no separate approval step [quick win]
- DEF-29 (High): Billing dunning never runs: no scheduler, retry handler makes no charge, and suspension is a no-op [big build]
- DEF-30 (High): Asset transfer, disposal and depreciation consumers swallow errors without rethrow or DLQ [quick win]
- DEF-31 (High): Workflow rejection of payroll_run and asset_disposal tasks dispatches no reject command [quick win]
- DEF-32 (High): Legal clearance gate is dead: no PO gate reads it and contract-service never consumes legal.contract_review.cl [quick win]
- DEF-33 (High): Workflow case registry: legal.matter.created, workflow.case.create and citizen.request.created have no emitter [quick win]
- DEF-34 (High): Document and knowledge share records are never consulted; any tenant document_user can read any file's metadat [big build]
- DEF-35 (High): Workflow task engine never enforces authority limits [big build]
- DEF-36 (High): Contract approval-level matrix is advisory; amendments need no approval and no SoD [big build]
- DEF-40 (Medium): Works contractor phone and email returned unmasked to every read role [quick win]
- DEF-41 (Medium): Notification message bodies and delivery recipients are stored in plain text with no retention policy [quick win]
- DEF-42 (Medium): Visitor badge rendered_payload and photo_ref are plaintext columns; evacuation roster in Redis has no verified [quick win]
- DEF-43 (Medium): Audit retention is not enforced and chain heads are not anchored externally [big build]
- DEF-44 (Medium): Audit exports are signed with a shared HMAC that falls back to JWT_SECRET and default to local /tmp [quick win]
- DEF-45 (Medium): Journey api_call: residual SSRF risk from DNS rebinding and followed redirects [quick win]
- DEF-46 (Medium): Knowledge version/share routes lack ownership checks and a version's s3Key is client-supplied [quick win]
- DEF-47 (Medium): Document files registered by POST /files are not malware-scanned or sniffed (extension deny-list only) [quick win]
- DEF-48 (Medium): Duplicate vendor-bill-number refusal is off unless FINANCE_VENDOR_BILL_NO_UNIQUE is set [quick win]
- DEF-49 (Medium): Inventory: legacy physical-verification adjusts stock without approval; transfers emit no GL post [quick win]
- DEF-50 (Medium): Asset capitalization from GRN uses hard-coded category, life, rate and today's date; one asset per line [big build]
- DEF-51 (Medium): HRMS payroll run status: code FSM has 6 states, DB CHECK allows 8; paid and cancelled unreachable [quick win]
- DEF-52 (Medium): Grant and scheme state machines: suspended has no setter, completed only referenced, no closure; milestone lin [big build]
- DEF-53 (Medium): Contract lifecycle states never advance: no expired state, obligations unsent, milestones never overdue, renew [big build]
- DEF-54 (Medium): Inspection: checklist completeness never validated, risk score constant 50, licences never expire, penalties u [big build]
- DEF-55 (Medium): Tenant config writes return 202 yet write synchronously with no outbox event or audit record [quick win]
- DEF-56 (Medium): Project: fund-release and UC rejections return 202 and surface only as events; illegal DPR transitions dropped [quick win]
- DEF-57 (Medium): Vendor renewal never extends the licence; licence expiry is never set; committee review is not binding [quick win]
- DEF-58 (Medium): Legal limitation alerts are all enqueued at creation; no sweep or ops endpoint exists [quick win]
- DEF-59 (Medium): estab.rti.overdue is declared but never emitted; no RTI overdue sweep exists [quick win]
- DEF-60 (Medium): Gateway runtime config for rate limits and body limit is accepted by PATCH /internal/config but never applied [quick win]
- DEF-61 (Medium): MFA accepts sms and email methods with no sender path; TOTP only is real [quick win]
- DEF-62 (Medium): Report generation carries no real data: PDF is a title page, CSV/XLSX are empty [big build]
- DEF-63 (Medium): Report scheduled path and share are broken: no job row, cron emails without a link, share has no consumer [quick win]
- DEF-64 (Medium): Document POST /files stores metadata only; content bytes are never persisted and there is no download [quick win]
- DEF-65 (Medium): Field offline sync is dead: pushed operations stay pending and are never applied; geo-fence, SLA and route tra [big build]
- DEF-66 (Medium): ml-service model loader returns null; a zero-weight model yields constant 0.5 with fallback:false; billing for [quick win]
- DEF-67 (Medium): Module-entitlement enforcement defaults to off and fails open on admin outage; mode change not pushed to gatew [big build]
- DEF-68 (Medium): Audit cross-tenant read has no break-glass gate; producers can lose committed events [big build]
- DEF-69 (Medium): Field service: route reorder, check-out and waypoint tasks lack assignee/ownership checks [quick win]

### Wave C: skeletons and not-built (scope decisions)

- DEF-70 (Medium): Knowledge and document retention apply is a no-op; no legal-hold check exists [big build]
- DEF-71 (Medium): Billing revenue accrual is never triggered and deferred revenue has no GL link [big build]
- DEF-72 (Medium): Three unreconciled gratuity paths (payroll engine, HRMS F&F, estab) [big build]
- DEF-73 (Medium): CRM: three parallel grievance and two RTI implementations with no system of record [big build]
- DEF-74 (Medium): HRMS posting events to payroll and smarttransfer are not wired (consumers absent on main) [big build]
- DEF-75 (Medium): contract.milestone.completed and project.fund_release events have no finance consumer [big build]
- DEF-76 (Medium): Catalogue governed lifecycle is dead code; three competing lifecycle vocabularies [big build]
- DEF-77 (Medium): Notification per-contact frequency cap and delivery receipts are not wired [quick win]
- DEF-78 (Medium): Contract e-sign records who signed but produces no DSC/Aadhaar artefact; estab e-sign providers return a fake  [big build]
- DEF-79 (Medium): Engagement chain unwired: cdp activation sends nothing, journey triggers cannot fire, loyalty has no accrual s [big build]
- DEF-80 (Medium): ai-agent has no LLM integration; endpoints accept and record only; copilot UI promises an answer [big build]
- DEF-81 (Medium): Analytics: pdf/xlsx exports return CSV/JSON; scheduled exports have no creator or delivery; AI insights always [big build]
- DEF-82 (Medium): Meetings video-conference providers return stub join URLs, PINs and dial-in numbers [big build]
- DEF-83 (Medium): Refund disbursement is bookkeeping only with manual reconciliation stamp [big build]
- DEF-84 (Medium): Municipal single-role services (drainage, parks, sewerage, swm) have no separation of duties; public verify en [big build]
- DEF-85 (Medium): Division admin can move any officer's e-office files tenant-wide [quick win]
- DEF-86 (Medium): SAML ACS returns 501; ePramaan, NIC SSO and DigiLocker federation are not built [big build]
- DEF-87 (Medium): Finance posting heads are global env-var codes, not a per-tenant account-determination map [big build]
- DEF-88 (Medium): PFMS treasury advice, salary bill and status run in sandbox, returning synthetic SANDBOX- references [big build]
- DEF-89 (Medium): No credit notes or debit notes; waived status has no setter; no invoice due date; proration unwired [big build]
- DEF-90 (Medium): Pay computations rely on a stub 7th CPC matrix (3 percent compounding, NOT OFFICIAL); IDA and UGC scales missi [big build]
- DEF-91 (Medium): Tender award does not create or link a contract; works tender create and approving-authority tiers have no rou [big build]
- DEF-92 (Medium): SmartTransfer: only cycle create is built; no transfer lifecycle, orders, events or consumers [big build]
- DEF-93 (Medium): Tenant lifecycle and billing state are manual: restricted/offboarding/archived unreachable, no trial expiry or [big build]

Wave sizes: A 24, B 45, C 24.

## 5. Notes and method

- **Sourcing.** Each defect was extracted from the Gaps section (and Assumptions) of one or more of the 35 FRS files listed in the front-matter, read from `origin/main` at the time of writing. The source column names the FRS and the gap line. Scale context came from `docs/gap-ledger/INDEX.md`; the per-module ledgers track web-screen gaps, so a closed ledger does not mean these backend defects are closed.
- **Selection.** Included: security, privacy, financial integrity, data integrity, dead wiring, false success, access control, and not-built items that misrepresent a shipped capability. Excluded: documentation drift, cosmetic or translation items, and "no BRD found" notes.
- **Confidence.** Gap entries are code-level findings recorded by the FRS authors. Rows tagged `[unconfirmed]` rest on an FRS line that itself says to verify. Items the FRS marked only as an assumption and not otherwise corroborated (for example the EMD check at bid submission in procurement and unverified runbook claims) were left out. Severity was set from the rubric, not from the FRS wording; no severity was raised to attract attention, and three defects reach Critical: the visitor erasure no-op (a silent privacy breach) and the two client-supplied payment references (municipal services with BBPS, and vendor licence fees), which need no precondition and cause direct financial loss. Other loss or exploit paths need a further condition (a flag, a role, or staff action) and stay High.
- **Limits.** This is a documentation-grounded synthesis, not a fresh code audit. Before fixing, each row should be re-verified against current main, since some items may already be addressed after the FRS snapshot. Counts will move as rows are merged, split or closed.
- **Cross-service rows.** Where one root cause spans services (payments, plaintext PII, uncatalogued routes), a row covers the cluster and lists every service; the fix may be split into one ticket per service.

