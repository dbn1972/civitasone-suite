---
doc_type: guide
status: approved
owner: Platform/SRE
version: 0.2.1
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/DEPLOYMENT.md (v0.1.0)
  - docs/design/CLOUD-ARCH.md
  - docs/design/INFRA-NETWORK.md
  - docs/design/INSTALL-GUIDE.md
  - docs/INSTALLATION-OPERATIONS-GUIDE.md
  - ecosystem.config.js
---

# CivitasOne Suite — Deployment Guide

**Version:** 0.2.1 · **License:** AGPL-3.0 · **Audience:** Platform / SRE / DevOps engineers

CivitasOne is a multi-tenant governance platform for Indian Government, PSU, Section-8,
cooperative, and small-office deployments: Fastify microservices, a **Next.js** web
front-end and a **Flutter** mobile app, backed by **PostgreSQL 16**, **Redis 7**, a queue
(SQS / RabbitMQ / in-memory driver) and **Keycloak** (RS256 OIDC).

> **How to read this guide.** It has two clearly separated halves plus a bridge:
>
> | Part | Status | What it describes |
> |------|--------|-------------------|
> | **Part A — Current state (pilot)** | **Exists today** | One EC2 host, ~134 PM2 processes, Docker-based infra, manual deploys. Plus the shipped-but-not-live install artifacts (Compose, Helm, Terraform subset). |
> | **Part B — Target state (platform, AWS)** | **TARGET — not yet built** | EKS, managed data tier, three isolation tiers, GitOps CI/CD. A design, not a running system. |
> | **Part C — Migration phases** | Plan | How we get from A to B. |
>
> **The Kubernetes/AWS platform in Part B does not exist today.** Where a statement cannot be
> verified from the repository it is marked **⚠ ASSUMPTION — verify**.

---

# Part A — Current state (pilot)

## A.1 What actually runs today

Source of truth: `ecosystem.config.js` (cited by `docs/design/CLOUD-ARCH.md` §2.3).

| Aspect | Today (pilot) |
|--------|---------------|
| Compute | **One EC2 host** (`BASE=/home/ec2-user/CivitasOne/civitasone-suite`), **~134 PM2 processes**: 67 services (66 DB-backed + `queue`), each as an HTTP process plus a `*-worker` process (built by the `svc()` / `worker()` helpers), plus `web`. CLOUD-ARCH §1.3 counts 66 HTTP + 66 workers + queue + web. |
| Infra | **Docker containers on the same host**: PostgreSQL, PgBouncer, Redis, Keycloak, LocalStack (SQS emulation). Redis is `localhost:6381` in `ecosystem.config.js`. |
| Database path | Every DB-backed process goes through **PgBouncer on `localhost:6432`** (transaction mode, `DB_VIA_PGBOUNCER=true`, `DB_POOL_MAX=5`). Direct Postgres is exposed on `:5435` and is used only by PgBouncer and admin tooling. |
| Secrets | Injected from the host environment at start-up; `ecosystem.config.js` **fails closed** (`requireSecret()`) if a required secret is absent rather than using a dev default. |
| Failure domain | **Single.** Host, disk, Docker daemon, or PM2 daemon loss takes down every tenant and every service. No multi-AZ, no failover. |
| Deploy | **Manual**: `git pull` → build → `pm2 restart` of the affected processes. No automated CD, no blue-green, no canary (`CLOUD-ARCH.md` §10.2–10.3). |
| Suitability | UAT / pilot / small tier only; not the HA design in Part B (`CLOUD-ARCH.md` §2.3). |

> Fleet-count caveat: older docs say 33 services and 32–66 databases. The live fleet is
> **67 service directories / 66 databases / 134 PM2 processes** (verified 2026-12-02: `services/*/package.json` = 67; distinct `civitas_*` names in `ecosystem.config.js` = 66, `queue` has none; loading `ecosystem.config.js` with `NODE_ENV=development` yields `apps.length` = 134 = 66 HTTP + 66 workers + `queue` + `web`, and the 66 HTTP processes include `gateway`). Re-derive from
> `scripts/ops/lib/fleet-topology.mjs` rather than trusting a hard-coded number.

