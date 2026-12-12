---
title: "Configuration, Environment, Secrets and Ports Reference"
doc_type: reference
status: draft
owner: Platform Operations Lead
segments: []
version: 0.1.0
last_updated: 2026-12-02
grounded_in:
  - ecosystem.config.js
  - install.sh:199-207
  - install.sh:491-594
  - .env.example
  - apps/web/.env.example
  - infra/.env.example
  - infra/.env.prod.example
  - packages/auth/src/index.ts:120-175
  - packages/auth/src/context.ts:36-84
  - packages/auth/tests/sec-017-env-allowlist.test.ts
  - packages/auth/tests/v4-e-03-env-allowlist-call-sites.test.ts
  - packages/db/src/pool.ts:139-143
  - packages/db/src/tenant-router.ts:64-85
  - packages/tenant-profile/src/index.ts:199-202
  - services/gateway-service/src/runtime-config.ts
  - services/gateway-service/src/module-guard.ts:165-285
  - services/gateway-service/src/policy-check.ts
  - services/queue-service/src/bus.ts:1461-1490
  - services/tenant-service/src/modules/tenant/placement-policy.ts
  - services/admin-service/src/modules/composition/module-source.ts
  - services/finance-service/src/shared/pii-crypto.ts:10-100
  - scripts/ci/no-live-db-default-guard.mjs
  - docs/DEPLOYMENT.md:69-78
  - docs/operations/DR-BCP-PLAN.md:175
  - scripts/docs/generate-config-reference.mjs
---

# Configuration, Environment, Secrets and Ports Reference

## Purpose

This is the single place a new team looks to answer: which port and database does each CivitasOne process use, which secrets must exist and what breaks if one is lost, which runtime switches change behaviour, and which configuration mistakes have already caused incidents. It is for platform operators, deployers and developers bringing up or running the fleet. It indexes the configuration surface; it does not replace the per-service `.env.example` files or the deploy procedure in `docs/DEPLOYMENT.md`.

## Scope

In: the PM2 fleet defined in `ecosystem.config.js` (the authoritative port, database, role and per-process env map), the documented env templates, the installer's secret generation, the identity and service-auth variables in `packages/auth`, and the cross-cutting runtime switches. Out: secret VALUES (this document never contains one), Keycloak realm setup, Docker infra internals (`infra/`), and the long tail of integration variables (GSTN, Razorpay, Exotel and similar) that live in each service's `.env.example`. Applies to all segments; segment-specific behaviour is only mentioned where a switch (`TENANT_PROFILES_ENABLED`, `TENANT_PLACEMENT_POLICY`) is segment-keyed.

How this document was built: the repo has about 649 distinct `process.env.*` names and 68 `.env.example` files, so this reference prioritises. The port map and per-process env names are generated from `ecosystem.config.js` by `scripts/docs/generate-config-reference.mjs`; the rest is hand-written from the cited source. Generated blocks are fenced by `GENERATED` markers and must not be edited by hand (re-run `node scripts/docs/generate-config-reference.mjs --write`).

## 1. Port and database map

All processes bind `127.0.0.1` (`BIND_HOST`), log to `/var/log/civitasone`, and run as PM2 apps (src: `ecosystem.config.js`, `svc()`/`worker()` helpers). Each service is an API process (`dist/index.js`) plus, for database-backed services, a `-worker` process (`dist/worker.js`; court uses `dist/worker-main.js`). Workers have no listening port. `web` is Next.js (`next start`), `queue` runs `dist/server.js`.

Rules that fall out of the helpers:
- Role is `<svc>_svc` and database is `civitas_<svc>` (underscored for `ai-agent`). The gateway owns `civitas_gateway` (role `gateway_svc`), which its worker also uses. `queue` and `web` own no database.
- `DATABASE_URL` is derived by `dbUrl()` (src: `ecosystem.config.js`, `dbUrl`): in production it MUST be injected as `DATABASE_URL_<SVC>` (for example `DATABASE_URL_HRMS`) or a single `DATABASE_URL`; otherwise config evaluation throws and PM2 refuses to start. Outside production it falls back to a derived dev-password DSN. Default host is PgBouncer on `localhost:6432` (`DB_HOST`), not Postgres directly.
- Every DB-backed process also gets `DB_VIA_PGBOUNCER=true` and `DB_POOL_MAX=5` (src: `ecosystem.config.js`, `PGBOUNCER_ENV`), which makes `packages/db/src/pool.ts:139-143` disable prepared statements and cap the pool.
- Redis is `redis://localhost:6381` for every process (src: `ecosystem.config.js:2`).

<!-- GENERATED:PORT_MAP START (scripts/docs/generate-config-reference.mjs) -->
Generated from `ecosystem.config.js`: 134 PM2 processes, 68 distinct service names, 68 listening ports (no duplicate ports), 66 with a `-worker` process, 66 database-backed.

