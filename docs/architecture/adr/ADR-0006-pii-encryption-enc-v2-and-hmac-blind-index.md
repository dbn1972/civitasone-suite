---
title: "ADR-0006: Field-level PII encryption (enc:v2) with an HMAC blind index"
doc_type: explanation
status: "Accepted (partially implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - services/hrms-service/src/shared/pii-crypto.ts
  - services/hrms-service/src/shared/blind-index.ts
  - services/admin-service/src/shared/secret-crypto.ts
  - docs/design/DATA-ARCH.md
  - docs/design/SECURITY-ARCH.md
  - docs/DEFECT-REMEDIATION-REPORT.md
---

# ADR-0006: Field-level PII encryption (enc:v2) with an HMAC blind index

- **Status:** Accepted (partially implemented)
- **Related:** `docs/compliance/DPDP-DATA-PROTECTION.md`; threat T15 in `docs/security/THREAT-MODEL.md`

## Context

Class C3 data (PAN, Aadhaar reference, bank account, mobile, UAN and similar) must be protected at rest under DPDP. Database-level encryption does not protect against a compromised DB reader. Randomised encryption, however, defeats equality search.

## Decision

- **Envelope.** Application-layer AES-256-GCM, stored as one text value: `enc:v2:<keyid>:` + base64(12-byte IV, 16-byte tag, ciphertext). Legacy `enc:v1:` (no key id) still decrypts. In services it is a Drizzle `customType` (for example `encryptedText("pan")`, hrms-service), so call sites see cleartext while the column holds ciphertext.
- **Keys.** Derived with scrypt from `PII_ENC_KEY` plus `PII_ENC_SALT` (a fixed documented salt is the fallback). `PII_KEY_ID` names the active key (default `k1`); retired keys come from `PII_ENC_KEYRING` so old ciphertext survives rotation. Production injects the key from the secret manager.
- **Fail closed.** Sealing with no key throws; tampered or wrong-key data throws. Messages never contain values.
- **Searchable fields use a blind index:** a keyed HMAC-SHA256 of the normalised value, stored as `<keyid>.<hex>` (hrms-service `blind-index.ts`, for the UAN). The MAC key is HKDF-derived from the same keyring key; the tenant id is part of the MAC input so equality is visible only within one tenant. Lookups compute one candidate per keyring key, so rotation needs no re-index. Exact match only.
- Masked by default on read, audited reveal with reason, PII excluded from event payloads.

## Consequences

Known debt:

- **Uneven adoption.** There is no single shared package: roughly 15 services carry their own copy of `pii-crypto.ts`, and `admin-service/src/shared/secret-crypto.ts` reimplements the envelope for integration secrets (without plaintext pass-through, unlike the column type). The HRMS column type passes plaintext through by design to keep backfill safe, so plaintext rows can read as valid.
- **Plaintext at rest remains** in vendor Aadhaar (DEF-10), and refund applicant name and phone (DEF-12). The seven municipal services' Aadhaar, name and phone (DEF-11) are now sealed through the shared `@civitasone/pii-crypto` package (`packages/pii-crypto`, extracted from visitor-service; visitor now consumes it too). Legacy plaintext rows are sealed by `scripts/ops/backfill-municipal-pii.mjs`.
- **DEF-11 scope: what it did NOT cover.** (a) Address columns remain unencrypted: `animal.owner_address` is residential citizen PII; the crematorium, shop, trade and event address columns are premises/venue addresses. (b) Owner name and phone are still written in cleartext to `_outbox.messages.payload` (about 7-day retention) and to Redis queue command messages (for example notification `recipient` and finance `depositor`). Aadhaar is clean in both the DB columns and the outbox. Follow-ups: encrypt `animal.owner_address`; pass `recipientId` instead of name/phone in outbox payloads, or seal the payload.
- **Blind index is applied narrowly.** A keyed blind index exists in hrms-service (UAN; tenant-bound, key-id prefixed) and visitor-service (identity-document hash on blacklist and watchlist, a plain-hex HMAC, `modules/blacklist/blind-index.ts`). It is not applied to visitor phone. Without one, equality lookups on random-IV columns silently match nothing: visitor erasure-by-phone is a no-op yet reports success (DEF-01, Critical).
- **Key management.** The fixed fallback salt is accepted only because the master secret is high-entropy; `PII_ENC_SALT` should always be set. KMS/Vault custody of `PII_ENC_KEY` is a target, not built; the DPDP document flags naming and rotation as an assumption to verify.