## A.2 Pilot deploy procedure and known hazards

Per-service restarts are the normal path (`INSTALLATION-OPERATIONS-GUIDE.md`):

```bash
# build only what changed, then restart just those processes
pm2 restart <service-name> <service-name>-worker
pm2 status
curl -f http://localhost:<port>/ready
```

**Known hazards — read before touching the live host:**

1. **Never run `pm2 restart all --update-env` (or `--update-env` on a partial restart of
   the fleet).** It re-reads the invoking shell's environment and **drops the fleet secret
   chain** (e.g. `INTERNAL_SERVICE_SECRET` and per-service DB/PII keys resolved via
   `requireSecret()`), leaving processes unable to authenticate to each other. Restart by
   name without `--update-env`; if an env change is genuinely required, change it through
   the controlled secret-injection path and restart services individually.
   *(Note: `docs/INSTALLATION-OPERATIONS-GUIDE.md` and `docs/GOLDEN-PATH-AUDIT.md` still show
   `--update-env` examples; treat those as superseded by this warning.)*
2. **Never kill a web build mid-flight.** An interrupted `next build` leaves
   `apps/web/.next` corrupted and the `web` process then fails to serve. Wait for the build
   to finish; if it was interrupted, delete `.next` and rebuild before restarting `web`.
3. **Single shared checkout.** Builds and restarts happen in the live checkout; do not run
   ad-hoc builds, `pnpm install`, or Docker clean-ups there while the fleet is serving. Do
   documentation and experimental work in a separate git worktree.
4. **Migrations first.** Run `node scripts/dev/migrate-all.mjs` (expand phase; covers all 66 databases) before restarting
   services on new code; migrations must stay backward-compatible (§7).
5. **Resource pressure.** ~134 Node processes plus Postgres/Redis/Keycloak share one host's
   RAM; concurrent heavy jobs (test workers, builds) can exhaust memory/swap and stall SSH.
   ⚠ ASSUMPTION — verify current host sizing against `INFRA-NETWORK.md` §4.

## A.3 Install references (still valid)

The sections below are the existing install/runbook material. They are accurate as
**artifacts that ship in the repository**; only the PM2 fleet in A.1 is what the pilot
actually runs. Compose is dev/staging, the Helm chart is the supported Kubernetes/on-prem
artifact (and the seed of Part B), Terraform covers only a subset.

## 1. Architecture at a glance

Every service is independently deployable, owns its **own PostgreSQL database**
(`civitas_<service>`, database-per-service, 66 databases across 67 service directories; `queue-service` has none), and exposes a uniform ops
surface (`/health`, `/ready`, `/metrics`, `/openapi.json`). East–west traffic between
services is authenticated with `INTERNAL_SERVICE_SECRET`; north–south client traffic enters
through the **gateway** edge reverse proxy on port **8080**.

```mermaid
graph TD
    subgraph Clients
        WEB[Next.js 14 Web]
        MOB[Flutter Mobile]
    end

    WEB --> GW
    MOB --> GW

    GW[Gateway edge proxy :8080]
    KC[Keycloak 24 OIDC RS256]

    GW -->|JWT verify via JWKS| KC

    subgraph Core Platform
        ID[identity :3001]
        TEN[tenant :3002]
        POL[policy :3003]
        AUD[audit :3004]
        INST[install :3005]
        NOT[notification :3006]
    end

    subgraph Business Services
        FIN[finance :3007]
        PROC[procurement :3008]
        CON[contract :3009]
        HR[hrms :3012]
        PAY[payroll :3013]
        WF[workflow :3029]
        ANA[analytics :3031]
    end

    GW --> ID & TEN & POL & AUD & INST & NOT
    GW --> FIN & PROC & CON & HR & PAY & WF & ANA

    ID & TEN & POL & AUD & FIN & PROC --> PG[(PostgreSQL 16<br/>via pgbouncer :6432)]
    ID & TEN & POL & FIN --> RD[(Redis 7)]
    AUD & NOT & WF --> SQS[[AWS SQS / LocalStack]]
```