| Port | Service (PM2 name) | Database | DB role | Processes |
|---:|---|---|---|---|
| 3000 | `web` | none | none | api |
| 3001 | `identity` | `civitas_identity` | `identity_svc` | api + worker |
| 3002 | `tenant` | `civitas_tenant` | `tenant_svc` | api + worker |
| 3003 | `policy` | `civitas_policy` | `policy_svc` | api + worker |
| 3004 | `audit` | `civitas_audit` | `audit_svc` | api + worker |
| 3005 | `install` | `civitas_install` | `install_svc` | api + worker |
| 3006 | `notification` | `civitas_notification` | `notification_svc` | api + worker |
| 3007 | `finance` | `civitas_finance` | `finance_svc` | api + worker |
| 3008 | `procurement` | `civitas_procurement` | `procurement_svc` | api + worker |
| 3009 | `contract` | `civitas_contract` | `contract_svc` | api + worker |
| 3010 | `estab` | `civitas_estab` | `estab_svc` | api + worker |
| 3011 | `stock` | `civitas_stock` | `stock_svc` | api + worker |
| 3012 | `hrms` | `civitas_hrms` | `hrms_svc` | api + worker |
| 3013 | `payroll` | `civitas_payroll` | `payroll_svc` | api + worker |
| 3014 | `project` | `civitas_project` | `project_svc` | api + worker |
| 3015 | `asset` | `civitas_asset` | `asset_svc` | api + worker |
| 3016 | `report` | `civitas_report` | `report_svc` | api + worker |
| 3017 | `plugin` | `civitas_plugin` | `plugin_svc` | api + worker |
| 3018 | `theme` | `civitas_theme` | `theme_svc` | api + worker |
| 3019 | `grant` | `civitas_grant` | `grant_svc` | api + worker |
| 3020 | `citizen` | `civitas_citizen` | `citizen_svc` | api + worker |
| 3021 | `legal` | `civitas_legal` | `legal_svc` | api + worker |
| 3022 | `admin` | `civitas_admin` | `admin_svc` | api + worker |
| 3023 | `billing` | `civitas_billing` | `billing_svc` | api + worker |
| 3024 | `crm` | `civitas_crm` | `crm_svc` | api + worker |
| 3025 | `inventory` | `civitas_inventory` | `inventory_svc` | api + worker |
| 3026 | `telephony` | `civitas_telephony` | `telephony_svc` | api + worker |
| 3027 | `helpdesk` | `civitas_helpdesk` | `helpdesk_svc` | api + worker |
| 3028 | `knowledge` | `civitas_knowledge` | `knowledge_svc` | api + worker |
| 3029 | `workflow` | `civitas_workflow` | `workflow_svc` | api + worker |
| 3030 | `queue` | none | none | api |
| 3031 | `analytics` | `civitas_analytics` | `analytics_svc` | api + worker |
| 3032 | `ml` | `civitas_ml` | `ml_svc` | api + worker |
| 3033 | `meeting` | `civitas_meeting` | `meeting_svc` | api + worker |
| 3034 | `court` | `civitas_court` | `court_svc` | api + worker |
| 3035 | `visitor` | `civitas_visitor` | `visitor_svc` | api + worker |
| 3036 | `works` | `civitas_works` | `works_svc` | api + worker |
| 3037 | `inspection` | `civitas_inspection` | `inspection_svc` | api + worker |
| 3038 | `revenue` | `civitas_revenue` | `revenue_svc` | api + worker |
| 3039 | `metadata` | `civitas_metadata` | `metadata_svc` | api + worker |
| 3040 | `recommendation` | `civitas_recommendation` | `recommendation_svc` | api + worker |
| 3041 | `ai-agent` | `civitas_ai_agent` | `ai_agent_svc` | api + worker |
| 3044 | `catalogue` | `civitas_catalogue` | `catalogue_svc` | api + worker |
| 3045 | `journey` | `civitas_journey` | `journey_svc` | api + worker |
| 3046 | `field` | `civitas_field` | `field_svc` | api + worker |
| 3047 | `cdp` | `civitas_cdp` | `cdp_svc` | api + worker |
| 3048 | `loyalty` | `civitas_loyalty` | `loyalty_svc` | api + worker |
| 3049 | `document` | `civitas_document` | `document_svc` | api + worker |
| 3060 | `shop` | `civitas_shop` | `shop_svc` | api + worker |
| 3070 | `trade` | `civitas_trade` | `trade_svc` | api + worker |
| 3071 | `building` | `civitas_building` | `building_svc` | api + worker |
| 3072 | `fire` | `civitas_fire` | `fire_svc` | api + worker |
| 3073 | `advertisement` | `civitas_advertisement` | `advertisement_svc` | api + worker |
| 3074 | `vendor` | `civitas_vendor` | `vendor_svc` | api + worker |
| 3075 | `roadcut` | `civitas_roadcut` | `roadcut_svc` | api + worker |
| 3076 | `event` | `civitas_event` | `event_svc` | api + worker |
| 3077 | `refund` | `civitas_refund` | `refund_svc` | api + worker |
| 3078 | `sewerage` | `civitas_sewerage` | `sewerage_svc` | api + worker |
| 3079 | `swm` | `civitas_swm` | `swm_svc` | api + worker |
| 3080 | `drainage` | `civitas_drainage` | `drainage_svc` | api + worker |
| 3081 | `parks` | `civitas_parks` | `parks_svc` | api + worker |
| 3082 | `animal` | `civitas_animal` | `animal_svc` | api + worker |
| 3083 | `crematorium` | `civitas_crematorium` | `crematorium_svc` | api + worker |
| 3084 | `parking` | `civitas_parking` | `parking_svc` | api + worker |
| 3085 | `market` | `civitas_market` | `market_svc` | api + worker |
| 3086 | `smarttransfer` | `civitas_smarttransfer` | `smarttransfer_svc` | api + worker |
| 4012 | `location` | `civitas_location` | `location_svc` | api + worker |
| 8080 | `gateway` | `civitas_gateway` | `gateway_svc` | api + worker |
<!-- GENERATED:PORT_MAP END -->

Port-number caveat: the root `.env.example` lists a `*_SERVICE_PORT` set that does NOT match `ecosystem.config.js` (for example it gives `INVENTORY_SERVICE_PORT=3009`, `QUEUE_SERVICE_PORT=3000` and `CRM_SERVICE_PORT=3013`, while the ecosystem file runs inventory on 3025, queue on 3030, crm on 3024, contract on 3009 and web on 3000). The ecosystem file is authoritative for the PM2 fleet; treat the `.env.example` port block as stale. `infra/.env.prod.example` and `install.sh` use only `GATEWAY_PORT` (8080) and `WEB_PORT` (3000), which do match.

## 2. Secrets

