---
title: "CivitasOne - New Team Onboarding & Handover (Start Here)"
doc_type: how-to
status: draft
owner: Platform Docs
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - package.json
  - README.md
  - docs/DEVELOPMENT.md
  - docs/DEPLOYMENT.md
  - docs/DOC-REGISTER.md
  - docs/standards/DOC-STANDARD.md
  - docs/operations/DR-BCP-PLAN.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - docs/architecture/adr/ADR-0005-gateway-module-guard-off-shadow-enforce.md
  - ecosystem.config.js
  - packages/auth/src/context.ts
  - services/gateway-service/src/module-guard.ts
  - vitest.testdb.ts
  - scripts/ops/backup-databases.sh
  - .github/CODEOWNERS
---

# CivitasOne - New Team Onboarding & Handover

This is the single start-here page for an engineering team inheriting CivitasOne with no prior context. It routes to the authoritative docs and does not duplicate them. Everything here is `status: draft`. Where a linked doc is known to be stale or unbuilt, this page says so.

## 1. What this is

CivitasOne is a multi-segment government ERP (govt departments, PSUs, Section-8 companies, MSME, education). It is a fleet of about 68 services under `services/` (the live pilot runs 67 HTTP services plus per-service workers; see `docs/DEPLOYMENT.md` A.1). Each service is Fastify + Drizzle ORM and owns its own PostgreSQL database with FORCE row-level security for tenant isolation. Auth is RS256 JWT from Keycloak with a `tid` tenant claim, plus an internal service secret for service-to-service calls. Services publish events through a transactional outbox to SQS. Web is Next.js (`apps/web`), mobile is Flutter (`apps/mobile`).

For the why, read `docs/architecture/SYSTEM-ARCHITECTURE.md` and the decision records in `docs/architecture/adr/` (ADR-0001 to ADR-0012; index in `docs/architecture/adr/README.md`). Older `docs/ARCHITECTURE.md` and `docs/PLATFORM-ARCHITECTURE.md` carry a banner saying SYSTEM-ARCHITECTURE.md wins on conflict; treat them as background only.

## 2. Prerequisites

- Node.js `>=22.0.0` and pnpm `>=9.0.0` (`package.json` `engines`; `packageManager` is `pnpm@9.0.0`).
- Docker and Docker Compose (Postgres 16, Redis, Keycloak, LocalStack/SQS, PgBouncer).
- PostgreSQL 16 (via the compose infra; a disposable instance for tests).

Stale warning: `README.md` says "Node.js 20+" and `docs/DEVELOPMENT.md` says "Node 20"; `package.json` (`>=22`) is authoritative. `README.md` also says "33 isolated databases"; the real count is about 66 service DBs across 68 service directories (`docs/DATABASE-SCHEMA.md`, `ecosystem.config.js`). `docs/DEPLOYMENT.md` itself still has stale counts outside A.1: section 2.1 says "32 per-service databases" and section 7 says "Each of the 32 services"; do not trust those numbers.

## 3. Repo map

| Path | What it is |
|---|---|
| `apps/web`, `apps/mobile` | Next.js web client; Flutter mobile client |
| `services/` | 68 backend services (`<name>-service`), one DB each |
| `packages/` | Shared libraries (auth, db, outbox, queue, events, kms, tenant-profile, module-licence, ui-kit, ...) |
| `infra/` | docker-compose, Keycloak realm, PgBouncer, Postgres, observability, aws, onprem; `infra/DEPLOY.md` |
| `scripts/` | CI guards (`scripts/ci`), ops (`scripts/ops`, incl. backup), seed, docs generators, contract tooling |
| `docs/` | All documentation (section 6) |
| `ecosystem.config.js` | PM2 process/secret wiring for the pilot fleet |
| `tests/` | contract, integration, e2e-personas, architecture guards |

## 4. The one install path

`install.sh` (repo root, one-command installer) together with `docs/design/INSTALL-GUIDE.md` is the canonical installation path. Follow INSTALL-GUIDE; do not improvise from `README.md` or `docs/INSTALLATION-OPERATIONS-GUIDE.md`, which INSTALL-GUIDE records as disagreeing with the real installer (its Appendix A). For the pilot runtime (PM2 processes on one host plus docker-infra containers) and its deploy hazards, read `docs/DEPLOYMENT.md` Part A. Parts B and C of that file are a TARGET AWS design and are not built.