Full service/port map is in [§6 Environment reference](#6-environment-variable-reference).

---

## 2. Docker Compose (dev & staging)

Two compose files ship in the repository:

| File | Purpose |
|------|---------|
| `infra/docker-compose.yml` | Local development. Brings up Postgres 16, Redis 7, Keycloak 24, **LocalStack** (SQS), pgbouncer, and all services with hot-reload. |
| `infra/docker-compose.prod.yml` | Single-host staging / small production. Pinned image tags, no LocalStack (uses real SQS), resource limits, restart policies. |

### 2.1 Development bring-up

```bash
# From repo root
cp .env.example .env                 # fill secrets — see §6

# Infra first (Postgres, Redis, Keycloak, LocalStack, pgbouncer)
docker compose -f infra/docker-compose.yml up -d postgres redis keycloak localstack pgbouncer

# Bootstrap the 66 per-service databases + run migrations
# (there is no root `db:bootstrap` / `db:migrate` script: roles and databases come from the SQL
#  under infra/db/bootstrap/ and scripts/ci/bootstrap-postgres.sh; ./install.sh applies them)
node scripts/dev/migrate-all.mjs      # idempotent SQL migrations for every service DB

# Bring up application services
docker compose -f infra/docker-compose.yml up -d
```

LocalStack emulates SQS in dev; services point at it via `AWS_ENDPOINT_URL=http://localstack:4566`.

### 2.2 Staging (single host)

```bash
docker compose -f infra/docker-compose.prod.yml pull
docker compose -f infra/docker-compose.prod.yml up -d
```

Staging uses **real AWS SQS** — leave `AWS_ENDPOINT_URL` unset so the AWS SDK resolves the
regional endpoint. Point services at a managed Postgres (or a hardened single node) and set
`DATABASE_URL` through pgbouncer (`:6432`).

---

## 3. Kubernetes / Helm (production)

The production target is Kubernetes. A first-class Helm chart lives at
`infra/onprem/helm/civitasone`. Real templates in the chart:

| Template | Renders |
|----------|---------|
| `templates/deployment.yaml` | One `Deployment` per service, env from `configmap` + `existingSecret`, liveness/readiness probes wired to `/health` and `/ready`. |
| `templates/service.yaml` | `ClusterIP` `Service` per microservice on its assigned port. |
| `templates/gateway.yaml` | The edge gateway Deployment + Service on `:8080`. |
| `templates/ingress.yaml` | TLS ingress terminating at the gateway. |
| `templates/hpa.yaml` | `HorizontalPodAutoscaler` (CPU/mem targets) per service. |
| `templates/pdb.yaml` | `PodDisruptionBudget` to preserve quorum during node drains. |
| `templates/networkpolicy.yaml` | East–west lockdown: only gateway → service and service → its DB/Redis/SQS egress. |
| `templates/configmap.yaml` | Non-secret env (ports, URLs, TTLs). |
| `templates/serviceaccount.yaml` | Per-workload SA (IRSA-friendly for AWS). |
| `templates/_helpers.tpl` | Shared naming/label helpers. |

### 3.1 Install

```bash
# Secrets are supplied out-of-band as a k8s Secret named civitasone-secrets
kubectl create secret generic civitasone-secrets \
  --from-env-file=./secrets.env -n civitasone

helm upgrade --install civitasone infra/onprem/helm/civitasone \
  --namespace civitasone --create-namespace \
  --set image.tag=0.1.0 \
  --set existingSecret=civitasone-secrets \
  --set ingress.host=civitasone.gov.example.in \
  -f values.production.yaml
```

`existingSecret` must reference `civitasone-secrets`; the chart never templates raw secret
values. Non-secret config (ports, cache TTLs, service URLs) comes from the `ConfigMap`.

### 3.2 Probe wiring

Every Deployment sets:

```yaml
livenessProbe:
  httpGet: { path: /health, port: <svc-port> }
  initialDelaySeconds: 10
  periodSeconds: 15
readinessProbe:
  httpGet: { path: /ready, port: <svc-port> }
  periodSeconds: 10
  failureThreshold: 3
```

`/ready` returns **503** if the service cannot reach its DB, Redis, or SQS, so a service is
removed from Endpoints during dependency outages rather than serving errors.

---

## 4. AWS (Terraform)

Terraform lives at `infra/aws`:

- `infra/aws/envs/production` — the production environment root module. **It currently composes
  only three modules:** `sns-alerts`, `sqs` and `rds-replica` (a read replica of an *existing*
  primary, identified by `var.primary_db_identifier`). The `alb`, `ecs`, `rds`, `elasticache`
  and `s3` modules are **commented-out placeholders** ("expand per sprint"); no VPC, EKS,
  primary RDS, ElastiCache or S3 is provisioned by this Terraform, and `infra/aws/modules/`
  contains only `ecs-autoscaling`, `rds-replica`, `sns-alerts` and `sqs`.
- `infra/aws/modules/sqs` — reusable SQS module (main queue + dead-letter queue per topic,
  redrive policy with `max_receive_count = 5` by default, encryption).

> **What actually ships vs. pattern:** the pilot today runs the PM2 fleet defined by
> `ecosystem.config.js` (see §A.1) with Docker-hosted infra (`infra/docker-compose.prod.yml` is the single-host compose form); the VPC/EKS/RDS/cache/
> object-storage layers are provisioned outside this repo. Treat those layers as a recommended
> pattern, not shipped IaC.

```bash
cd infra/aws/envs/production
terraform init
terraform plan  -out tfplan
terraform apply tfplan
```

The SQS module provisions the queues that `notification`, `audit`, `workflow`, and other
event-producing services publish to via the embedded `@civitasone/queue` library. In AWS,
services authenticate to SQS with IRSA (mapped through the chart's `serviceaccount.yaml`),
so no static AWS keys are needed.

---

## 5. On-prem with Ansible (recommended pattern — not a shipped playbook)

> **Honesty note:** there is **no Ansible playbook in the repository today.** The Helm chart
> under `infra/onprem/helm/civitasone` is the supported on-prem artifact. The following is a
> *recommended* Ansible pattern for air-gapped government data centres that prefer VM-based
> deployment over Kubernetes. Treat it as a design you would author, not something you can
> `ansible-playbook` out of the box.

Recommended role layout:

```
ansible/
  inventories/prod/hosts.ini      # db, cache, app, gateway groups
  roles/
    postgres/                     # PG16 install, civitas_<service> DBs, RLS GUC
    pgbouncer/                    # transaction-mode pooler on :6432
    redis/                        # Redis 7 with maxmemory-policy
    keycloak/                     # realm import from infra/keycloak
    civitas_service/              # systemd unit per service, env from vault
    gateway/                      # edge proxy on :8080 + TLS
    observability/                # Prometheus, Grafana, Alertmanager
  site.yml
```

Key practices to encode in the roles:

- Store all secrets in **Ansible Vault**; render them into per-service `EnvironmentFile=`
  systemd drop-ins (mirrors the k8s `existingSecret` model).
- Import the Keycloak realm from `infra/keycloak` during the `keycloak` role.
- Reuse the same Prometheus/Grafana/Alertmanager configs shipped in `infra/observability`.
- Run `node scripts/dev/migrate-all.mjs` from a one-shot `civitas_migrate` play gated behind a
  maintenance flag (see §7).

---

## 6. Environment variable reference

### 6.1 Shared across every service

| Variable | Purpose |
|----------|---------|
| `NODE_ENV` | `development` / `production`. |
| `PORT` | Service listen port (see §6.3 table). |
| `DATABASE_URL` | Postgres DSN, **routed through pgbouncer** `:6432`, DB = `civitas_<service>`. |
| `REDIS_URL` | Redis 7 connection string for the read-through cache. |
| `QUEUE_DRIVER` | Queue broker: `sqs` (AWS/LocalStack), `rabbitmq` (on-prem), or `memory` (tests). |
| `AWS_REGION` | SQS region (when QUEUE_DRIVER=sqs, e.g. `ap-south-1`). |
| `AWS_ENDPOINT_URL` | **Dev only** — `http://localstack:4566`. Unset in AWS to use the real endpoint. |
| `RABBITMQ_URL` | RabbitMQ connection (when QUEUE_DRIVER=rabbitmq, e.g. `amqp://user:pass@rabbit:5672`). |
| `KEYCLOAK_URL` | Keycloak base URL for OIDC discovery. |
| `KEYCLOAK_REALM` | Realm name (imported from `infra/keycloak`). |
| `JWKS_URI` | JWKS endpoint used to verify RS256 access tokens. |
| `METRICS_TOKEN` | Bearer token guarding `GET /metrics` (else internal-IP allowlist). |
| `INTERNAL_SERVICE_SECRET` | Shared secret authenticating east–west service calls. |
| `SEARCH_ENGINE` | Search provider: `meilisearch` (default) or `opensearch`. |
| `MEILISEARCH_HOST` | Meilisearch URL (when `SEARCH_ENGINE=meilisearch`). Default: `http://localhost:7700`. |
| `MEILISEARCH_API_KEY` | Meilisearch API key. |
| `OPENSEARCH_NODE` | OpenSearch URL (when `SEARCH_ENGINE=opensearch`). Default: `http://localhost:9200`. |
| `OPENSEARCH_USERNAME` | OpenSearch basic auth username. |
| `OPENSEARCH_PASSWORD` | OpenSearch basic auth password. |
| `PII_ENC_KEY` | AES-256-GCM key for PII field encryption (32 bytes, base64). |
| `LOG_LEVEL` | pino level (`info` default). Logs are structured JSON. |

### 6.2 Service-specific examples

| Service | Notable env |
|---------|-------------|
| `notification :3006` | `SQS_NOTIFICATION_QUEUE_URL`, SMTP/SMS provider creds. |
| `finance :3007` | `SQS_OUTBOX_QUEUE_URL` (transactional outbox relay). |
| `payroll :3013` | `PFMS_*` integration creds for e-payment. |
| `audit :3004` | `AUDIT_HASH_SEED` for the append-only SHA-256 chain. |
| `gateway :8080` | `UPSTREAM_*` service URLs, rate-limit config. |

### 6.3 Service → port map

> Original core subset only. The fleet is now 67 services; the authoritative port map is `ecosystem.config.js` (e.g. ml 3032, meeting 3033, court 3034, visitor 3035, works 3036, smarttransfer 3086). Services reach Postgres through PgBouncer :6432; the direct Postgres port (:5435 on the EC2 host) is used only by PgBouncer itself and admin tooling.

| Service | Port | Service | Port |
|---------|------|---------|------|
| identity | 3001 | asset | 3015 |
| tenant | 3002 | report | 3016 |
| policy | 3003 | plugin | 3017 |
| audit | 3004 | theme | 3018 |
| install | 3005 | grant | 3019 |
| notification | 3006 | citizen | 3020 |
| finance | 3007 | legal | 3021 |
| procurement | 3008 | admin | 3022 |
| contract | 3009 | billing | 3023 |
| estab | 3010 | crm | 3024 |
| stock | 3011 | inventory | 3025 |
| hrms | 3012 | telephony | 3026 |
| payroll | 3013 | helpdesk | 3027 |
| project | 3014 | knowledge | 3028 |
| workflow | 3029 | analytics | 3031 |
| location | 4012 | gateway | 8080 |

`queue` is an **embedded library** (`@civitasone/queue`), not a network service — it is
imported by producers/consumers rather than deployed separately. pgbouncer listens on
**6432** (transaction mode).

---

## 7. Database migration strategy

- **Database-per-service.** Each of the 66 DB-backed services (67 service directories minus `queue`) owns `civitas_<service>`; there is no
  shared schema and no cross-service foreign keys.
- **Drizzle ORM 0.30.** Migrations are generated and versioned per service. Apply with:

  ```bash
  # all services (scripts/dev/migrate-all.mjs lists 66 service/database pairs)
  node scripts/dev/migrate-all.mjs
  # note: a per-package `db:migrate` script exists only in services/location-service/package.json
  ```

- **Bootstrap** the roles/databases before first migration from `infra/db/bootstrap/*.sql` (`./install.sh` applies them; CI uses `scripts/ci/bootstrap-postgres.sh`). There is no `pnpm run db:bootstrap` script.
- **Row-Level Security.** Tenant-scoped tables enforce RLS on `tenant_id`; every
  tenant-scoped transaction sets the `current_tenant_id()` GUC so RLS policies isolate data.
- **Order of operations on deploy:** run migrations *before* rolling out new service pods.
  Migrations must be **backward-compatible** (expand → migrate → contract) so old pods keep
  running during the roll-out.
- **Money columns** are `BigInt` **paise** — never floats. Migrations that touch money must
  preserve integer typing.

---

## 8. Health-check endpoints

All 67 services expose the same ops surface:

| Endpoint | Semantics |
|----------|-----------|
| `GET /health` | Liveness — process is up. Cheap, no dependency checks. |
| `GET /ready` | Readiness — checks DB, Redis, and SQS. Returns **503** on any failure so the pod leaves Endpoints. |
| `GET /metrics` | Prometheus exposition. Guarded by `METRICS_TOKEN` bearer or internal-IP allowlist. |
| `GET /openapi.json` | Machine-readable OpenAPI spec for the service. |

Probe examples (substitute the port from §6.3):

```bash
curl -f http://identity:3001/health          # liveness
curl -f http://finance:3007/ready            # 503 if DB/Redis/SQS down
curl -H "Authorization: Bearer $METRICS_TOKEN" http://audit:3004/metrics
```

---

## 9. Rollback procedures

### 9.1 Kubernetes / Helm

```bash
helm history civitasone -n civitasone
helm rollback civitasone <PREVIOUS_REVISION> -n civitasone --wait
```

Because migrations are expand/contract and backward-compatible, rolling application pods
back to the previous image is safe **without** reversing the migration. Only reverse a
migration if the *contract* phase already dropped columns the old code needs — in that case
apply the prepared down-migration for that service first.

### 9.2 Docker Compose (staging)

```bash
docker compose -f infra/docker-compose.prod.yml pull   # after pinning previous tag
docker compose -f infra/docker-compose.prod.yml up -d
```

### 9.3 Data safety

- Take a `pg_dump` (or ensure a PITR-capable WAL archive exists) **before** any contract-phase
  migration. RPO/RTO targets are covered in `SELF-HOSTING.md`.
- The `audit` hash chain is append-only and immutable — never roll it back; a bad deploy is
  corrected forward with a compensating entry, not by rewriting history.

### 9.4 Post-rollback checklist

1. `/ready` returns 200 on every service.
2. Gateway `:8080` health is green and JWKS verification against Keycloak succeeds.
3. SQS consumers are draining (no growing queue depth / DLQ spike).
4. Error rate back under the 1% SLO (see `PERFORMANCE.md`).

---

# Part B — Target state: platform on AWS (TARGET — not yet built)

> **Status: TARGET DESIGN.** Nothing in Part B is deployed. The repository ships the
> container build, a Helm chart, an SQS/SNS/RDS-replica Terraform subset and observability
> config; it does **not** ship Terraform for the VPC, EKS, primary RDS, ElastiCache, MSK, S3,
> KMS or IAM (`CLOUD-ARCH.md` §1.5; `infra/aws/envs/production`). Detail and evidence tags
> live in `docs/design/CLOUD-ARCH.md` and `docs/design/INFRA-NETWORK.md`.

## B.1 Topology

- **Region:** single region **ap-south-1 (Mumbai)** for Indian data residency (DPDP);
  multi-AZ VPC. Cross-region DR (ap-south-2) is a later roadmap item (`CLOUD-ARCH.md` §7.4).
- **Compute:** **Amazon EKS** running ~68 service Deployments (the 67 service directories, which already include `gateway-service`, plus `web`; the ~68 figure is the Helm production overlay per `INFRA-NETWORK.md` §2.1, not re-derived here), each with a worker.
- **Data tier (managed):** **RDS PostgreSQL** with row-level security on `tenant_id`;
  **ElastiCache Redis**; **Amazon MSK (Kafka)** for events. ⚠ ASSUMPTION — verify: the queue
  adapters live in `services/queue-service` (the `packages/queue` facade re-exports only
  `MemoryQueue` and `SqsQueue`). A `kafka` adapter exists in
  `services/queue-service/src/adapters/kafka.ts` but is a stub (throws "Kafka adapter is not
  implemented yet"), so it must be implemented, or an SQS-first interim used; PgBouncer remains in front of RDS (or RDS
  Proxy — verify compatibility with transaction-mode/`prepare:false`).
- **Account-wide services:** **ECR** (images), **S3** (documents/backups), **Secrets
  Manager** (replaces host-env injection), **CloudWatch** (alongside the existing
  Prometheus/Grafana/Loki config).
- **Edge:** **Route 53 → CloudFront → WAF → ALB** → gateway (`:8080`) → services.

```mermaid
flowchart TB
    U["Web (Next.js) and Flutter mobile"] --> R53["Route 53"]
    R53 --> CF["CloudFront"] --> WAF["AWS WAF"] --> ALB["ALB (multi-AZ)"]

    subgraph REGION["AWS ap-south-1 (Mumbai) - TARGET"]
        subgraph VPC["VPC, 3 AZs (private subnets for workloads and data)"]
            ALB --> GW["Gateway :8080"]
            subgraph EKS["Amazon EKS"]
                GW --> SVC["67 services (incl. gateway) + workers + web"]
            end
            SVC --> RDS[("RDS PostgreSQL + RLS, Multi-AZ")]
            SVC --> EC[("ElastiCache Redis")]
            SVC --> MSK[["Amazon MSK / Kafka"]]
        end
        ECR["ECR"] -.pull.-> EKS
        SM["Secrets Manager"] -.inject.-> EKS
        S3[("S3")] --- SVC
        CW["CloudWatch"] -.-> EKS
    end
```

## B.2 Three isolation tiers

One **container image** serves every tier; only the deployment target and data-plane
placement differ. Tier choice is configuration, not a fork (consistent with the
configurable-rule principle: tenant behaviour is data-keyed, not edition-forked).

| Tier | Tenants | Compute | Data | Account / network |
|------|---------|---------|------|-------------------|
| **1. Shared pool** | MSME, Section 8 | Shared EKS namespace(s) | Shared RDS; isolation by **RLS on `tenant_id`** (`current_tenant_id()` GUC, §7) | Platform account |
| **2. Dedicated** | PSU, Govt department, University | **Dedicated namespace** per tenant | **Dedicated RDS** instance per tenant | Platform account, tenant-scoped IAM + network policy |
| **3. Sovereign** | Central govt, strategic PSU | Separate cluster | Separate data tier | **Separate AWS account**, or **GI Cloud / MeghRaj** (⚠ ASSUMPTION — verify empanelment, region and service parity before commitment) |

```mermaid
flowchart LR
    IMG["One immutable image (ECR, SHA-tagged)"]
    IMG --> T1
    IMG --> T2
    IMG --> T3
    subgraph T1["Tier 1 - Shared pool"]
        N1["Shared namespace"] --> D1[("Shared RDS + RLS")]
    end
    subgraph T2["Tier 2 - Dedicated"]
        N2["Namespace per tenant"] --> D2[("RDS per tenant")]
    end
    subgraph T3["Tier 3 - Sovereign"]
        N3["Separate account or GI Cloud / MeghRaj"] --> D3[("Isolated data tier")]
    end
```

Constraints to hold across tiers: no cross-tier code branches; non-regression of other
tenant types is required for any tier-specific change; RLS remains the baseline control even
in dedicated tiers (defence in depth). The shipped Helm chart
(`infra/onprem/helm/civitasone`) already serves both cloud and on-prem
(`CLOUD-ARCH.md` §1.4), so Tier 3 on-prem/MeghRaj reuses it.

## B.3 CI/CD (target)

Today CI (`.github/workflows/ci.yml`) and image build exist, images go to **GHCR**, and
**deployment is manual** (`CLOUD-ARCH.md` §10.1–10.2). Target:

1. Feature branch → PR → **independent review** → merge to `main` (no direct push).
2. **GitHub Actions** build / test / scan (existing `ci.yml`, `security.yml` gates).
3. Publish an **immutable SHA-tagged image to ECR** (never a mutable `latest`).
4. **Argo CD (GitOps)** reconciles the desired image SHA from a config repo per tier/cluster.
5. **Blue-green rollout** with **automated DB migrations** (expand → migrate → contract, run
   as a pre-sync Job) and **health gates** (`/ready` 200 fleet-wide, gateway JWKS, queue
   draining, SLO error-rate) before traffic switch; automatic rollback on gate failure.
6. **No manual restart** in any managed environment.

```mermaid
flowchart LR
    B["Branch"] --> PR["PR + independent review"] --> M["Merge to main"]
    M --> GHA["GitHub Actions: build / test / scan"]
    GHA --> ECR["ECR: immutable SHA-tagged image"]
    ECR --> ARGO["Argo CD (GitOps)"]
    ARGO --> MIG["DB migration Job (expand)"]
    MIG --> BG["Blue-green rollout"]
    BG --> GATE{"Health gates"}
    GATE -->|pass| SW["Switch traffic"]
    GATE -->|fail| RB["Auto rollback"]
```

Pre-requisites not yet in the repo: ECR repos and registry migration from GHCR, Argo CD
install and config repo, blue-green mechanism (Argo Rollouts or equivalent — ⚠ ASSUMPTION —
verify choice), a staging Terraform environment (`infra/aws/envs` has only `production`),
and the PodDisruptionBudget template/value mismatch noted in `INFRA-NETWORK.md` §2.1.

---

# Part C — Migration phases (plan)

| Phase | Goal | Exit criteria |
|-------|------|---------------|
| **0 — Harden the spine** | Fix the pilot's weak points before moving it: secret handling without `--update-env`, DSN fail-closed defaults, backup/restore proof, PgBouncer/connection budget re-derived for the real fleet, close fleet-count/database-bootstrap drift. | Pilot stable; restore drill passes; fleet topology script is the single source of counts. |
| **1 — Containerise + staging EKS** | Build one image per service into ECR; author Terraform (VPC, EKS, RDS, ElastiCache, S3, Secrets Manager); stand up a **staging EKS** using the existing Helm chart. | Full suite runs on staging EKS; `/ready` green; smoke/e2e pass. |
| **2 — Shared pool (Tier 1)** | Production EKS + managed data; onboard MSME / Section 8 tenants under RLS; Argo CD + blue-green live. | Tier-1 tenants live; automated deploy with health gates; no manual restarts. |
| **3 — Dedicated (Tier 2)** | Namespace + RDS-per-tenant provisioning; migrate PSU / Govt dept / University tenants. | Tenant-level isolation verified; per-tenant restore tested. |
| **4 — Sovereign (Tier 3)** | Separate account or GI Cloud / MeghRaj stack from the same image and chart for central govt / strategic PSU. | Independent accreditation/audit complete (⚠ ASSUMPTION — verify applicable certifications). |
| **5 — Decommission pilot** | Cut over remaining tenants, archive data, retire the single EC2 host and PM2 fleet. | No traffic on the pilot; backups retained per policy. |

Each phase should be gated by an explicit go/no-go review; do not start a phase until the
previous exit criteria are met and the rollback path is documented.

---

## 10. Related documents

- `docs/design/CLOUD-ARCH.md`, `docs/design/INFRA-NETWORK.md`, `docs/design/INSTALL-GUIDE.md`, `docs/INSTALLATION-OPERATIONS-GUIDE.md` — design evidence behind Parts A and B.

- `SELF-HOSTING.md` — hardware sizing, network topology, backup/DR, monitoring.
- `PERFORMANCE.md` — pooling, caching, k6 methodology, SLOs.
- `COMPLIANCE.md` — DPDP, CERT-In, GFR-2017, CSMOP, IT Act 65B mapping.