No secret value appears in this document. "Stored" names the env var and the on-host file. Key files are resolved in this order by `ecosystem.config.js`: env var (at least 16 characters), then `$HOME/.civitasone-<slug>-key`, then, outside production only, a fixed non-secret dev fallback; in production a missing key throws and the process refuses to start (src: `ecosystem.config.js`, `PII_ENC_KEY`, `piiKey()`).

`IS_PROD` is an allow-list, not a deny-list (SEC-017): only `NODE_ENV` equal to `development` or `test` is exempt. Unset, `staging`, `uat`, `qa` and typos all count as production and demand real secrets (src: `ecosystem.config.js`, `IS_PROD_FALLBACK_ALLOWED_ENVS`; `packages/auth/src/index.ts:120-125`).

### 2.1 Platform and auth secrets

| Secret | Purpose | Generation | Stored | Required | Blast radius if lost or wrong |
|---|---|---|---|---|---|
| `INTERNAL_SERVICE_SECRET` | Shared secret for `x-service-secret` service-to-service auth (src: `packages/auth/src/context.ts:36`) | `install.sh` auto-generates (48 chars, `openssl rand`) into `infra/.env`; otherwise manual | env var from the launching shell or secret manager. The ecosystem reads no key file for it (a `~/.civitasone-internal-service-secret` file exists on the pilot host but no source reads it: ⚠ ASSUMPTION, verify) | Required in production (`requireSecret`) | Unset or empty: `resolveServiceContext` rejects an empty configured secret before comparing, so EVERY internal call 401s fleet-wide (documented incident in the `ecosystem.config.js` comments). All processes must share one value. |
| `DEVICE_TRUST_SECRET` | Identity mints and validates device-trust tokens | `install.sh` (48 chars) | env | Required in production | Existing trusted-device tokens stop validating; users must re-trust devices. |
| `JWT_SECRET` | HS256 shared secret for the dev-login path only; HS256 is forbidden in production (`resolveAlgorithm` throws `SEC-1`) | Not generated by the installer | env; deliberately NOT set on production processes | Production: must be unset. Dev/UAT with HS256: set | Setting it alongside RS256 changes verification mode (`context.ts:78-84`). |
| RS256 JWT signing keys | Access tokens are RS256, issued by Keycloak; services verify against Keycloak's JWKS (`KEYCLOAK_URL`, `KEYCLOAK_REALM`, `JWT_AUDIENCE` default `account`, `KEYCLOAK_CLIENT_ID`) | Keycloak realm keys. This repo holds no RS256 private or public key and `install.sh` does not generate any | Keycloak (its database, `KC_DB_PASSWORD`) | Required in production | Loss of realm keys invalidates all tokens; services only fetch the public JWKS. ⚠ ASSUMPTION: a realm-key backup procedure is not evidenced in the repo. |
| `CANDIDATE_JWT_SECRET` | HMAC for public careers-portal `cand_token` (hrms) | `install.sh` (48 chars) | env | Required in production | All candidate sessions invalidate. Rotating the value is the documented way to retire a compromised one (SEC-003). |
| `ID_CARD_QR_SECRET` | HMAC for ID-card QR anti-forgery (hrms) | Manual; NOT auto-generated by `install.sh` | env | Required in production | Issued ID-card QRs fail verification. |
| `VISITOR_TENANT_SIGNING_KEY_PEM` | RSA private key (PEM) the visitor WORKER uses to sign pass QRs | Manual; NOT auto-generated | env (PEM) | Required in production; wired only into `visitor-worker` | Missing: visit-request approval queues (202) but the pass-generate step throws on every attempt. |
| `VISITOR_QR_PRIVATE_KEY`, `PAYROLL_SIGNING_KEY_FILE`, `AADHAAR_HMAC_KEY` / `AADHAAR_HMAC_KEY_FILE` | Visitor QR private key, payroll bank-file signing key, grant Aadhaar HMAC | Payroll signing key is generated on first use (`docs/BANK-FILE-SIGNING.md:51`); others manual | Defaults `~/.civitasone-payroll-signing-key` and `~/.civitasone-grant-aadhaar-hmac-key` (src: `payroll-service/src/modules/bank-file-signing/key-provider.ts:76`, `grant-service/src/modules/beneficiary/domain.ts:27`) | Service-specific; see each `.env.example` | Loss breaks bank-file signing and Aadhaar-HMAC lookups for that service. |
| `CONFIG_ENC_KEY` | AES-256-GCM key sealing integration secrets and the SMTP password in admin central-config (src: `admin-service/src/modules/central-config/domain.ts:66`) | Manual | env | Optional: when unset, secret writes answer 503 `ENCRYPTION_UNAVAILABLE` and nothing is stored | Loss: stored integration secrets cannot be decrypted and must be re-entered. |
| `KMS_MASTER_KEY` | Base64 32-byte key for the local KMS provider (src: `packages/kms/src/local-provider.ts:41`) | Manual | env | Optional (local KMS provider only) | Wrapped data keys become unusable. |
| `METRICS_TOKEN` | Bearer for `/metrics` on every service (src: `packages/observability/src/index.ts:915`) | Manual | env | Optional | If set on services but not given to the scraper, Prometheus scrapes are denied. |
| `EXPORT_SIGNING_PRIVATE_KEY` / `EXPORT_SIGNING_PRIVATE_KEY_PATH` | DEF-44: Ed25519 PEM private key signing audit exports (asymmetric; no JWT_SECRET fallback); `EXPORT_SIGNING_PUBLIC_KEY` for verify-only nodes. Exports are stored in object storage (or a durable non-temp `EXPORT_DIR`) | Manual | env | Required in production | Exports cannot be signed; existing signatures cannot be verified without the matching public key. |

### 2.2 At-rest PII encryption keys (DPDP)