## 5. Build / run / test

- Install and build: `pnpm install`, then `pnpm build` (`turbo run build`). Dev: `pnpm dev`, or filter, e.g. `pnpm --filter @civitasone/finance-service dev`. Migrations: `pnpm -r run db:migrate` per service (`docs/DEPLOYMENT.md` A.2 item 4, section 7; its body still says "32 services", which is stale).
- Pilot runtime: PM2 reads `ecosystem.config.js`; restart specific processes by name (`pm2 restart <svc> <svc>-worker`). Never use `--update-env` on the fleet (it drops the secret chain; `docs/DEPLOYMENT.md` A.2). Do builds and experiments in a separate git worktree, not the live checkout.
- Tests: `pnpm test` (turbo), `pnpm test:contract`, `pnpm test:integration`, `pnpm arch:guard`, other guards in `package.json` scripts.
- Test-DB gotcha: per-service vitest needs the DB configured explicitly via `PGHOST`/`PGPORT`/`PGUSER`/`PGPASSWORD` or the suite own `*_DATABASE_URL`; `vitest.testdb.ts` deliberately THROWS rather than default to a live database. On the pilot host `:5435` is the LIVE Postgres (6432 is PgBouncer). Reading it is fine; NEVER point test writes at it. Use a disposable Postgres (CI uses 5435 on its own runner). Do not run tests more than 1-wide against a shared DB (`docs/TEST-INFRA.md`).

## 6. Documentation map

Index of record: `docs/DOC-REGISTER.md` (v0.3.1). Its older table rows are partly stale; the v0.3 reconciliation block at the top wins. Doc rules: `docs/standards/DOC-STANDARD.md`.

| Need | Where |
|---|---|
| Doc index and gap list | `docs/DOC-REGISTER.md` |
| Architecture and why | `docs/architecture/SYSTEM-ARCHITECTURE.md`, `docs/architecture/adr/`, `docs/design/` (HLD, LLD, SAD, CLOUD-ARCH, SECURITY-ARCH, DATA-ARCH) |
| Product / BRD / segments | `docs/product/` (CIVITASONE-MASTER-BRD, SEGMENT-CATALOGUE, ENTITLEMENT-MODULE-CATALOGUE) |
| Per-module requirements (FRS) | `docs/specs/<module>/FRS.md` (38 folders; platform/infra services in `platform-infrastructure`) |
| End-user manual | `docs/user-manual/` (`00-INDEX.md`), `docs/admin-guide/ADMINISTRATOR-GUIDE.md` |
| API reference | `docs/api/API-REFERENCE.md`, `docs/api/openapi.yaml` (static-scanned, operations only, no schemas) |
| Database schema | `docs/DATABASE-SCHEMA.md` (regenerated by `scripts/docs/generate-db-schema.mjs`) |
| Configuration reference | `docs/reference/CONFIGURATION-REFERENCE.md` - NOT present at the time of writing (`docs/reference/` holds only a README); it may land in the same docs wave. Until then use `docs/DEPLOYMENT.md` section 6 and `ecosystem.config.js` |
| Compliance pack | `docs/compliance/COMPLIANCE-PACK-INDEX.md` (DPDP, CERT-In, GIGW/WCAG, STQC, localisation, SoD, VAPT) |
| DR / BCP / incidents | `docs/operations/DR-BCP-PLAN.md`, `INCIDENT-RESPONSE-ONCALL.md`, `OPERATIONS-GUIDE.md`, `SLO-SLI-RUNBOOKS.md` |
| Per-service runbooks | `docs/runbooks/README.md` and `docs/runbooks/<service>.md` |
| Security | `docs/security/THREAT-MODEL.md`, `docs/SECURITY-REVIEW.md` |
| UAT | `docs/uat/UAT-TEST-PLAN.md`, `UAT-CASES.md` |
| Defects | `docs/DEFECT-REMEDIATION-REPORT.md` (93 defects) |
| Traceability | `docs/qa/TRACEABILITY-MATRIX.md` |

Point-in-time audit and readiness reports dated 2026-06 to 2026-09 under `docs/` are historical snapshots (the register records them as marked so); do not read them as current state.