AES-256-GCM at the app layer, key derived with scrypt from the secret. v2 envelopes embed the key id (`enc:v2:<keyid>:...`), so ciphertext stays decryptable after rotation if the old key is kept in `PII_ENC_KEYRING` (JSON map of key id to secret); `PII_KEY_ID` selects the active id; `PII_ENC_SALT` overrides the salt (src: `services/finance-service/src/shared/pii-crypto.ts:10-100`; root `.env.example`). Every key needs at least 16 characters.

| Env var (on-host key file) | Service(s) | Process env it becomes | Generated by `install.sh` |
|---|---|---|---|
| `PII_ENC_KEY` (`~/.civitasone-hrms-pii-key`) | hrms API + worker | `PII_ENC_KEY` | Yes (one 32-char value, written as plain `PII_ENC_KEY`) |
| `MFA_ENC_KEY` (`~/.civitasone-identity-mfa-key`) | identity API + worker (TOTP secrets) | `MFA_ENC_KEY` | Yes |
| `CITIZEN_PII_KEY` (`~/.civitasone-citizen-pii-key`) | citizen API + worker | `CITIZEN_PII_KEY` | Yes |
| `CRM_PII_KEY` (`~/.civitasone-crm-pii-key`) | crm API + worker | `CRM_PII_KEY` | Yes |
| `FINANCE_PII_KEY` (`~/.civitasone-finance-pii-key`) | finance API + worker | `PII_ENC_KEY` | No |
| `PAYROLL_PII_KEY` (`~/.civitasone-payroll-pii-key`) | payroll API + worker | `PII_ENC_KEY` | No |
| `PROCUREMENT_PII_KEY` (`~/.civitasone-procurement-pii-key`) | procurement API + worker | `PII_ENC_KEY` | No |
| `WORKS_PII_KEY` (`~/.civitasone-works-pii-key`) | works API + worker | `PII_ENC_KEY` | No |
| `COURT_PII_KEY`, `MEETING_PII_KEY`, `VISITOR_PII_KEY` (`~/.civitasone-{court,meeting,visitor}-pii-key`) | court, meeting, visitor (each refuses to start without it) | same name | No |
| `ADMIN_PII_KEY` (`~/.civitasone-admin-pii-key`) | admin API + worker | `PII_ENC_KEY` | No. If absent in production, admin keeps running and secret writes fail closed with 503. |
| `REFUND_PII_KEY` (`~/.civitasone-refund-pii-key`) | refund API + worker | `PII_ENC_KEY` | No. An absent key leaves refund without a key rather than failing config evaluation. |
| `MUNICIPAL_PII_KEY` (`~/.civitasone-municipal-pii-key`) | market, animal, crematorium, event, roadcut, shop, trade: API + worker | `PII_ENC_KEY` | No. An absent key does not stop the ecosystem loading, but each municipal service then refuses to start (fail closed, never cleartext). Also exported when running `scripts/ops/backfill-municipal-pii.mjs`. |

Source for the table: `ecosystem.config.js` (`PII_ENC_KEY`, `MFA_ENC_KEY`, `CITIZEN_PII_KEY`, `CRM_PII_KEY`, `piiKey()` call sites, `ADMIN_PII_ENV`, `REFUND_PII_ENV`) and `install.sh:491-569`. Further per-service key variables exist (`NOTIFICATION_PII_KEY`, `TELEPHONY_PII_KEY`, `METADATA_PII_KEY`, each with `*_KEY_ID` and `*_KEYRING`) and are read by those services directly; they are not wired by `ecosystem.config.js`. ⚠ ASSUMPTION: their deployment path was not traced (the pilot host has `~/.civitasone-{notification,telephony,metadata}-pii-key` files); verify how each service loads them.

Blast radius for ALL rows above: loss or overwrite of a PII key makes the affected columns permanently unrecoverable ciphertext, even after a database restore. This is open gap DR-3 "Key files not backed up" (priority Critical) in `docs/operations/DR-BCP-PLAN.md:175`. A wrong-but-valid key surfaces as decryption failures, not a startup error. A key shorter than 16 characters is ignored by the ecosystem and treated as unset.

### 2.3 Database, Keycloak and infrastructure credentials

| Secret | Purpose | Generation | Required | Notes |
|---|---|---|---|---|
| `POSTGRES_PASSWORD` (with `POSTGRES_USER`, `POSTGRES_DB`) | Cluster superuser for `docker-compose.prod.yml` | `install.sh` (32 chars) | Yes | `infra/.env.prod.example` marks it `CHANGE_ME`. |
| `DATABASE_URL_<SVC>` (or one `DATABASE_URL`) | Per-service least-privilege DSN | The installer writes a DSN per service using the bootstrap-defined per-service role password; its own comment says to rotate before real production use | Yes in production | The installer's DSNs go direct to Postgres 5432 because PgBouncer authenticates only the cluster user (`install.sh:524-540`); the PM2 fleet routes via PgBouncer 6432. The two topologies differ; do not mix them by accident. |
| `<SVC>_SCANNER_DATABASE_URL` | BYPASSRLS scanner DSN for outbox relay and maintenance scans | Manual | Yes in production for: identity, finance, procurement, workflow, payroll, asset, legal, crm, contract, journey, court, visitor, works, inspection, smarttransfer (`DOCUMENT_SCANNER_DATABASE_URL` is pass-through only when set) | MUST differ from the service DSN: with FORCE RLS on `_outbox.messages` a non-bypass DSN silently starves the relay (src: `ecosystem.config.js`, `scannerDbUrl`). |
| `KEYCLOAK_ADMIN` / `KEYCLOAK_ADMIN_PASSWORD` | Keycloak bootstrap admin; identity-service also reads `KEYCLOAK_ADMIN_USER` and `KEYCLOAK_ADMIN_CLIENT_ID` (default `admin-cli`) (src: `identity-service/src/shared/keycloak.ts:53-62`) | `install.sh` generates the password (24 chars) | Needed for user provisioning; without credentials the client is disabled | |
| `POSTGRES_ADMIN_PASSWORD`, `KC_DB_PASSWORD`, `KC_ADMIN_PASSWORD`, `KEYCLOAK_SVC_CLIENT_SECRET`, `KEYCLOAK_ADMIN_CLI_SECRET` | Dev infra compose (`infra/.env.example`) | Manual (placeholders) | Yes for that stack | |
| `KEYCLOAK_CLIENT_SECRET`, `MEILISEARCH_API_KEY`, `OPENSEARCH_PASSWORD` | Root `.env.example` placeholders (`CHANGE_ME`) | Manual | Only when that integration is enabled | |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | SQS and S3 | NOT generated: the installer and `ecosystem.config.js` default to the LocalStack test credentials | Must be replaced for real AWS | The installer's own scoring check flags placeholder AWS keys (`install.sh:941-946`). |
| `DEV_LOGIN_PASSWORD`, `ENABLE_DEV_LOGIN` | Web dev-login (src: `apps/web/.env.example`, `apps/web/src/lib/auth/env.ts:6`) | Manual | Dev/test only | `ENABLE_DEV_LOGIN` is on only when exactly `"true"`. |

Third-party integration secrets (GSTN, Razorpay, CCAvenue, Exotel, Twilio, DigiLocker, UIDAI, PFMS, NACH, WhatsApp and others) are per-service and optional; find them in the owning service's `.env.example`.

## 3. Cross-cutting runtime variables

### 3.1 Auth and environment posture

| Var | Allowed values | Default | Effect (src) |
|---|---|---|---|
| `NODE_ENV` (process) | `development` and `test` are the only dev/test values; everything else is production-like | none | Allow-list for HS256, `x-tenant-id` header fallback and skipped boot assertions (`packages/auth/src/index.ts:120-125`). |
| `RUNTIME_NODE_ENV` (launching shell, read by `ecosystem.config.js`) | any | `production` | Becomes each service's `NODE_ENV`; non-production plus `JWT_ALGORITHM=HS256` enables the dev-login path for UAT. |
| `DEPLOY_ENV` | `production` or `prod` marks a production deployment | unset | If set and `NODE_ENV` is development/test, boot throws (`assertDevPostureNotInProduction`, `packages/auth/src/index.ts:135-160`). Recommended on every real production host. |
| `JWT_ALGORITHM` | `RS256`, `HS256` | `RS256` | HS256 throws in production (`resolveAlgorithm`). |
| `HS256_TOKEN_ISSUER`, `HS256_TOKEN_AUDIENCE` | string | issuer default `civitasone-dev` | Dev token minting and verification only (`packages/auth/src/index.ts:214,232`). |
| `KEYCLOAK_URL`, `KEYCLOAK_REALM` | URL, string | ecosystem defaults to the pilot Keycloak host and realm `civitasone` | Used by every service for JWKS. |
| `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED` | path, `0`/`1` | ecosystem sets CA path `/etc/certs/keycloak-ca.pem` and TLS-reject default `"0"` | See footgun 6. |

### 3.2 Database and DSN conventions

- `DATABASE_URL` is the service DSN; `DATABASE_URL_<SVC>` overrides it per service (read by `ecosystem.config.js` only). Test suites also read `DB_URL`.
- `<SVC>_SCANNER_DATABASE_URL` is the BYPASSRLS DSN (section 2.3).
- `DB_VIA_PGBOUNCER` (`true` disables prepared statements) and `DB_POOL_MAX` (default 5 via PgBouncer, 10 direct) (src: `packages/db/src/pool.ts:139-143`).
- `DATABASE_REPLICA_URL`: read-replica DSN, referenced in 14 places in source.
- `TENANT_SILO_IDS` with `TENANT_SILO_DSN_TEMPLATE`, and `TENANT_SHARD_MAP` (JSON, default `{}`): per-tenant silo and shard routing (src: `packages/db/src/tenant-router.ts:64-85`).
- `PROVISIONING_RUNNER_DSN` (install-service silo provisioning): a CREATE DATABASE-capable DSN that must never be derived from a service DSN; the poll loop skips its cycle if unset (src: root `.env.example`).
- Pilot ports: Postgres is exposed on host port 5435 (container `civitasone-postgres`) and PgBouncer on 6432 (src: `ecosystem.config.js` header; `scripts/ci/no-live-db-default-guard.mjs:10,57`).

The :5435 fallback hazard (REL-035, `LIVE_DB_PORTS`): on the shared pilot host, 5435 is the LIVE database. Test suites used to fall back to `localhost:5435`. Service `vitest.config.ts` files now throw outside CI unless `DATABASE_URL` (or `DB_URL`, or the relevant `<SVC>_SCANNER_DATABASE_URL`) is exported explicitly, and `scripts/ci/no-live-db-default-guard.mjs` and `schema-drift-guard.mjs` reject live ports. Residual places that still default to 5435 in source: `services/*/drizzle.config.ts` (for example admin and finance), some one-off `services/*/_*.mjs` scripts (finance `_fy.mjs`, hrms `_mig.mjs`), `scripts/ci/tenant-index-guard.mjs` (`PGPORT` default 5435), and `admin-service` `platform-config/routes.ts:128-130` (display only). Always set every DSN variable yourself (service DSN, `DB_URL`, scanner DSN, `PGHOST`/`PGPORT`) before running tests, drizzle commands or scanners on that host.

### 3.3 Queue and cache