## 7. Known pitfalls and tribal knowledge

Each item was checked against source on 2026-12-01.

1. **INTERNAL_SERVICE_SECRET must be set identically fleet-wide.** `packages/auth/src/context.ts` (~line 32-42) rejects any `x-internal` call with 401 unless the env var is non-empty and matches `x-service-secret`. `ecosystem.config.js` (~line 140) requires it in production and falls back to a dev value otherwise. A mixed or empty value breaks inter-service calls; `pm2 --update-env` is a known way to lose it. See ADR-0004 and `docs/DEPLOYMENT.md` A.2.
2. **PII/MFA encryption keys have no documented backup.** `ecosystem.config.js` (~line 240-250) derives hrms PII_ENC_KEY from env or an on-host file (`~/.civitasone-hrms-pii-key`); MFA_ENC_KEY and other PII keys follow the same pattern. A lost key means unrecoverable ciphertext. DR-3 in `docs/operations/DR-BCP-PLAN.md` (section 3.2, rated Critical). See ADR-0006.
3. **Module-guard enforcement is OFF by default.** `services/gateway-service/src/module-guard.ts` header: per-tenant mode defaults to `off`, and with `GATEWAY_TENANT_MODULE_MODE` unset (and `COMPOSITION_ENFORCEMENT` not `on` - that process-wide switch wins) none of the per-module logic runs. Note `shadow` only logs would-deny and still allows traffic; only `enforce` actually blocks. Entitlement is therefore not enforced for a tenant until it is moved to shadow, then enforce. ADR-0005 is marked "partially implemented".
4. **Single-EC2 pilot, no HA.** All services, Postgres, Redis, Keycloak and LocalStack share one host; deploys are manual (`docs/DEPLOYMENT.md` A.1). The HA design in Part B is a target, not built. See `docs/operations/DR-BCP-PLAN.md`.
5. **Backups cover at most 31 of 66 databases.** `scripts/ops/backup-databases.sh` lists 33 names, two (gateway, queue) always skip, and court/meeting/visitor/works and the Keycloak realm are absent. This is DR-9 (Critical) in `docs/operations/DR-BCP-PLAN.md`.
6. **Open Critical defects DEF-01, DEF-02, DEF-03** in `docs/DEFECT-REMEDIATION-REPORT.md`: visitor erasure-by-phone is a no-op yet sends an "accepted" SMS (DPDP); municipal fee payments (16 services) trust a client-supplied reference; vendor licence fee accepts any typed transaction id. The report shows them as findings; this page does not claim they are fixed. Re-check `git log` and the report before relying on any of these flows.
7. Related traps: never kill an in-flight `next build` (corrupts `apps/web/.next`); `docs/INSTALLATION-OPERATIONS-GUIDE.md` and `docs/GOLDEN-PATH-AUDIT.md` still show `--update-env` examples that DEPLOYMENT.md supersedes.

## 8. Who owns what / next steps

- Ownership: `.github/CODEOWNERS`. Service and docs owners there are placeholders (`@civitasone/*` teams; `/docs/` points to a single individual with a TODO to reassign), and main is not branch-protected, so CODEOWNERS only auto-requests review. Assign real owners first.
- Remaining decisions listed in `docs/DOC-REGISTER.md`: (4) draft to approved review pass for all new docs, plus product sign-off on the commercial-pack figures (`docs/product/PRICING-EDITION-CATALOGUE.md`, `SLA-SUPPORT-TERMS.md`); (5) owner resolution of the assumption markers (CERT-In primary source, on-call tooling, pricing, shard provisioning).
- Suggested first week: run the install path on a disposable host; read SYSTEM-ARCHITECTURE and ADRs; triage pitfalls 2, 5 and 6 (key backup, backup coverage, Critical defects) before any further tenant onboarding; decide module-guard rollout (pitfall 3).

## Assumptions & open questions

- "About 68 services" is from the `services/` listing (68 entries) against 66 DB-backed plus queue in DEPLOYMENT.md; verify with `scripts/ops/lib/fleet-topology.mjs`.
- CONFIGURATION-REFERENCE existence must be re-checked after the parallel docs wave merges.
- Per-service test DSN variable names were not enumerated here; see each service vitest config.

## Change log

- 0.1.0 (2026-12-01): initial draft.