| Var | Values | Default | Notes (src) |
|---|---|---|---|
| `QUEUE_DRIVER` (legacy alias `QUEUE_ADAPTER`) | `memory`, `sqs`, `rabbitmq` | none: FATAL outside tests if unset or unknown | `memory` is forbidden when `NODE_ENV=production` (`services/queue-service/src/bus.ts:1461-1490`). `ecosystem.config.js` forces `sqs`. The admin health route reports `memory` when unset (`health/routes.ts:92`), but the queue service itself has no such default. |
| `AWS_ENDPOINT_URL`, `AWS_DEFAULT_REGION`, `SQS_WAIT_TIME_SECONDS`, `SQS_MAX_SOCKETS` | url, region, int, int | ecosystem: `http://localhost:4566` (LocalStack), `ap-south-1`, `2`, `512` | Shared LocalStack tuning; real AWS may override (the code default wait is 20). |
| `RABBITMQ_URL`, `RABBITMQ_PREFETCH`, `RABBITMQ_MAX_RETRIES` | | commented in root `.env.example` | Only for `rabbitmq`. |
| `CACHE_DRIVER` | `memory` forces the in-memory cache; otherwise Redis when `REDIS_URL` is set | | `packages/cache/src/index.ts:498`. `CACHE_TTL` (seconds) defaults to 60. |
| `REDIS_URL` | URL | ecosystem: `redis://localhost:6381` | `GATEWAY_REDIS_URL` overrides for the gateway. |

### 3.4 Gateway switches

| Var | Allowed values | Default | Effect (src) |
|---|---|---|---|
| `GATEWAY_JWT_EDGE_VERIFY` | `true`, `audit`, `off` | `true` | Edge JWT verification: enforce, log-only, skip. Runtime-changeable through admin-service without a gateway restart (`gateway-service/src/runtime-config.ts:40`). |
| `POLICY_ENFORCE` | `true`, `audit`, `off` | `off` | Gateway ABAC check on POST/PUT/PATCH/DELETE; `audit` logs denials but allows; skips routes identity, policy, policy-v1, audit, audit-events, install, admin (`policy-check.ts:7-30`). Needs `POLICY_SERVICE_URL` (default `http://localhost:3003`). |
| `COMPOSITION_ENFORCEMENT` | `on` (anything else is off) | off | `on` switches the module guard from the legacy coarse module list to the per-module composition projection (`module-guard.ts:172`). |
| `GATEWAY_TENANT_MODULE_MODE` | `on` | off | Chooses legacy versus composition PER TENANT from the tenant's mode; honoured only when `COMPOSITION_ENFORCEMENT` is not `on` (`module-guard.ts:280`). |
| Module-guard tenant mode (per-tenant config, not an env var) | `off`, `shadow`, `enforce` | `off` when the mode is unknown | Fetched from admin-service (`GATEWAY_ADMIN_URL`, default `http://127.0.0.1:3022`, authenticated with `INTERNAL_SERVICE_SECRET`). `off`: a clearly disabled module is denied (403) but ambiguous cases (unmapped route, no allow-list) fail open; `shadow`: the would-deny is logged and counted but allowed; `enforce`: ambiguous cases fail closed, and admin-service unreachable gives 503 (`module-guard.ts:8-41,165,221-245,396-454`). |
| `MODULE_SOURCE` | `catalogue` | off | Makes the module catalogue the single source for module composition in admin-service (M4) (`composition/module-source.ts`). |
| `QUOTA_SHADOW_MODE` | `true` | off | Quota check runs in shadow mode (`gateway-service/src/app.ts:727`). |
| `GATEWAY_RATE_LIMIT_MAX`, `GATEWAY_RATE_LIMIT_TENANT_MAX`, `AUTH_RATE_LIMIT_MAX`, `GATEWAY_BODY_LIMIT_BYTES`, `GATEWAY_UPSTREAM_TIMEOUT_MS`, `GATEWAY_CB_FAILURE_THRESHOLD`, `GATEWAY_CB_RECOVERY_MS` | numeric | 1000, 1000, 10, 1048576, 15000, 5, 15000 | Runtime-tunable; validated ranges in `runtime-config.ts`. |
| `CORS_ORIGIN` | comma-separated origins | ecosystem: `http://localhost:3000` | Production should list real origins (root `.env.example`). |
| `TRUSTED_PROXY_HOPS` | integer | 0 | Number of trusted reverse proxies in front of a service for `x-forwarded-for`; set 1 behind the gateway or an ALB; set too high it lets callers spoof their IP (root `.env.example`). |

### 3.5 Tenancy, composition and feature flags

| Var | Values | Default | Effect (src) |
|---|---|---|---|
| `TENANT_PLACEMENT_POLICY` | JSON `{"version":"...","mapping":{"<edition>":"pool"\|"silo"}}`; editions: govt, psu, private, ngo, section8, cooperative, small_office | unset: every edition resolves to `pool`; malformed JSON silently falls back to the same default | Parsed once at module load in tenant-service, so a change needs a restart (`placement-policy.ts`). |
| `TENANT_PROFILES_ENABLED` | `true` | off | Gates tenant-profile (segment profile) behaviour and admin profile-onboard; off keeps UAT behaviour (`packages/tenant-profile/src/index.ts:199-202`). |
| `WORKFORCE_CORE_LEDGER_ENABLED`, `FEATURE_ML_ENABLED` | flags | see source | Referenced 12 and 10 times; ⚠ ASSUMPTION: accepted values not verified here. |
| `ALLOW_DEV_OTP_ECHO` | `true` | off | Echoes the careers-portal OTP in the response; local/E2E only, ignored when `NODE_ENV=production` (root `.env.example`). |
| `SAMPLE_DATA_ENABLED`, `ENABLE_DEV_LOGIN` | web flags | empty | Passed through from the launching shell into the `web` process env. |

## 4. Per-service required env

Every API process receives this baseline from the `svc()` helper: `SERVICE_NAME`, `NODE_ENV`, `PORT`, `BIND_HOST`, `JWT_ALGORITHM`, `KEYCLOAK_URL`, `KEYCLOAK_REALM`, `JWT_AUDIENCE`, `DEVICE_TRUST_SECRET`, `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`, `INTERNAL_SERVICE_SECRET`, `REDIS_URL`, `QUEUE_DRIVER`, `AWS_*`, `SQS_*`, plus for DB-backed services `DATABASE_URL`, `DB_VIA_PGBOUNCER` and `DB_POOL_MAX`. Workers get the same minus `PORT`, with `DATABASE_URL` always set. `JWT_SECRET` is added only outside production. The `gateway` additionally gets `QUEUE_HEALTH_URL` and `CORS_ORIGIN`; `queue` gets the auth, Redis and AWS baseline and no database.

Variables beyond that baseline, per process (generated from `ecosystem.config.js`; names only):

<!-- GENERATED:EXTRA_ENV START (scripts/docs/generate-config-reference.mjs) -->
| Service | Extra env on API process | Extra env on worker process |
|---|---|---|
| `web` | `ENABLE_DEV_LOGIN`, `SAMPLE_DATA_ENABLED`, `CIVITASONE_API_BASE_URL`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_APP_URL`, `KEYCLOAK_CLIENT_ID` | - |
| `identity` | `MFA_ENC_KEY`, `IDENTITY_SCANNER_DATABASE_URL` | `MFA_ENC_KEY`, `IDENTITY_SCANNER_DATABASE_URL` |
| `finance` | `PII_ENC_KEY` | `PII_ENC_KEY`, `FINANCE_SCANNER_DATABASE_URL` |
| `procurement` | `PII_ENC_KEY` | `PII_ENC_KEY`, `PROCUREMENT_SCANNER_DATABASE_URL` |
| `contract` | - | `CONTRACT_SCANNER_DATABASE_URL` |
| `hrms` | `PII_ENC_KEY`, `ID_CARD_QR_SECRET`, `CANDIDATE_JWT_SECRET` | `PII_ENC_KEY` |
| `payroll` | `PII_ENC_KEY` | `PII_ENC_KEY`, `PAYROLL_SCANNER_DATABASE_URL` |
| `asset` | - | `ASSET_SCANNER_DATABASE_URL` |
| `citizen` | `CITIZEN_PII_KEY` | `CITIZEN_PII_KEY` |
| `legal` | - | `LEGAL_SCANNER_DATABASE_URL` |
| `admin` | `PII_ENC_KEY` | `PII_ENC_KEY` |
| `crm` | `CRM_PII_KEY` | `CRM_PII_KEY`, `CRM_SCANNER_DATABASE_URL` |
| `inventory` | `PROCUREMENT_SERVICE_URL`, `STOCK_SERVICE_URL` | `PROCUREMENT_SERVICE_URL`, `STOCK_SERVICE_URL` |
| `workflow` | - | `WORKFLOW_SCANNER_DATABASE_URL` |
| `meeting` | `MEETING_PII_KEY` | `MEETING_PII_KEY` |
| `court` | `COURT_PII_KEY` | `COURT_PII_KEY`, `COURT_SCANNER_DATABASE_URL` |
| `visitor` | `VISITOR_PII_KEY`, `VISITOR_SCANNER_DATABASE_URL` | `VISITOR_PII_KEY`, `VISITOR_TENANT_SIGNING_KEY_PEM`, `VISITOR_SCANNER_DATABASE_URL` |
| `works` | `PII_ENC_KEY` | `PII_ENC_KEY`, `WORKS_SCANNER_DATABASE_URL` |
| `inspection` | `S3_BUCKET_NAME`, `S3_ENDPOINT`, `S3_REGION`, `HRMS_SERVICE_URL` | `S3_BUCKET_NAME`, `S3_ENDPOINT`, `S3_REGION`, `HRMS_SERVICE_URL`, `INSPECTION_SCANNER_DATABASE_URL` |
| `journey` | - | `JOURNEY_SCANNER_DATABASE_URL` |
| `refund` | `PII_ENC_KEY` | `PII_ENC_KEY` |
| `smarttransfer` | `GATEWAY_ADMIN_URL` | `SMARTTRANSFER_SCANNER_DATABASE_URL` |
| `gateway` | `QUEUE_HEALTH_URL`, `CORS_ORIGIN` | - |
<!-- GENERATED:EXTRA_ENV END -->

Services not listed above take only the baseline. Their remaining queue, cache and URL settings are not in the ecosystem env block; they come from code defaults or the service's `.env.example`. The `web` process is configured separately (Keycloak client `KEYCLOAK_CLIENT_ID` default `civitasone-web`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_BASE_URL`, `CIVITASONE_API_BASE_URL`); its template is `apps/web/.env.example`, including the `NEXT_PUBLIC_GIGW_*` department-identity set.

The largest per-service env surfaces (where the service `.env.example` matters most):

<!-- GENERATED:TOP_SURFACE START (scripts/docs/generate-config-reference.mjs) -->
Of 68 service directories, 65 carry a service-level `.env.example`. Distinct `process.env.NAME` references in non-test source, top 20:

| Service dir | Distinct env vars in src | Own `.env.example` |
|---|---:|---|
| `finance-service` | 68 | yes: `services/finance-service/.env.example` |
| `admin-service` | 58 | yes: `services/admin-service/.env.example` |
| `billing-service` | 54 | yes: `services/billing-service/.env.example` |
| `identity-service` | 41 | yes: `services/identity-service/.env.example` |
| `notification-service` | 39 | yes: `services/notification-service/.env.example` |
| `gateway-service` | 36 | yes: `services/gateway-service/.env.example` |
| `procurement-service` | 34 | yes: `services/procurement-service/.env.example` |
| `crm-service` | 32 | yes: `services/crm-service/.env.example` |
| `payroll-service` | 32 | yes: `services/payroll-service/.env.example` |
| `visitor-service` | 32 | yes: `services/visitor-service/.env.example` |
| `hrms-service` | 31 | yes: `services/hrms-service/.env.example` |
| `document-service` | 30 | yes: `services/document-service/.env.example` |
| `queue-service` | 30 | no |
| `telephony-service` | 29 | yes: `services/telephony-service/.env.example` |
| `workflow-service` | 29 | yes: `services/workflow-service/.env.example` |
| `audit-service` | 22 | yes: `services/audit-service/.env.example` |
| `legal-service` | 22 | yes: `services/legal-service/.env.example` |
| `meeting-service` | 21 | yes: `services/meeting-service/.env.example` |
| `citizen-service` | 20 | yes: `services/citizen-service/.env.example` |
| `helpdesk-service` | 16 | yes: `services/helpdesk-service/.env.example` |
<!-- GENERATED:TOP_SURFACE END -->

Cross-service URL variables used widely (defaults live in each service): `IDENTITY_SERVICE_URL` (18 references), `HRMS_SERVICE_URL` (14), `TENANT_SERVICE_URL`, `NOTIFICATION_SERVICE_URL`, `ML_SERVICE_URL`, `PROCUREMENT_SERVICE_URL`, `CRM_SERVICE_URL`, `POLICY_SERVICE_URL`, `GATEWAY_ADMIN_URL`. The ecosystem pins only `PROCUREMENT_SERVICE_URL` and `STOCK_SERVICE_URL` (inventory), `HRMS_SERVICE_URL` (inspection) and `GATEWAY_ADMIN_URL` (smarttransfer).

## 5. Config footguns

1. **Never `pm2 restart all --update-env`** (or `--update-env` on a partial fleet restart). It re-reads the invoking shell's environment and drops the fleet secret chain (`INTERNAL_SERVICE_SECRET`, per-service DB and PII keys), leaving services unable to authenticate to each other. Restart by name without `--update-env`; if an env change is needed, use the controlled secret-injection path and restart services one at a time (src: `docs/DEPLOYMENT.md:71-78`). `docs/GOLDEN-PATH-AUDIT.md:259` and `docs/INSTALLATION-OPERATIONS-GUIDE.md` still show `--update-env` examples; those are superseded.
2. **The :5435 fallback.** On the pilot host 5435 is the live database, and scripts, drizzle configs and some guards still default to it (section 3.2). Export every DSN variable explicitly, pointing at a disposable database, before running tests, drizzle or scanners.
3. **Keys live in the home directory with no backup.** The `~/.civitasone-*-key` files are the only copy of the PII, MFA and signing keys on the host and no backup is evidenced (gap DR-3, Critical). Back them up off-host together with every database backup and restore both together; a database restore without the matching key files yields unreadable PII.
4. **The launching shell must hold the secrets.** `ecosystem.config.js` resolves secrets at config-load time from the shell that runs PM2. In production a missing required secret throws and nothing starts; with `NODE_ENV=development` or `test` it silently substitutes dev fallbacks, so starting PM2 from such a shell on a real host runs the fleet on public dev secrets. Set `DEPLOY_ENV=production` so the dev posture is refused at boot.
5. **The installer ships placeholder credentials.** `install.sh` writes the LocalStack test AWS credentials, per-service DB roles with the bootstrap dev-password pattern, and a single shared `PII_ENC_KEY` rather than the per-service keys the ecosystem expects. Rotate DB role passwords and set real AWS credentials before production.
6. **TLS verification is off by default in the ecosystem.** `NODE_TLS_REJECT_UNAUTHORIZED` defaults to `"0"` for every service and `web`, because the Keycloak certificate lacks a SAN for the hostname services use. The source comment itself calls this a tracked workaround, not a fix. Set it explicitly to `1` once the certificate is corrected.
7. **The scanner DSN must be distinct.** Reusing the service DSN for `<SVC>_SCANNER_DATABASE_URL` starves the outbox relay under FORCE RLS without an error. A missing `IDENTITY_SCANNER_DATABASE_URL` made API-key verification answer "unknown key" for every live key (src: `ecosystem.config.js`, `IDENTITY_SCANNER_ENV` comment).
8. **Module-guard `enforce` plus an admin-service outage returns 503.** Do not flip a tenant to `enforce` before admin-service is stable; run `shadow` first and watch the would-deny counter.
9. **`QUEUE_DRIVER` has no safe default.** Unset is fatal, `memory` is fatal in production, and `memory` is what test suites use, so write-path flows that cross services need SQS.
10. **Do not trust the root `.env.example` port block** (section 1), and do not copy its values into production: it holds placeholders such as `CHANGE_ME` and test AWS keys.
11. **Runtime values versus restart.** `GATEWAY_JWT_EDGE_VERIFY` and the other gateway runtime values are pushed by admin-service at runtime; the env value only seeds boot state, so a gateway restart can revert a runtime change until admin-service pushes again (src: `runtime-config.ts:1-14`).

## Assumptions & open questions

| # | ⚠ ASSUMPTION | Owner role |
|---|---|---|
| 1 | `~/.civitasone-internal-service-secret` exists on the pilot host but no source reads it; how `INTERNAL_SERVICE_SECRET` is injected at PM2 launch is not verified. | Platform Operations Lead |
| 2 | A Keycloak realm-key backup and rotation procedure is not evidenced in the repo. | Security Lead |
| 3 | The deployment path for `NOTIFICATION_PII_KEY`, `TELEPHONY_PII_KEY` and `METADATA_PII_KEY` (not wired in `ecosystem.config.js`) was not traced. | Platform Operations Lead |
| 4 | Accepted values of `WORKFORCE_CORE_LEDGER_ENABLED` and `FEATURE_ML_ENABLED` are not verified. | Service owners |
| 5 | Per-service `.env.example` files were counted, not read, for services beyond the generated table; section 4 lists only what `ecosystem.config.js` supplies. | Platform Docs |
| 6 | The generator evaluates `ecosystem.config.js` with `NODE_ENV=development`; it reflects the config shape, not what a production launch resolves. | Platform Docs |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-02 | Platform Docs | First consolidated configuration, secrets and ports reference; port map and per-process env generated from `ecosystem.config.js`. |
