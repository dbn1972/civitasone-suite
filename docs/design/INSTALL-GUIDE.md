---
title: "CivitasOne — Installation & Deployment Guide"
doc_type: ops_guide
status: approved
owner: Platform/SRE
segments: []
version: 0.1.1
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - install.sh
  - infra/docker-compose.prod.yml
  - infra/onprem/helm/civitasone
  - docs/DEPLOYMENT.md
---

> **Canonical installation path.**
> - **`install.sh`** (repo root) is *the* installer: `./install.sh` (flags `--config`, `--dry-run`, `--resume`, `--validate`, `--mode`, `--non-interactive`; modes compose / helm / manual).
> - **This guide** documents `install.sh` and the configuration it generates. It is the single install reference.
> - **[`docs/DEPLOYMENT.md`](../DEPLOYMENT.md)** covers the *pilot runtime* (PM2 + Docker-based infra on one host) and the target AWS state; use it for how the live pilot is operated, not for a fresh install.
> - Superseded/partial: [`docs/INSTALLATION-OPERATIONS-GUIDE.md`](../INSTALLATION-OPERATIONS-GUIDE.md) and [`docs/SELF-HOSTING.md`](../SELF-HOSTING.md) are retained for their day-2 ops and sizing/DR content only.
>
> **Currency warning (verified 2026-12-01 against `install.sh`, 1332 lines, `VERSION="1.0.0"`).** This guide was written against an earlier 1106-line `install.sh`. The flag list (4.1/4.2), modes (4.3), prerequisites, pre-flight, and the helm/manual behaviour are still accurate. The following parts are **out of date**; where they conflict, `install.sh` wins:
> - **Section 4.9 defects D-1, D-2, D-3, D-5, D-6 are FIXED in the current installer** (counters use `$((X+1))`; `configure_environment` now generates all `DATABASE_URL_<SVC>` DSNs from the compose file plus `CANDIDATE_JWT_SECRET`; `--dry-run` no longer writes `infra/.env` or state; migrations run via `CIVITAS_PSQL_MODE=compose`; container-count target is derived from the compose file at 90%). The banner at the top of Section 4 and Appendix A items A-5 are therefore obsolete. D-4 (Keycloak probe on `localhost:8180`/`8080`) still applies to `install.sh`. D-7 (stale "33 services"/"~35 containers" text) is not an installer defect: `install.sh` derives counts from the compose file; the stale numbers live in the README and other older docs.
> - **4.4 / 4.6 resume model:** resume is now a true per-step checkpoint. State file adds a `completed` field of `<mode>:<step>` keys; a step is skipped on `--resume` only if it completed cleanly (no new FAIL/WARN) in that mode; `configure_environment` re-runs if `infra/.env` is missing.
> - **4.4 step 3 (build):** now enumerates build targets from the compose file and builds only missing images, throttled by `COMPOSE_PARALLEL_LIMIT` (default 6).
> - **4.4 step 5 (migrations):** now also applies four extra bootstrap SQL files (`infra/db/bootstrap/bootstrap_new_services.sql`, `bootstrap_contract.sql`, `scripts/ci/bootstrap-remaining-services.sql`, `infra/db/bootstrap/bootstrap_missing_services.sql`), verifies every `<svc>_svc` role exists (FAIL/die if not), and runs `assert_own_postgres` before `scripts/dev/migrate-all.mjs`.
> - **Compose project name:** the installer exports `COMPOSE_PROJECT_NAME` (default `civitasone-install`) so it never touches another stack on the host; Section 4.4's "project name is `infra`" is wrong.
> - **4.5 secrets:** `.env` now also contains `CANDIDATE_JWT_SECRET` and the per-service `DATABASE_URL_*` lines (bootstrap-default `<svc>_dev_pw` passwords: rotate before real production use).
> - **4.7 readiness:** the "secrets are non-default" check now also fails on placeholder AWS keys (`test`/`test`), which the generated `.env` still contains for LocalStack.
>
> **Refresh status (2026-12-02).** Sections 4.4-4.9, 5.2, 6.3 and Appendix A below were refreshed against `install.sh` (1332 lines, `VERSION="1.0.0"`). Line references of the form `install.sh:NNN` were checked on that revision. The step-by-step procedure itself now lives in [`docs/INSTALLATION.md`](../INSTALLATION.md); this guide keeps the design rationale, configuration reference and drift register. Parts of this guide outside those sections (for example 2.2 image versions, 3.x, 9.x, 10.x, 11) were **not** re-verified in this pass.

# CivitasOne — Installation & Deployment Guide

**Platform:** CivitasOne Suite (multi-tenant municipal-governance SaaS)
**Reference build:** pilot build `0a5843762`
**Document status:** Code-verified against the supplied source files (see Section 1.3)
**Companion documents:** HLD, SAD, LLD, Cloud / Infrastructure / Security / Data / Integration Architecture

---

# 1. Purpose, Audience and Verification Basis

## 1.1 Purpose

This guide describes how to install, configure, verify, upgrade and roll back a CivitasOne environment. It is written against the actual installer (`install.sh`), the production and development Docker Compose files, the on-premises Helm chart values, and the environment template (`.env.example`). Where earlier documentation (`INSTALLATION-OPERATIONS-GUIDE.md`, `README.md`, `deployment-runbook.md`) disagrees with those files, this guide follows the files and records the disagreement in Appendix A.

## 1.2 Audience

| Role | Use of this guide |
|---|---|
| Platform / DevOps engineer | Sections 3 to 7 and 10: provisioning, install, upgrade, rollback |
| Security / compliance reviewer | Sections 5, 8 and Appendix A: secrets, TLS expectation, mock integrations |
| Implementation lead (tenant onboarding) | Sections 8 and 9: realm, tenant, adapter configuration and acceptance checks |
| Solution / enterprise architect | Sections 2 and Appendix A: deployment-mode fit and known gaps |

## 1.3 Verification basis and conventions

The following local copies were read in full and are the only sources of fact in this document:

| Source | Role |
|---|---|
| `install.sh` (1106 lines, installer `VERSION="1.0.0"`) | One-command installer |
| `infra/docker-compose.prod.yml` (1339 lines) | Production compose topology |
| `infra/docker-compose.yml` (303 lines) | Development infrastructure compose |
| `infra/onprem/helm/civitasone/Chart.yaml`, `values.production.yaml` | Helm chart metadata and production overrides |
| `.env.example` (203 lines) | Configuration template |
| `INSTALLATION-OPERATIONS-GUIDE.md`, `deployment-runbook.md`, `README.md` | Pre-existing narrative documentation |

Conventions used throughout:

- **Verified** means the statement is read directly from one of the files above.
- **Not verifiable from supplied files** means the item is referenced by those files (for example a script or a Dockerfile) but the referenced file itself was not supplied. Such items are called out rather than assumed.
- Paths are relative to the repository root. `install.sh` resolves its own directory as the repository root and uses `infra/.env` and `infra/docker-compose.prod.yml` relative to it.
- No credential values appear in this document. Secret names are given; values are generated or supplied at install time.

---

# 2. Deployment Modes Overview

## 2.1 Modes

CivitasOne has three packaged deployment modes, plus a fourth process-manager mode documented in the operations runbook.

1. **Local development** uses `infra/docker-compose.yml` to run only the infrastructure dependencies (Postgres, PgBouncer, Redis, Meilisearch, Keycloak, LocalStack). Application services run from source with `pnpm`.
2. **Single-host production compose** uses `infra/docker-compose.prod.yml` to run infrastructure, application services, background workers, the queue service, the gateway and the web application on one Docker host. This is the path driven by `install.sh` (mode `compose`).
3. **On-premises Helm** uses `infra/onprem/helm/civitasone`. It is available for self-managed Kubernetes, with the caveats in Section 2.3. `install.sh --mode helm` does not deploy anything; it prints a `helm upgrade --install` command.
4. **PM2 on a host (documented in the runbook)** is described in `deployment-runbook.md` (`pm2 restart all`, `pm2 start ecosystem.config.js`, a `pm2-ec2-user` systemd unit, and a fleet of 132 declared PM2 apps). The supplied files do not state which of modes 2 or 4 the pilot build `0a5843762` actually runs on. Confirm this with the environment owner before using this guide to rebuild the pilot; see Appendix A, item A-3.

## 2.2 Comparison

| Attribute | Local development | Single-host production compose | On-prem Helm | PM2 on host (runbook) |
|---|---|---|---|---|
| Entry point | `docker compose -p civitasone --env-file infra/.env -f infra/docker-compose.yml up -d` | `./install.sh --mode compose` or manual `docker compose -f infra/docker-compose.prod.yml --env-file infra/.env up -d` | `helm upgrade --install civitasone infra/onprem/helm/civitasone ...` | `pm2 start ecosystem.config.js` |
| Application services | Run from source (`pnpm --filter ... dev`) | 65 containers: 31 API services, 31 CQRS workers, `queue-service`, `gateway-service`, `web` | Kubernetes Deployments (templates not supplied) | Processes declared in `ecosystem.config.js` (132 apps per runbook) |
| Infrastructure | Postgres 16 (alpine), PgBouncer 1.23.1-p2, Redis 7 (alpine), Meilisearch 1.11.3, Keycloak 24.0, LocalStack 3 | Postgres 16.4, PgBouncer 1.21.0, Redis 7.4, Keycloak 25.0, LocalStack 3.7 | External or chart-provided (not verifiable from supplied files) | External to PM2 |
| Queue / object store | LocalStack SQS, S3, Secrets Manager | LocalStack SQS and S3 (emulator, no persistence volume) | Not verifiable from supplied files | Per host configuration |
| Meilisearch (global search) | Yes | **Not in the compose file** | Chart reportedly ships it (per a comment in the dev compose); not verifiable here | Per host configuration |
| TLS | Not applicable | **None in the compose file**; terminate in front (Section 8.4) | Ingress TLS block present in values | External |
| High availability | None | None (single host, `restart: unless-stopped`) | `replicaCount: 2`, HPA 2 to 5, PDB (see caveat) | None built in |
| Intended use | Developer workstation | Evaluation, staging, small single-host deployments | Self-managed Kubernetes | Current staging-style host per runbook |
| Maturity | Supported | Primary packaged path; installer has defects (Section 4.9) | Exists, with caveats | Operational runbook exists |

## 2.3 Status of the Kubernetes / Helm path

The Helm path must be described as **on-prem / self-managed Kubernetes, with caveats**. It is not the primary production path.

- The chart is versioned `0.1.0` with `appVersion: "0.1.0"` (`Chart.yaml`).
- `values.production.yaml` sets `replicaCount: 2`, an ingress host (`civitasone.example.gov.in`, a placeholder), `ingress.tls.enabled: true` with `secretName: civitasone-tls`, resource requests and limits, `hpa`, `pdb` and `networkPolicy` blocks.
- The chart's `templates/` directory and base `values.yaml` were **not supplied**, so three known risks could not be confirmed here and must be checked before relying on them:
  1. **HPA / PDB key mismatch.** `values.production.yaml` uses the keys `hpa.enabled` and `pdb.enabled`. If the templates read differently named keys (for example `autoscaling.enabled` or `podDisruptionBudget.enabled`), these overrides are silently ignored and no HPA or PDB is rendered. Verify with the render check below.
  2. **NetworkPolicy and external database.** `networkPolicy.enabled: true` may render a policy that restricts egress to in-cluster destinations. If PostgreSQL is an external managed database, egress to it can be blocked. Verify the rendered policy's egress rules.
  3. **No secrets or database configuration in the production values file.** All DSNs and secrets must be supplied through a Kubernetes Secret or additional values; the supplied file does not define them.
- `install.sh --mode helm` only prints the command shown in Section 6.5. It does not call `configure_environment`, so it generates no configuration despite its message "This installer generated your configuration".

Render check to run before any Helm install:

```bash
helm template civitasone infra/onprem/helm/civitasone \
  -f infra/onprem/helm/civitasone/values.production.yaml \
  | grep -E '^kind: (HorizontalPodAutoscaler|PodDisruptionBudget|NetworkPolicy)'
```

If `HorizontalPodAutoscaler` or `PodDisruptionBudget` is absent from the output while `hpa.enabled` / `pdb.enabled` are `true`, the value keys do not match the templates.

## 2.4 AWS landing zone

The Terraform landing zone ships only in part (SQS, SNS and an RDS read replica are active; VPC, ALB, EKS and RDS primary are commented out, per the engagement brief). No supplied file contradicts or confirms this. Nothing in this guide depends on Terraform; there is no EKS deployment path to document.

## 2.5 Deployment topology (single-host production compose)

```mermaid
flowchart TB
    U["Browser / Mobile client"] -->|"HTTPS (terminated upstream)"| LB["Reverse proxy / load balancer<br/>(not part of compose)"]
    LB -->|":3000"| WEB["web<br/>Next.js"]
    LB -->|":8080"| GW["gateway-service<br/>:8080"]
    LB -.->|"OIDC redirects<br/>(Keycloak is NOT published by compose)"| KC

    subgraph HOST["Docker host - network civitasone (bridge)"]
        WEB -->|"CIVITASONE_API_BASE_URL<br/>http://gateway-service:8080"| GW
        GW --> SVC["31 API services<br/>ports 3001-3031, 4012<br/>+ queue-service :3030"]
        SVC --> WRK["31 CQRS workers<br/>(no healthchecks)"]
        SVC -->|"DB_VIA_PGBOUNCER=true"| PGB["pgbouncer 1.21.0<br/>:6432 transaction pool<br/>published on host :6432"]
        WRK --> PGB
        PGB --> PG[("postgres 16.4<br/>per-service databases<br/>volume pgdata")]
        SVC --> RD[("redis 7.4<br/>AOF, volume redisdata")]
        SVC -->|"QUEUE_DRIVER=sqs<br/>AWS_ENDPOINT_URL"| LS["localstack 3.7<br/>SQS + S3 emulation<br/>no data volume"]
        GW -->|"JWKS / RS256 validation<br/>KEYCLOAK_URL=http://keycloak:8080"| KC["keycloak 25.0<br/>HTTP, hostname-strict=false<br/>realm import on start"]
        KC --> PG
    end
```

Host-published ports in `docker-compose.prod.yml` (verified): `6432` (PgBouncer, all interfaces), `${GATEWAY_PORT:-8080}` to the gateway's 8080, and `${WEB_PORT:-3000}` to the web container's 3000. Postgres (5432), Redis (6379), LocalStack (4566) and Keycloak (8080) are **not** published to the host.

---

# 3. Prerequisites

## 3.1 Software versions (constants in `install.sh`)

| Component | Minimum | Source / behaviour |
|---|---|---|
| Docker Engine | `24.0.0` (`MIN_DOCKER_VERSION`) | Below minimum is a pre-flight FAIL |
| Docker Compose (v2 plugin, `docker compose`) | `2.20.0` (`MIN_COMPOSE_VERSION`) | Below minimum is a WARN only; absence of the plugin is a FAIL |
| Helm | `3.12.0` (`MIN_HELM_VERSION`) | Constant is defined but **never checked** by the script |
| Node.js | `20.0.0` (`MIN_NODE_VERSION`) | Constant is defined but **never checked**; yet the migration step runs `node scripts/dev/migrate-all.mjs` on the host |
| bash | 4 or later | Pre-flight FAIL if major version < 4 (macOS ships bash 3.2) |
| `curl`, `openssl`, `jq`, `git` | any | Each missing tool is a pre-flight FAIL |
| `psql` / `pg_isready` client | any | WARN only; used for validation |
| `kubectl` | n/a | Mentioned in the header comment; **never checked** |

Container image versions in the compose files (verified):

| Image | Dev compose | Prod compose |
|---|---|---|
| PostgreSQL | `postgres:16-alpine` | `postgres:16.4-bookworm` |
| PgBouncer | `edoburu/pgbouncer:v1.23.1-p2` | `edoburu/pgbouncer:1.21.0` |
| Redis | `redis:7-alpine` | `redis:7.4-bookworm` |
| Keycloak | `quay.io/keycloak/keycloak:24.0` | `quay.io/keycloak/keycloak:25.0` |
| LocalStack | `localstack/localstack:3` | `localstack/localstack:3.7` |
| Meilisearch | `getmeili/meilisearch:v1.11.3` | not present |

Developer workstation additionally needs Node.js 20+ and pnpm 9+ (`README.md`).

## 3.2 Operating system and hardware

| Item | Installer check | Threshold |
|---|---|---|
| OS | Reads `/etc/os-release` (or `sw_vers` on macOS) and always passes; no allow-list | None enforced |
| CPU architecture | `uname -m` | `x86_64`, `aarch64`, `arm64` pass; others FAIL |
| Memory (Linux only, from `/proc/meminfo`) | `MemTotal` | 8 GB or more PASS; 4 to 7 GB WARN; below 4 GB FAIL; check skipped when `/proc/meminfo` is absent |
| Free disk (uses `df -BG`, GNU syntax) | Free space at the repository directory | 50 GB or more PASS; 20 to 49 GB WARN; below 20 GB FAIL |

Practical notes:

- The pre-flight is effectively **Linux-only** (`df -BG`, `/proc/meminfo` and `ss` are GNU/Linux constructs). The earlier guide's tested platforms are Amazon Linux 2023 and Ubuntu 22.04; those are reasonable targets but are not enforced by the script.
- The installer's 4 GB / 8 GB figures are floors for the check, not a sizing recommendation. The full compose stack starts **70 containers** (5 infrastructure + 65 application). `docker compose build` itself advises at least 8 GB of memory allocated to Docker (installer failure message), and `localstack` alone is capped at `mem_limit: 3g` with `cpus: "2.0"`. As an engineering recommendation (not derived from the code), plan 16 GB RAM for evaluation and 32 GB or more for a staging or production host running all services, and 100 GB of disk to hold images, build cache and the `pgdata` volume.

## 3.3 Network ports

`install.sh` checks `REQUIRED_PORTS=(8080 3000 5432 6379 6432)` using `ss` / `netstat`. A busy port is a WARN only ("Will conflict").

| Port | Component | Published to host by prod compose | Notes |
|---|---|---|---|
| `8080` | Gateway (`GATEWAY_PORT`) | Yes | Public API entry point |
| `3000` | Web (`WEB_PORT`) | Yes | Public web entry point |
| `6432` | PgBouncer | Yes (all interfaces) | Restrict by host firewall; see Section 8.4 |
| `5432` | PostgreSQL | No | Checked by installer but not published by prod compose |
| `6379` | Redis | No | Checked by installer but not published by prod compose |
| `3001`-`3031`, `4012`, `3030` | Application services and `queue-service` | No | Container-internal only |
| `8180` | Keycloak (dev compose `KEYCLOAK_HOST_PORT`) | Dev compose only | The installer's final summary and validation probe `localhost:8180`, which the prod compose does not publish |

Dev compose host ports (verified): Postgres `${POSTGRES_HOST_PORT:-5435}`, PgBouncer `${PGBOUNCER_HOST_PORT:-6432}` (maps to container 5432), Redis `${REDIS_HOST_PORT:-6381}`, LocalStack `${LOCALSTACK_HOST_PORT:-4566}`, Meilisearch `127.0.0.1:${MEILISEARCH_HOST_PORT:-7700}`, Keycloak `${KEYCLOAK_HOST_PORT:-8180}`.

**Port 6432 conflicts if both the dev and prod compose files are run on the same host**, because both publish it.

## 3.4 Outbound connectivity

The pre-flight probes `https://registry-1.docker.io/` and `https://github.com` (WARN only). On an air-gapped or restricted network, pre-load all images and set `IMAGE_REGISTRY` to a private registry.

---

# 4. One-Command Installation (`install.sh`)

> **Read Section 4.9 before running the installer.** The two blocking defects found in the original review (D-1, D-2) are fixed in the current `install.sh`. The remaining open items (notably the Keycloak probe, D-4, and the API/worker image-tag collision, A-23) do not stop an install but affect verification. For the procedure, follow [`docs/INSTALLATION.md`](../INSTALLATION.md).

## 4.1 Invocation

Run from the repository root (the script changes directory to its own location).

```bash
./install.sh                          # interactive
./install.sh --config install.conf    # non-interactive; config file is sourced
./install.sh --dry-run                # no changes made
./install.sh --resume                 # continue after a failure
./install.sh --validate               # post-install validation + readiness score only
./install.sh --mode compose           # skip mode prompt (compose | helm | manual)
./install.sh --non-interactive        # accept defaults for all prompts
./install.sh --help
```

## 4.2 Flag reference

| Flag | Argument | Effect (verified in `parse_args` and `main`) |
|---|---|---|
| `--dry-run` | none | Sets `DRY_RUN=true`. Pre-flight still runs. Image build, infrastructure start, migrations, service start and post-install validation are each reported as SKIP. `configure_environment` is **not** skipped, so a dry run still writes `infra/.env` (see Section 4.9) |
| `--resume` | none | Loads `.install-state.json`; if absent, logs "No state file found" and starts fresh. See Section 4.6 |
| `--validate` | none | Runs `post_install_validate` then `compute_readiness_score`, then exits 0. Skips pre-flight and installation |
| `--config FILE` | path | Sets non-interactive mode; fails (`die`) if the path is empty or not a file. The file is **`source`d as shell code** after argument parsing |
| `--mode M` | `compose`, `helm`, `manual` | Pre-selects the mode; any other value is a `die` |
| `--non-interactive` | none | No prompts. Mode defaults to `compose` when none is given; ports and URLs use defaults |
| `--help`, `-h` | none | Prints usage and exits 0 before changing directory |
| (unknown) | any | `die "Unknown argument"` |

Security notes on `--config`: the file is executed in the installer's shell, so it must be treated as trusted code. Also, the interactive prompts and defaults live in `configure_environment` as local variables (`gateway_port`, `web_port`, `cors_origin`, `api_base`); a sourced config file therefore **cannot change the ports, CORS origin or public API URL**. It can only set shell variables such as `MODE` (it is sourced after `--mode` is parsed and would override it). To change those values, edit `infra/.env` after generation (Section 5) or answer the interactive prompts.

## 4.3 Deployment modes inside the installer

| Mode | Menu option | Behaviour |
|---|---|---|
| `compose` | 1) Docker Compose | Full automated install (Section 4.4) |
| `helm` | 2) Kubernetes/Helm | Prints a `helm upgrade --install` command and refers to `infra/DEPLOY.md` section B; **does nothing else** |
| `manual` | 3) Manual | Runs `configure_environment` only (writes `infra/.env`) and prints guidance |

## 4.4 Phase flow

> **Procedure lives elsewhere.** The numbered, flag-by-flag walkthrough of a compose install is [`docs/INSTALLATION.md`](../INSTALLATION.md) section 4. This section keeps only the control-flow design: how `main` sequences phases and how `run_step` checkpoints them.

`main` (`install.sh:1225-1330`) runs: parse arguments, optional `--validate` short-circuit, optional `--config` source, pre-flight, mode selection, mode-specific steps, summary. Compose steps run through `run_step` (`install.sh:148-165`), which skips a step on `--resume` only if it is recorded complete for the same mode.

```mermaid
flowchart TD
    A["parse_args<br/>--dry-run --resume --validate --config --mode --non-interactive"] --> L{"--resume?"}
    L -- yes --> LS["load_state<br/>(mode + completed steps)"]
    L -- no --> B
    LS --> B{"--validate?"}
    B -- yes --> V["post_install_validate<br/>compute_readiness_score<br/>exit 0"]
    B -- no --> C["source --config file (if given)<br/>TOTAL_STEPS=9"]
    C --> P["Pre-flight (skipped if 'preflight' recorded complete)<br/>os, deps, ports, network"]
    P --> PF{"any FAIL?"}
    PF -- yes --> X1["save_state, exit 1"]
    PF -- no --> M["select_mode<br/>(no-op if --mode or restored from state)"]
    M --> MODE{"MODE"}
    MODE -- helm --> HP["preflight_helm, then print helm command<br/>(no config generated)"]
    MODE -- manual --> E0["run_step configure_environment<br/>print guidance"]
    MODE -- compose --> S1["run_step configure_environment<br/>writes infra/.env, chmod 600"]
    S1 --> S2["run_step compose_validate"]
    S2 --> S3["run_step compose_pull_or_build"]
    S3 --> S4["run_step compose_start_infra"]
    S4 --> S5["run_step compose_run_migrations<br/>(bootstrap SQL, role check,<br/>assert_own_postgres, migrate-all)"]
    S5 --> S6["run_step compose_start_services"]
    S6 --> S7["post_install_validate (not checkpointed)"]
    S7 --> S8["compute_readiness_score (not checkpointed)"]
    HP --> Z
    E0 --> Z
    S8 --> Z["print_summary, save_state<br/>delete state file if FAIL = 0"]
    S2 -. "failure: die" .-> R["state saved<br/>re-run with --resume"]
    S3 -. "failure: die" .-> R
    S4 -. "failure: die" .-> R
    S5 -. "failure: die" .-> R
    S6 -. "failure: die" .-> R
```

Step counting: `STEP` is incremented by each step function; `TOTAL_STEPS` is hard-coded to `9` (`install.sh:1262`) while the compose path shows 8 numbered steps (6 `run_step` steps plus validation and score), so the "Step n/9" banner never reaches 9. Cosmetic.

| Phase | Where | Design note | Detail |
|---|---|---|---|
| Pre-flight | `preflight_os` `:266`, `preflight_deps` `:315`, `preflight_ports` `:407`, `preflight_network` `:422` | FAIL aborts with state saved (`:1266-1281`); ports and network only WARN. Required ports are `REQUIRED_PORTS=(8080 3000 5432 6379 6432)` (`:49`). `preflight_helm` `:393` runs only in helm mode (`:1288-1291`) | INSTALLATION.md section 2 |
| Mode selection | `select_mode` `:443` | Non-interactive default is `compose` | INSTALLATION.md section 1 |
| Configure | `configure_environment` `:478-598` | Never regenerates `infra/.env` when it exists and `--resume` is set (`:484`) | Section 4.5 below |
| Validate | `compose_validate` `:600` | `config -q`; failure calls `die`. In dry-run with no `infra/.env` it is SKIPped (`:603`) | INSTALLATION.md section 4 |
| Build | `compose_pull_or_build` `:617` | Enumerates build targets from `docker compose config --format json` and builds only missing images; parallelism capped by `COMPOSE_PARALLEL_LIMIT` (default 6, `:656`) | INSTALLATION.md section 4 |
| Infra | `compose_start_infra` `:667` | Starts `postgres pgbouncer redis localstack keycloak`; waits up to 120 s for at least 4 healthy; timeout is a WARN | INSTALLATION.md section 4 |
| Bootstrap and migrate | `compose_run_migrations` `:713` | See below | INSTALLATION.md section 4 |
| Services | `compose_start_services` `:787` | Expected count derived from `docker compose config --services` (`:798`); target is 90% of it (`:812`); waits up to 180 s; shortfall is a WARN | INSTALLATION.md section 4 |
| Validate and score | `post_install_validate` `:839`, `compute_readiness_score` `:917` | Run on every compose install, outside `run_step` | Sections 4.7 and 9.1 |

Design points of `compose_run_migrations` worth keeping in this guide (the "why", not the steps):

- The compose file mounts only `bootstrap.generated.sql` into Postgres as `01-bootstrap.sql` (`infra/docker-compose.prod.yml:63`). Roles and databases for the remaining services come from four extra idempotent SQL files streamed in over stdin, in the order CI applies them (`install.sh:732-751`).
- A missing bootstrap file, or any `<svc>_svc` role named in the generated DSNs that does not exist afterwards, is a FAIL and `die` (`install.sh:752-767`). This is what makes the generated DSNs trustworthy.
- `assert_own_postgres` (`install.sh:230-243`, called at `:771`) refuses to run migrations unless the target Postgres container belongs to this installer's compose project. Combined with `export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-civitasone-install}"` (`:221`) and `CIVITAS_PSQL_REQUIRE_MODE=1` (`:224`), the installer cannot reach an unrelated Postgres (for example a live pilot's `civitasone-postgres`) on a shared host.
- Migrations run on the host as `node scripts/dev/migrate-all.mjs`, but with `CIVITAS_PSQL_MODE=compose` the script invokes `docker compose ... exec -T postgres psql` (`scripts/dev/psql-exec.mjs:40`), so the host needs Node and Docker but no direct route to Postgres port 5432 (the prod compose does not publish it). `migrate-all.mjs` lists 66 service/database pairs.

Compose project name: the installer exports `COMPOSE_PROJECT_NAME`, default `civitasone-install` (`install.sh:221`). Earlier text in this guide saying the project name is `infra` was wrong for the current installer. Manual `docker compose` commands against an installer-created stack must either export the same variable or pass `-p civitasone-install`.

## 4.5 Secret generation

`configure_environment` (`install.sh:478-598`) writes `infra/.env` (`chmod 600`, `:593`). Secret values are never echoed.

| Variable | Generation |
|---|---|
| `POSTGRES_PASSWORD` | `generate_password 32` (`:204-208`): `openssl rand -base64 48`, strip `/` and `+`, first 32 characters |
| `KEYCLOAK_ADMIN_PASSWORD` | `generate_password 24` |
| `INTERNAL_SERVICE_SECRET`, `DEVICE_TRUST_SECRET`, `CANDIDATE_JWT_SECRET` | `generate_secret 48` (`:199-202`): `openssl rand -base64 N`, strip `/ + =`, first 48 characters. `CANDIDATE_JWT_SECRET` is generated at `:531` |
| `MFA_ENC_KEY`, `PII_ENC_KEY`, `CITIZEN_PII_KEY`, `CRM_PII_KEY` | `generate_secret 32` |
| `DATABASE_URL_<SVC>` (31 lines) | Derived from the `DATABASE_URL_*` names found in `infra/docker-compose.prod.yml` (`:536`), so the list cannot drift. Each is `postgres://<svc>_svc:<svc>_dev_pw@postgres:5432/civitas_<svc>` (`:535`) |
| Fixed values | `IMAGE_REGISTRY=civitasone`, `IMAGE_TAG=latest`, `POSTGRES_USER=civitasone`, `POSTGRES_DB=civitasone`, `KEYCLOAK_ADMIN=admin`, `KEYCLOAK_REALM=civitasone`, `AWS_DEFAULT_REGION=ap-south-1`, `AWS_ACCESS_KEY_ID=test`, `AWS_SECRET_ACCESS_KEY=test`, `AWS_S3_BUCKET=civitasone` |
| Prompted (interactive, not in dry-run) | `GATEWAY_PORT` (8080), `WEB_PORT` (3000), `NEXT_PUBLIC_API_BASE_URL` (default `http://localhost:8080`), `CORS_ORIGIN` (default `http://localhost:3000`) (`:508-521`) |

Consequences worth stating:

- **The generated file is now sufficient for `docker-compose.prod.yml`** (the earlier defect D-2 is fixed). The 31 DSN suffixes are listed in Section 5.2.
- **The per-service passwords are not secret.** They are the bootstrap defaults `<svc>_dev_pw`, so anyone who can read the repository can derive them. The installer says so at the end (`install.sh:1161`). Rotate them (`ALTER ROLE ... PASSWORD`) and update `infra/.env` before any real use.
- **The AWS keys are placeholders** (`test`/`test`) for LocalStack. They are generated by design and reduce the readiness score (Section 4.7).

## 4.6 Resume-on-failure and state file

> Operator-facing instructions are in [`docs/INSTALLATION.md`](../INSTALLATION.md) section 7. This section records the model.

State file `.install-state.json` in the repository root (`install.sh:25`); log files `.install-log/install-<YYYYMMDD-HHMMSS>.log` (`:24`, each line `ISO-8601 [LEVEL] message`). `save_state` (`:167-181`) writes `mode`, `step`, `completed`, `timestamp`, `pass`, `fail`, `warn`. It is a no-op under `--dry-run` (`:168`).

Resume is a **true per-step checkpoint**:

- `run_step` (`:148-165`) records `<mode>:<step>` in `completed` only when the step finished with no new FAIL and no new WARN, and never in dry-run. A step that warned is therefore retried on resume.
- On `--resume`, a step recorded complete **for the same mode** is skipped and `STEP` is still incremented so numbering is stable (`:152-156`). `configure_environment` re-runs anyway if `infra/.env` is missing (`:152-153`).
- Pre-flight is recorded under the key `preflight` (no mode prefix) and skipped on resume (`:1265`).
- `post_install_validate` and `compute_readiness_score` are not checkpointed and always run.
- State is saved on any `die` (`:131`), on pre-flight failure (`:1275`), after each clean step (`:163`) and at the end (`:1324`). The file is deleted only when the run ends with zero FAIL (`:1327-1328`).
- If you omit `--resume` on a second attempt, `configure_environment` regenerates `infra/.env` (`:484` only returns early when both the file exists and `--resume` is set), breaking an already-initialised Postgres volume whose password was set from the old file.

## 4.7 Readiness scoring

`compute_readiness_score` (`install.sh:917-1124`) awards points across 20 checks. It is a **file-presence and configuration heuristic**, not a runtime assessment. Maximum is 100 and is reachable.

| Category (max points) | Checks (5 points each unless stated) |
|---|---|
| Security (25) | `JWT_ALGORITHM` RS256 in `infra/.env` or prod compose (present in the compose x-anchor, `infra/docker-compose.prod.yml:37`); no `CHANGE_ME`/`your-secret-here` **and** no placeholder AWS keys (`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` equal to `test`, `changeme` or empty) in `infra/.env`; `INTERNAL_SERVICE_SECRET` length at least 32; `PII_ENC_KEY` at least 16 chars; `USER node` in `Dockerfile` or `runAsNonRoot: true` in the Helm deployment template |
| Reliability (20) | Postgres `pg_isready`; Redis ping; `healthcheck:` present in prod compose; `pgbouncer` present in prod compose |
| Observability (15) | `pino` under `packages/observability/`; `/health` or `/ready` in `Dockerfile`; `/metrics` in `services/gateway-service/src/response-metrics.ts` |
| Backup and DR (15) | `scripts/ops/backup-databases.sh`; `scripts/ops/restore-drill.sh`; `.github/workflows/dr-drill.yml` (all three exist in the repo) |
| Performance (10) | `cache.getOrLoad` or `REDIS_URL` found under `services/`; `rate-limit`/`rateLimit` in `services/gateway-service/src/app.ts` |
| Documentation (10) | `infra/DEPLOY.md`; at least 5 files under `docs/runbooks/` |
| Operational hygiene (5) | `NODE_ENV` production in `infra/.env` or prod compose (1 point); `CORS_ORIGIN` **and** `NEXT_PUBLIC_API_BASE_URL` both start with `https://` (2 points, `:1092`); `infra/.env` or `.env.local` in `.gitignore` (2 points) |

Verdict thresholds (`:1109-1118`): **85 or more** "READY FOR PRODUCTION"; **60 to 84** "NEEDS ATTENTION"; **below 60** "NOT PRODUCTION READY".

Status of the earlier scoring defects:

- The Redis caching check can now pass (it is a plain `grep -rqE` over `services/`, `:1051`). The "practical maximum 95" claim is obsolete.
- Many checks still read repository files (`Dockerfile`, `packages/observability/`, `services/gateway-service/...`, `docs/runbooks/`). On a deployment host without the source tree those score zero.
- A score of 85 or more still does not imply real security: it is reachable with LocalStack in place of AWS and default `<svc>_dev_pw` database passwords. A default generated `.env` scores lower because of the AWS `test` keys and `http://` URLs. Treat it as hygiene only.

## 4.8 Typical outputs

`print_summary` (`install.sh:1126-1175`) prints access points (web `http://localhost:<WEB_PORT>`, gateway `http://localhost:<GATEWAY_PORT>`, health `.../health`, and "Keycloak Admin" `http://localhost:8180`, see D-4), the Passed/Warnings/Failed/Skipped counters, next steps, management commands, and the reminder to rotate the `<svc>_dev_pw` passwords (`:1161`). It ends with one of three verdict lines depending on `FAIL` and `WARN`.

```bash
# the installer uses its own compose project; export it (or pass -p) so these target the installer's stack
export COMPOSE_PROJECT_NAME=civitasone-install
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env ps
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env logs -f
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env down
./scripts/ops/validate-install.sh        # referenced by the summary (:1156); exists in the repo
```

## 4.9 Installer defects: status as of `install.sh` 1332 lines

The original defect list (D-1 to D-7) was compiled by reading the 1106-line script. Re-checked against the current 1332-line script on 2026-12-02. The full installer was **not executed** in this refresh; statuses come from reading the code.

| ID | Original defect | Status | Evidence in current `install.sh` |
|---|---|---|---|
| D-1 | `set -e` plus post-increment counters (`((X++))`) kills the script at the first `check` | **Fixed** | `check` uses `PASS=$((PASS + 1))` etc. (`:109-122`); `STEP=$((STEP + 1))` in every step function |
| D-2 | Generated `infra/.env` lacked the 31 `DATABASE_URL_*` and `CANDIDATE_JWT_SECRET` | **Fixed** | `:531-537` generate both; DSN list derived from the compose file |
| D-3 | `--dry-run` wrote `infra/.env` | **Fixed** | `:538-541` SKIP before the write; `save_state` returns early in dry-run (`:168`); interactive prompts are also skipped (`:508`) |
| D-4 | Keycloak readiness probe and printed URL use `localhost:8180` (fallback `8080`) | **Still open** | Probe at `:898-899`, printed URL at `:1140`. The prod compose does not publish Keycloak (the only `ports:` entries are PgBouncer 6432, gateway and web: `infra/docker-compose.prod.yml:129`, `:1298`, `:1324`), and `8080` is the gateway. Port 8180 exists only in the dev compose. Check Keycloak via `docker compose ... exec keycloak ...` or a reverse-proxy route |
| D-5 | Host migration step needs Node and a route to Postgres; `MIN_NODE_VERSION` unused | **Fixed** | Node is now checked in `preflight_deps` (`:373-379`, FAIL below 20.0.0). Migrations run with `CIVITAS_PSQL_MODE=compose` (`:777`), which execs `psql` inside the compose Postgres container (`scripts/dev/psql-exec.mjs:40`), so no host route to 5432 is needed. Caveat: `package.json` declares `engines.node` `>=22.0.0` but the installer only enforces 20.0.0 (`:48`); use Node 22 or newer |
| D-6 | Container-count thresholds stale (30 containers, 4 infra) | **Fixed for services, unchanged for infra** | Expected count comes from `docker compose config --services` and the target is 90% of it (`:798-812`). With 70 compose services the target is 63, so up to 7 containers can still be down and reported as success. The infra wait still uses a fixed `>= 4` healthy (`:695`) with a WARN on timeout |
| D-7 | Stale "33 services" / "~35 containers" text | **Not found** | `grep "33 services\|~35" install.sh README.md` finds nothing in the current tree. Not an installer defect |

New observations from this pass:

| ID | Observation | Evidence |
|---|---|---|
| D-8 | `--mode helm` still prints "This installer generated your configuration" although it generates nothing | `install.sh:1307`; helm mode only runs `preflight_helm` and prints the command (`:1304-1313`) |
| D-9 | `TOTAL_STEPS` is hard-coded to 9; compose path shows 8 | `install.sh:1262` |
| D-10 | `--config FILE` is `source`d after argument parsing, so it runs as shell code and can override `MODE`; it cannot set ports, CORS origin or the public API URL because those are locals of `configure_environment` (`:503-506`) | `install.sh:1256-1259`, `:487-490` |

---

# 5. Configuration Reference

## 5.1 Where configuration lives

| File | Used by | Notes |
|---|---|---|
| `infra/.env` | `install.sh`; `docker compose --env-file infra/.env` (prod and dev compose) | Generated by installer; contains secrets; `chmod 600` |
| `.env.local` (copy of `.env.example`) | PM2 / local tooling per `.env.example` header | `.env.example` says "Copy to `.env.local`" |
| Kubernetes Secret / Helm values | Helm path | Not defined in the supplied production values file |

Do not mix the two compose files with the same env file without checking variable names: the **dev** compose requires `POSTGRES_ADMIN_PASSWORD`, `KC_DB_PASSWORD` and `KC_ADMIN_PASSWORD`; the **prod** compose requires `POSTGRES_USER`, `POSTGRES_PASSWORD`, `KEYCLOAK_ADMIN` and `KEYCLOAK_ADMIN_PASSWORD`.

## 5.2 Variables required by `docker-compose.prod.yml` (compose refuses to start if unset)

Re-derived 2026-12-02 from `infra/docker-compose.prod.yml` (`${VAR:?}` entries) and `install.sh:478-598`. `./install.sh` now sets **every** variable below; the "Set by installer?" column is kept for people writing `infra/.env` by hand.

| Variable | Purpose | Set by installer? |
|---|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD` | Cluster superuser; also used by PgBouncer and Keycloak's DB connection | Yes |
| `INTERNAL_SERVICE_SECRET`, `DEVICE_TRUST_SECRET` | Service-to-service authentication; device-trust header signing | Yes |
| `MFA_ENC_KEY` | Identity MFA secret encryption | Yes |
| `PII_ENC_KEY` | PII encryption (HRMS and others) | Yes |
| `CITIZEN_PII_KEY`, `CRM_PII_KEY` | Citizen and CRM PII encryption | Yes (`install.sh:498-499`) |
| `KEYCLOAK_ADMIN`, `KEYCLOAK_ADMIN_PASSWORD` | Keycloak bootstrap admin | Yes |
| `CANDIDATE_JWT_SECRET` | HRMS public careers-portal candidate tokens (API process only; `docker-compose.prod.yml:571`) | Yes (`install.sh:531`) |
| `DATABASE_URL_<SVC>` for the 31 services below | Per-service least-privilege DSN | Yes (`install.sh:532-537`) |

The 31 `DATABASE_URL_` suffixes (`grep -o 'DATABASE_URL_[A-Z0-9_]*' infra/docker-compose.prod.yml | sort -u | wc -l` = 31): `ADMIN`, `ANALYTICS`, `ASSET`, `AUDIT`, `BILLING`, `CITIZEN`, `CONTRACT`, `CRM`, `ESTAB`, `FINANCE`, `GRANT`, `HELPDESK`, `HRMS`, `IDENTITY`, `INSTALL`, `INVENTORY`, `KNOWLEDGE`, `LEGAL`, `LOCATION`, `NOTIFICATION`, `PAYROLL`, `PLUGIN`, `POLICY`, `PROCUREMENT`, `PROJECT`, `REPORT`, `STOCK`, `TELEPHONY`, `TENANT`, `THEME`, `WORKFLOW`. These are the compose file's application services; the platform has 66 databases in total (Section 6.6), so 35 databases have no service in this compose file.

**DSN host.** The installer generates DSNs that go **directly to `postgres:5432`**, not through PgBouncer (`install.sh:524-535`: "pgbouncer authenticates only the cluster user, so per-service roles must bypass it"). The earlier statement in this guide that each DSN must route through PgBouncer on `6432` does not match the installer. Pattern as generated:

```text
DATABASE_URL_IDENTITY=postgres://identity_svc:<svc>_dev_pw@postgres:5432/civitas_identity
```

The roles and databases are created by `infra/db/bootstrap/bootstrap.generated.sql` (mounted into Postgres as `01-bootstrap.sql`, `docker-compose.prod.yml:63`) plus the four extra files the installer applies (`install.sh:738-751`). The `<svc>_dev_pw` passwords are the bootstrap defaults and must be rotated before real use.

## 5.3 Configuration by group (`.env.example` and compose)

### Database and connection pooling

| Key | Purpose | Example / default |
|---|---|---|
| `DATABASE_URL` | Fallback DSN for tooling and for any service lacking a per-service variable (PM2 path) | `postgresql://civitasone:CHANGE_ME@localhost:5432/civitasone` |
| `DATABASE_URL_<SVC>` | Per-service DSN; takes precedence; required in production | `postgresql://identity_svc:CHANGE_ME@pgbouncer:6432/civitas_identity` (template example; the installer generates `postgres://<svc>_svc:<svc>_dev_pw@postgres:5432/civitas_<svc>`, `install.sh:535`) |
| `DB_VIA_PGBOUNCER` | Disables prepared statements and caps pool when pooling through PgBouncer | `true` (set fleet-wide in prod compose) |
| `DB_POOL_MAX` | Per-process pool cap | `5` |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Prod compose Postgres superuser and default database | `civitasone` / generated / `civitasone` |
| `POSTGRES_ADMIN_USER` / `POSTGRES_ADMIN_PASSWORD` | **Dev** compose superuser | default user `civitas_admin`; password required |
| `PROVISIONING_RUNNER_DSN` | Privileged DSN with CREATE DATABASE, used only by install-service for silo-tenant provisioning; must be distinct from service DSNs | commented in template |
| `PROVISIONING_POLL_INTERVAL_MS`, `PROVISIONING_STALE_MS` | Poll cadence and stale-attempt reclaim | `30000`, `600000` |

PgBouncer (prod compose): `POOL_MODE=transaction`, `MAX_CLIENT_CONN=500`, `DEFAULT_POOL_SIZE=20`, `AUTH_TYPE=md5`, `DB_NAME=*`, listening `6432`. The prod compose does not tune Postgres `max_connections` (the template comment cites 200, which the **dev** compose sets explicitly).

### Redis

| Key | Purpose | Default |
|---|---|---|
| `REDIS_URL` | Cache and rate-limit store | `redis://localhost:6379` (template); `redis://redis:6379` (compose, fleet-wide) |
| `REDIS_HOST_PORT` | Dev compose host port | `6381` |

### Keycloak and authentication

| Key | Purpose | Default |
|---|---|---|
| `KEYCLOAK_URL` | Internal issuer base for services | `http://localhost:8080` (template); `http://keycloak:8080` (compose) |
| `KEYCLOAK_REALM` | Realm name | `civitasone` |
| `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_CLIENT_SECRET` | Backend client | `civitasone-backend`, `CHANGE_ME` |
| `KEYCLOAK_ADMIN`, `KEYCLOAK_ADMIN_PASSWORD` | Prod compose bootstrap admin | `admin`, generated |
| `KC_ADMIN_USER` / `KC_ADMIN_PASSWORD` / `KC_DB_USER` / `KC_DB_PASSWORD` | **Dev** compose Keycloak admin and DB credentials | passwords required |
| `JWT_ALGORITHM` | Token algorithm | `RS256` (fleet-wide in prod compose) |
| `JWT_SECRET`, `JWT_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN` | Symmetric secret and lifetimes in the template | `CHANGE_ME_MINIMUM_32_CHARS`, `15m`, `7d` |
| `CANDIDATE_JWT_SECRET` | Careers-portal candidate tokens | required in prod compose |
| `DEVICE_TRUST_SECRET`, `INTERNAL_SERVICE_SECRET` | Platform secrets | generated |

`JWT_SECRET` is not set by the prod compose. The template notes that in production the analytics embed-token route requires `JWT_SECRET` and fails closed (HTTP 500 `CONFIG_MISSING`) if it is absent; add it for any deployment that uses analytics dashboard embeds.

### Queue, object storage and messaging

| Key | Purpose | Default |
|---|---|---|
| `QUEUE_DRIVER` | `memory` (tests), `sqs`, `rabbitmq` | `sqs` |
| `AWS_ENDPOINT_URL` | SQS / S3 endpoint | `http://localhost:4566` (template); `http://localstack:4566` (compose) |
| `AWS_DEFAULT_REGION` | Region | `ap-south-1` |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Credentials | `test` / `test` (LocalStack placeholders) |
| `AWS_S3_BUCKET` | Object bucket | `civitasone` |
| `RABBITMQ_URL`, `RABBITMQ_PREFETCH`, `RABBITMQ_MAX_RETRIES` | RabbitMQ driver (on-prem) | commented in template |
| `SQS_VISIBILITY_TIMEOUT` | Referenced by earlier guide; not present in the supplied files | not verified |

SNS is not referenced by the compose files or the template (the Terraform SNS resource is outside the supplied files).

### Search

| Key | Purpose | Default |
|---|---|---|
| `SEARCH_ENGINE` | `meilisearch` or `opensearch` | `meilisearch` |
| `MEILISEARCH_HOST`, `MEILISEARCH_API_KEY` | Meilisearch endpoint and master key (at least 16 bytes for shared hosts) | `http://localhost:7700`, `CHANGE_ME` |
| `OPENSEARCH_NODE`, `OPENSEARCH_USERNAME`, `OPENSEARCH_PASSWORD` | OpenSearch option | `https://localhost:9200`, `admin`, `CHANGE_ME` |
| `MEILI_ENV` | Dev compose Meilisearch mode | `development` |

The prod compose neither runs Meilisearch nor sets `SEARCH_ENGINE` / `MEILISEARCH_HOST`; per a comment in the dev compose, the gateway's search route then returns `503 SEARCH_UNAVAILABLE`. Deploy Meilisearch (or OpenSearch) and add the variables to the services before go-live (see Section 8.5).

### Service URLs, ports and networking

| Key | Purpose | Default |
|---|---|---|
| `GATEWAY_PORT` | Host port for the gateway | `8080` |
| `WEB_PORT` | Host port for the web app | `3000` |
| `NEXT_PUBLIC_API_BASE_URL` | Browser-visible API base URL; baked into the web image at build time (build arg) | `http://localhost:8080` |
| `CIVITASONE_API_BASE_URL` | Server-side web to gateway URL | `http://gateway-service:8080` (compose) |
| `CORS_ORIGIN` | Comma-separated allowed origins for the gateway | `http://localhost:3000` (compose default); template example `https://app.civitasone.gov.in,https://admin.civitasone.gov.in` |
| `TRUSTED_PROXY_HOPS` | Trusted reverse-proxy hops for `x-forwarded-for` | template `1`; **not set in prod compose** (code default `0`) |
| `<SVC>_SERVICE_PORT` (e.g. `IDENTITY_SERVICE_PORT=3001`) | Per-service port, for PM2 path | `3001`-`3018` listed; `QUEUE_SERVICE_PORT=3000` in template vs `3030` in compose |
| `IMAGE_REGISTRY`, `IMAGE_TAG` | Image naming | `civitasone`, `latest` |
| `BIND_HOST`, `PORT`, `HOST` | Set by compose per service | `0.0.0.0` |

Fleet-wide settings injected by the prod compose (`x-svc-env`): `NODE_ENV=production`, `DEPLOY_ENV=production`, `QUEUE_DRIVER=sqs`, `DB_VIA_PGBOUNCER=true`, `JWT_ALGORITHM=RS256`.

Image tags: the compose files default to `IMAGE_TAG=latest`. Pin an explicit tag or digest in production so that upgrades and rollbacks are reproducible (Section 10).

### Feature flags and tuning

| Key | Purpose | Default |
|---|---|---|
| `CRM_PUBLIC_CAPTURE_TENANT_MAX_PER_MINUTE` | Per-tenant public lead-capture ceiling | `600` |
| `WORKS_CONTRACTOR_RATING_COOLDOWN_DAYS` | Cooling-off days before an officer re-rates the same contractor | unset (no cooldown) |
| `ALLOW_DEV_OTP_ECHO` | Echo careers-portal OTP in the response. **Local/E2E only; never in staging, UAT or production** | unset (ignored when `NODE_ENV=production`) |
| `ANALYTICS_EMBED_DEV_SECRET` | Dev/test-only embed signing fallback | unset |
| `LOG_LEVEL`, `OTEL_SERVICE_NAME` | Observability | `info`, `civitasone` |

### Secrets summary

| Secret | Min. length / rule | Notes |
|---|---|---|
| `PII_ENC_KEY` | 16 or more characters; service refuses to start otherwise | Optional rotation controls: `PII_KEY_ID` (default `k1`), `PII_ENC_SALT`, `PII_ENC_KEYRING` (JSON map of retired key IDs). Rotate through the keyring, not by replacing the key |
| `INTERNAL_SERVICE_SECRET`, `DEVICE_TRUST_SECRET` | Installer generates 48 characters | Installer's score check requires at least 32 |
| `MFA_ENC_KEY`, `CITIZEN_PII_KEY`, `CRM_PII_KEY` | Installer generates 32 characters | Losing a PII/MFA key makes existing ciphertext unreadable; back up with the secret store |
| Additional secrets named by the runbook (PM2 path) | n/a | `VISITOR_TENANT_SIGNING_KEY_PEM`, `ID_CARD_QR_SECRET`, `COURT_PII_KEY`, `MEETING_PII_KEY`, `VISITOR_PII_KEY`, `PROCUREMENT_PII_KEY`, `FINANCE_PII_KEY`, and eleven `*_SCANNER_DATABASE_URL` variables. These belong to services that are **not in the prod compose file** (Section 6.6) |

---

# 6. Manual / Step-by-Step Installation

## 6.1 Local development

```bash
git clone https://github.com/dbn1972/civitasone-suite.git
cd civitasone-suite
pnpm install

# infrastructure only
docker compose -p civitasone --env-file infra/.env -f infra/docker-compose.yml up -d

pnpm --filter @civitasone/web dev                 # web on :3000
pnpm --filter @civitasone/finance-service dev     # a single service
```

Before the first start, create `infra/.env` containing at least `POSTGRES_ADMIN_PASSWORD`, `KC_DB_PASSWORD` and `KC_ADMIN_PASSWORD` (the dev compose uses `:?` on these). Be aware of two environment-specific values hard-coded in the dev compose Keycloak service: `KC_HOSTNAME: civitasone.65-2-205-201.nip.io` and `KC_HTTP_RELATIVE_PATH: /auth`. Edit these for your own host; with the relative path, the realm issuer is `http://localhost:8180/auth/realms/civitasone` (note the `/auth` prefix, which the prod compose does **not** use).

`README.md` lists the dev gateway as `http://localhost:4000`; the compose files use `8080`. Verify the actual port in the service's configuration.

## 6.2 Single-host production compose: prerequisites on the host

1. Install Docker Engine 24 or later with the Compose v2 plugin; confirm with `docker version` and `docker compose version`.
2. Check out the repository and the exact release to deploy (Section 10.1).
3. Ensure these files exist (all are mounted by the compose file; the paths are relative to `infra/`): `db/bootstrap/bootstrap.generated.sql`, `db/bootstrap/keycloak_bootstrap.sql`, `db/03-pg-stat-statements.sql`, `keycloak/civitasone-realm.json`, and the `localstack-init/` directory. These were **not supplied**; if `bootstrap.generated.sql` is generated by a script, run that generator first (the generating command was not identified in the supplied files).
4. Open firewall ports 8080 and 3000 to the reverse proxy only; block 6432 from untrusted networks.

## 6.3 Create the environment file

**Preferred:** let the installer write it. `./install.sh --mode manual` runs only `configure_environment` and stops (`install.sh:1313-1320`), producing the same `infra/.env` as the compose path with all secrets and all 31 DSNs (see Sections 4.5 and 5.2). Edit ports, `CORS_ORIGIN` and `NEXT_PUBLIC_API_BASE_URL` afterwards.

**By hand** (when you cannot run the installer), create `infra/.env` with exactly the variables the installer writes:

```bash
umask 077
cat > infra/.env <<'EOF'
IMAGE_REGISTRY=civitasone
IMAGE_TAG=<pinned-release-tag>
POSTGRES_USER=civitasone
POSTGRES_PASSWORD=<generated-32>
POSTGRES_DB=civitasone
INTERNAL_SERVICE_SECRET=<generated-48>
DEVICE_TRUST_SECRET=<generated-48>
CANDIDATE_JWT_SECRET=<generated-48>
MFA_ENC_KEY=<generated-32>
PII_ENC_KEY=<generated-32>
CITIZEN_PII_KEY=<generated-32>
CRM_PII_KEY=<generated-32>
KEYCLOAK_ADMIN=admin
KEYCLOAK_ADMIN_PASSWORD=<generated-24>
KEYCLOAK_REALM=civitasone
AWS_DEFAULT_REGION=ap-south-1
AWS_ACCESS_KEY_ID=<real key, or test for LocalStack only>
AWS_SECRET_ACCESS_KEY=<real secret, or test for LocalStack only>
AWS_S3_BUCKET=civitasone
GATEWAY_PORT=8080
WEB_PORT=3000
CORS_ORIGIN=https://<public-web-host>
NEXT_PUBLIC_API_BASE_URL=https://<public-api-host>
# 31 per-service DSNs, one per suffix listed in Section 5.2 (installer convention: direct to postgres:5432)
DATABASE_URL_IDENTITY=postgres://identity_svc:<pw>@postgres:5432/civitas_identity
# ... DATABASE_URL_TENANT, _POLICY, _AUDIT, and so on
EOF
chmod 600 infra/.env
```

Generate values the way the installer does: `generate_secret N` is `openssl rand -base64 N | tr -d '/+=' | head -c N` (`install.sh:199-202`); `generate_password N` is `openssl rand -base64 48 | tr -d '/+' | head -c N` (`:204-208`).

If you write the file by hand and later run `./install.sh --resume`, the installer keeps your file (`install.sh:484`); without `--resume` it overwrites it. Hand-written DSN passwords must match whatever the bootstrap SQL assigns to each role (the installer verifies roles exist, not passwords: `install.sh:753-767`).

Remember that `NEXT_PUBLIC_API_BASE_URL` is a **build argument** for the web image: changing it requires rebuilding `web`.

## 6.4 Validate, build, start

```bash
C="docker compose -f infra/docker-compose.prod.yml --env-file infra/.env"

$C config -q                                   # fails if any ${VAR:?} is unset

$C build                                       # first build: 5-15 min per installer message

$C up -d postgres pgbouncer redis localstack keycloak
$C ps                                          # wait until the five report healthy

# database bootstrap and migrations: Section 7

$C up -d                                       # application services, workers, queue, gateway, web
$C ps
```

Start-up ordering is enforced by compose: every API service and worker depends on healthy `postgres`, `pgbouncer`, `redis` and `localstack`; `web` depends on a healthy `gateway-service`.

Image build hazard (source-derived 2026-12-02, runtime effect not executed): each `*-worker` service is built from the same image name as its API service (for example `civitasone/identity-service:latest`, `infra/docker-compose.prod.yml:162` and `:181`) with a different `ENTRY` build argument (`dist/index.js` versus `dist/worker.js`), and neither defines a `command`. The `Dockerfile` bakes the argument into the image as `ENV SERVICE_ENTRY=${ENTRY}` and starts it with `CMD ["sh", "-c", "node ${SERVICE_ENTRY}"]` (`Dockerfile:71-77`, `:115`). Both builds would therefore write the same tag, so each pair would likely resolve to a single entry point at runtime. After the first start, verify each pair runs a different process (for example `docker inspect --format '{{.Config.Env}}' <container>` for `identity-service` and `identity-worker`, looking at `SERVICE_ENTRY`). See Appendix A, item A-23.

## 6.5 Helm (on-prem Kubernetes) with caveats

```bash
helm template civitasone infra/onprem/helm/civitasone \
  -f infra/onprem/helm/civitasone/values.production.yaml   # render and inspect first (Section 2.3)

helm upgrade --install civitasone infra/onprem/helm/civitasone \
  --namespace civitasone --create-namespace \
  -f infra/onprem/helm/civitasone/values.production.yaml \
  --set image.registry=YOUR_REGISTRY \
  --set image.tag=<pinned-release-tag>
```

The `--set image.registry` / `--set image.tag` pair is the command printed by `install.sh --mode helm`. The production values header comment gives the equivalent `helm upgrade civitasone . -f values.yaml -f values.production.yaml`. Create the Kubernetes Secret and provide database, Redis, queue and Keycloak endpoints separately; those are not in the supplied values. Ensure the `ingress.host` placeholder (`civitasone.example.gov.in`) is replaced with the real `.gov.in` host and that the TLS secret `civitasone-tls` exists.

## 6.6 Service coverage of the compose file

The prod compose defines **31 API services plus 31 workers, `queue-service`, `gateway-service` and `web`** (65 application containers). The platform has 67 service directories and 66 per-service databases (re-derived 2026-12-02: `ls services/*/package.json | wc -l` = 67; distinct `civitas_*` names in `ecosystem.config.js` = 66), so the compose file covers 33 service directories (31 API services plus `queue-service` and `gateway-service`). Services named in the runbook and `.env.example` that have **no entry in the prod compose** include the court, meeting, visitor, works, inspection, journey, vendor and animal services (inferred from `COURT_PII_KEY`, `MEETING_PII_KEY`, `VISITOR_PII_KEY`, `*_SCANNER_DATABASE_URL`, `works-service` and `vendor-service` / `animal-service` references). If your build includes these modules, the packaged compose file does not start them; they would need entries added or must be run another way (the PM2 `ecosystem.config.js` path in the runbook declares 134 apps as of 2026-12-02). The authoritative service list was not supplied; confirm against `services/`.

---

# 7. Database Bootstrap, Migrations and Seed Data

## 7.1 Model

Each service owns a database (`civitas_<service>`) and a least-privilege role (`<service>_svc`). All runtime traffic goes through PgBouncer in transaction mode. Cross-service data exchange is asynchronous via the queue, not cross-database SQL.

## 7.2 Bootstrap

| Mechanism | Detail (verified from compose) |
|---|---|
| Initial bootstrap | On first start of an **empty** `pgdata` volume, Postgres runs the mounted files in order: `01-bootstrap.sql` (from `db/bootstrap/bootstrap.generated.sql`), `02-keycloak.sql` (from `db/bootstrap/keycloak_bootstrap.sql`; Keycloak connects to database `keycloak`), `03-pg-stat-statements.sql` |
| `pg_stat_statements` | Preloaded through command-line flags (`shared_preload_libraries=pg_stat_statements`, `pg_stat_statements.track=all`, `pg_stat_statements.max=5000`) |
| Installer re-run | `docker compose exec -T postgres psql -U civitasone -f /docker-entrypoint-initdb.d/01-bootstrap.sql` (no `-d`, so it connects to database `civitasone`). A failure is reported as WARN because the file may already have been applied |

The init scripts run only when the data directory is empty. To re-bootstrap from scratch you must remove the volume (destructive: `docker compose ... down -v` deletes `pgdata`). Do not do this on a system holding data.

## 7.3 Migrations

The installer runs `node scripts/dev/migrate-all.mjs` (`install.sh:777-779`) and describes it as idempotent ("safe to re-run", `install.sh:769`). The script is in the repo and lists 66 service/database pairs. `INSTALLATION-OPERATIONS-GUIDE.md` instead cites `pnpm run db:migrate`, which exists as a package script only in `services/location-service/package.json`. Practical guidance:

1. The installer runs it on the host with `CIVITAS_PSQL_MODE=compose`, so each `psql` call is executed inside the installer's own compose Postgres container (`scripts/dev/psql-exec.mjs:40`) as the cluster superuser (`install.sh:775-777`). It does not go through PgBouncer and needs no published Postgres port. The script's run order and per-file contents were not audited in this pass. If you run it outside the installer, set the same variables, or run it from a container attached to the `civitasone` network.
2. Migration files are forward-only and numbered (`0001_`, `0002_`, ...) per the earlier guide. Down-migrations exist only for `vendor-service`, `animal-service` and `identity-service` (runbook REL-020, `scripts/ops/migrate-rollback.sh`).
3. Take a database backup before every migration run (Section 10).

## 7.4 Seed data

No seed script was supplied, so none can be quoted here. The files mention, without detail, a "setup wizard" at first login (`install-service`) and a Keycloak realm import. Seed or demo data, if used for a pilot or UAT, must come from the repository's own scripts; document their exact names and run order in the environment's install record. Do not seed placeholder-looking data into a customer-facing environment.

---

# 8. Post-Install Configuration

## 8.1 Keycloak realm and clients

- The realm is imported on Keycloak start from `infra/keycloak/civitasone-realm.json` (`--import-realm`). It is imported only if the realm does not already exist in the Keycloak database.
- Prod compose runs Keycloak 25.0 with `start --optimized --hostname-strict=false --http-enabled=true --import-realm`; there is no `KC_HOSTNAME` and no published port. The Keycloak admin console is therefore reachable only from inside the Docker network unless you add a proxy or port mapping.
- Services validate tokens against `KEYCLOAK_URL=http://keycloak:8080` using RS256 (`JWT_ALGORITHM=RS256`) with the realm named by `KEYCLOAK_REALM`.
- Tenant isolation relies on a `tid` claim in the access token. On the staging realm this claim was produced by a Keycloak mapper (user attribute `tenantId` mapped to claim `tid`); a user without the attribute yields a token without `tid`. Confirm the realm you import carries the mapper, and that every user has the attribute (this is an observation from a prior environment, not something the supplied files prove).
- After first login: change the bootstrap admin credentials, create the platform and tenant admin users, assign roles (the earlier guide names `super_admin` and `platform_admin`), and enable MFA/SSO as required by policy.
- Prod versus dev differences to reconcile: Keycloak 25.0 versus 24.0; no relative path versus `/auth`; `--optimized` against an unmodified upstream image. `start --optimized` normally expects the image to have been built with the same build options (including `KC_DB`) and the supplied compose does not include a build step. If Keycloak fails to start with a build-option mismatch, drop `--optimized` from the `command`. This was not tested here.

## 8.2 First-run and tenant onboarding

1. Browse to the web URL; first-time sessions are directed to the installer wizard at `/install` (`install-service`), per the earlier guide (not re-verified).
2. Create the platform tenant and the first municipal tenant through the wizard or admin APIs.
3. For silo tenants (dedicated databases), set `PROVISIONING_RUNNER_DSN` for `install-service`; without it the provisioning poll loop skips its cycle and logs an error rather than falling back to the service DSN.
4. Create tenant users in Keycloak with the `tenantId` attribute so tokens carry `tid`.
5. Verify cross-tenant isolation with two tenants before loading real data.

## 8.3 Government integration adapters: mock/stub by default

The installer **does not configure any live government-rail integration**. PFMS, NACH, GSTN, eSign and DSC adapters default to mock or stub implementations (engagement brief). The supplied files corroborate the absence of wiring: `.env.example`, `docker-compose.prod.yml` and `install.sh` contain no variables, endpoints, certificates or credentials for any of these rails. Treat every environment installed by this guide as **non-production for statutory flows** until each adapter has been configured, credentialled with the government agency, and tested against the agency's sandbox and production endpoints. Record per adapter: owner, endpoint, credential custody, certificate expiry, and the date the mock was disabled. Do not state in any acceptance document that a government integration is live unless it has been verified against the real counterparty.

## 8.4 TLS, reverse proxy and network exposure

- **No TLS exists in the supplied compose or installer.** The web (3000) and gateway (8080) listen on plain HTTP. Keycloak runs HTTP with `--hostname-strict=false --http-enabled=true`. This is acceptable only behind a TLS-terminating reverse proxy or load balancer (Nginx, ALB, ingress controller) on a private network.
- The proxy must: present a CA-signed certificate for the `.gov.in` hostnames; forward `X-Forwarded-For` and `X-Forwarded-Proto`; route the web host to `:3000`, the API host to `:8080`, and an identity host to Keycloak (browsers must be able to reach the Keycloak issuer for OIDC redirects).
- Keycloak behind a proxy needs a consistent public hostname and proxy-header settings (the dev compose uses `KC_PROXY_HEADERS: xforwarded`, `KC_HOSTNAME`, `KC_HOSTNAME_STRICT_HTTPS: "true"`; the prod compose sets none of these). Without them, issuer URLs in tokens will not match the public URL.
- Set `TRUSTED_PROXY_HOPS=1` (not set in prod compose) when traffic reaches services through the gateway and one proxy; otherwise per-IP rate limits for public endpoints collapse to a single counter. Do not set it higher than the real number of trusted proxies.
- Set `CORS_ORIGIN` to the exact public web origin(s); the compose default is `http://localhost:3000`.
- Restrict host port `6432` (PgBouncer) to localhost or a management network; the prod compose publishes it on all interfaces.
- Replace `AWS_ACCESS_KEY_ID=test` / `AWS_SECRET_ACCESS_KEY=test` and, for production, decide whether LocalStack is acceptable (Section 8.6).

## 8.5 Search

Add Meilisearch (or OpenSearch) and set `SEARCH_ENGINE`, `MEILISEARCH_HOST` and `MEILISEARCH_API_KEY` for the gateway and the indexing services; then run the knowledge reindex (`services/knowledge-service/src/reindex-search.ts`, as named in the dev compose comment).

## 8.6 Queue and object storage are emulated

The prod compose runs **LocalStack** (`SERVICES: sqs,s3`) for SQS and S3, with credentials `test`/`test` by default. It has no data volume, so queued messages and stored objects are lost when the container is recreated. For production-grade durability, point `AWS_ENDPOINT_URL`, credentials and `AWS_S3_BUCKET` at real AWS (or another S3/SQS-compatible service) and remove the `localstack` dependency; or use `QUEUE_DRIVER=rabbitmq` on-prem (template option, not wired in compose).

## 8.7 Backups

Referenced, not supplied: `scripts/ops/backup-databases.sh [BACKUP_DIR]`, `scripts/ops/restore-drill.sh`, `.github/workflows/dr-drill.yml`. Schedule the backup (the earlier guide states daily 02:00 UTC with 30-day retention and a restore drill each quarter) and back up the Keycloak realm and the secret store. The stateful volumes in prod compose are `pgdata` and `redisdata` only.

---

# 9. Health Verification and Smoke Checks

## 9.1 What the installer probes (`post_install_validate`)

| Check | Method | Result on failure |
|---|---|---|
| Gateway health | `curl -sf http://localhost:<GATEWAY_PORT>/health` | FAIL |
| Web application | `curl -sf http://localhost:<WEB_PORT>` | WARN |
| Redis | `docker compose exec -T redis redis-cli ping` expects `PONG` | WARN |
| PostgreSQL | `pg_isready -U civitasone` expects "accepting" | WARN |
| SQS | `docker compose exec -T localstack awslocal sqs list-queues` | WARN |
| Keycloak | `curl` to `localhost:8180/health/ready` or `localhost:8080/health/ready` | WARN |
| API round-trip | Second `curl` to `/health` | WARN |

## 9.2 Recommended checks

```bash
C="docker compose -f infra/docker-compose.prod.yml --env-file infra/.env"

# 1. container state: expect 70 containers running; services with a healthcheck report healthy
$C ps
$C ps --status running -q | wc -l

# 2. anything not running or unhealthy
$C ps --format '{{.Service}} {{.State}} {{.Health}}' | grep -v 'running healthy' | grep -v 'running $'

# 3. gateway liveness and readiness
curl -fsS http://localhost:8080/health
curl -fsS http://localhost:8080/ready

# 4. web
curl -fsSI http://localhost:3000/ | head -1

# 5. stateful services
$C exec -T postgres pg_isready -U "$(grep ^POSTGRES_USER infra/.env | cut -d= -f2)"
$C exec -T redis redis-cli ping
$C exec -T localstack awslocal sqs list-queues | head

# 6. Keycloak (not published; check inside the network)
$C exec -T keycloak bash -c 'exec 3<>/dev/tcp/127.0.0.1/8080 && echo open'

# 7. Prometheus-style metrics from the gateway (endpoint referenced by the installer's score check)
curl -fsS http://localhost:8080/metrics | head
```

Notes:

- Container-level health in compose uses `GET /ready` on each service's own port for the 31 API services, `queue-service`, `gateway-service`, and `/` for `web`. Only 39 services define a healthcheck (5 infrastructure plus 34 application). **The 31 workers have no healthcheck**, so "healthy" does not cover background processing. Check worker logs and queue depth separately: `$C logs --tail=50 <name>-worker`.
- `/health`, `/ready` and `/metrics` are described in the earlier guide as present on each service; the installer and compose files exercise `/health` (gateway) and `/ready` (all).

## 9.3 Functional smoke test (acceptance)

1. Log in through Keycloak as a tenant user; decode the access token and confirm `tid` and expected roles.
2. Create a record that triggers an asynchronous command (for example a finance or HR entity); expect HTTP 202 from the API, then confirm the worker processed it (record visible, audit entry written).
3. Upload and download a file (S3 path).
4. Confirm global search returns results (after Section 8.5).
5. Confirm a second tenant cannot see the first tenant's record.
6. Run `./install.sh --validate` (after fixing D-1) and record the readiness score with the caveats in Section 4.7.

---

# 10. Upgrade and Rollback

## 10.1 Compose upgrade procedure

```bash
C="docker compose -f infra/docker-compose.prod.yml --env-file infra/.env"

# 1. record the running version
$C images > ~/upgrade-pre-$(date +%Y%m%d-%H%M%S).txt

# 2. backup databases (script referenced, not supplied)
./scripts/ops/backup-databases.sh /var/backups/civitasone

# 3. fetch the target release and pin the tag
git fetch --tags && git checkout <release-tag>
sed -i 's/^IMAGE_TAG=.*/IMAGE_TAG=<release-tag>/' infra/.env

# 4. build (or pull) and validate
$C config -q && $C build

# 5. migrate (idempotent per installer), then roll the services
node scripts/dev/migrate-all.mjs
$C up -d

# 6. verify (Section 9)
```

Re-running `up -d` recreates only changed containers. There is no zero-downtime cut-over: every container restart is a brief outage for that service, and `restart: unless-stopped` is the only recovery policy.

## 10.2 Compose rollback

1. Re-point `IMAGE_TAG` in `infra/.env` to the previous tag and run `$C up -d`. This works only if the previous images still exist locally or in the registry. Pinned tags (not `latest`) are required for this to be reliable.
2. Schema: migrations are forward-only. A rollback of application code against an already-migrated schema is safe only if the previous release tolerates the new schema. Otherwise restore from the pre-upgrade backup (`scripts/ops/restore-drill.sh` shows the restore procedure) or apply a compensating migration. Per-service down-migrations exist only for `identity-service`, `vendor-service` and `animal-service` (`scripts/ops/migrate-rollback.sh --service <name> --list | --dry-run`).
3. Never run `down -v` as part of a rollback; it deletes the Postgres and Redis volumes.

## 10.3 Helm upgrade and rollback

```bash
helm upgrade civitasone infra/onprem/helm/civitasone -n civitasone \
  -f infra/onprem/helm/civitasone/values.production.yaml --set image.tag=<release-tag>
helm history civitasone -n civitasone
helm rollback civitasone <REVISION> -n civitasone
```

`helm rollback` reverts Kubernetes resources only, never the database.

## 10.4 PM2 host (per runbook)

`pm2 restart all` restarts only processes PM2 already knows; `pm2 start ecosystem.config.js` additionally starts newly declared apps but re-evaluates the whole file and fails unless all module-level secrets are exported in the invoking shell. The runbook directs running both, in that order, then `pm2 save`, and verifying with `node scripts/ops/verify-fleet-reconciled.mjs`. Application rollback is `bash scripts/rollback.sh` (does not touch databases). Use the runbook's own probe (`node -e "require('./ecosystem.config.js')"`) rather than any copied secret list, as the runbook itself warns the list goes stale.

---

# 11. Troubleshooting

Entries are derived from `install.sh` messages and compose behaviour.

| Symptom | Likely cause | Resolution |
|---|---|---|
| Installer prints the first pre-flight line then exits with status 1 and no error | Defect D-1 (`((PASS++))` under `set -e`) | Patch counters to `PASS=$((PASS+1))` or use Section 6 |
| "Pre-flight failed with N error(s)" | Missing `curl/openssl/jq/git`, Docker below 24.0.0, Compose plugin absent, daemon down, memory below 4 GB, disk below 20 GB, unsupported architecture, bash 3.x | Install or upgrade the item shown in the failing line; start Docker with `sudo systemctl start docker`; re-run |
| "Port N in use by ..." (WARN) | Existing listener on 8080, 3000, 5432, 6379 or 6432 | Stop the process or change `GATEWAY_PORT` / `WEB_PORT` in `infra/.env`; for 6432 note that it is hard-coded in prod compose |
| "Compose config validation: Missing required variables in infra/.env" | Unset `${VAR:?}` (defect D-2) | Run `docker compose -f infra/docker-compose.prod.yml --env-file infra/.env config` without `-q` to see the first missing name; add all 31 `DATABASE_URL_*` and `CANDIDATE_JWT_SECRET` |
| "Image build failed. Ensure Docker has at least 8GB memory allocated." | Out of memory / disk during multi-service build; no network for base images | Increase Docker resources; check `.install-log/*.log`; use a private registry if Docker Hub is blocked |
| Infrastructure health timeout (WARN after 120 s) | Keycloak start period (60 s) plus realm import, or LocalStack init | `$C ps`, `$C logs keycloak localstack`; wait and re-check |
| Keycloak container restarts or exits | `--optimized` mismatch on a stock image; DB `keycloak` missing; wrong DB credentials | Inspect `$C logs keycloak`; remove `--optimized`; verify `02-keycloak.sql` ran (empty volume only) |
| "Per-service database bootstrap (may be already done)" | Init script already applied on an existing volume | Expected on resume; inspect `docker compose exec postgres psql -U civitasone -c '\l'` |
| "Migration failure. Re-run with --resume after fixing the issue." | `node` missing or below 20, dependencies not installed (`pnpm install`), DB unreachable from host (Postgres not published), bad credentials | Check `.install-log`; run the migration script manually from a context with network access |
| Services stay below 30 running | Missing required variable, DB role/password mismatch, dependency (`localstack`) unhealthy | `$C ps -a`, `$C logs --tail=100 <service>`; fix `infra/.env`; `$C up -d` |
| API service crash-loops on start | PII/secret too short or missing (`PII_ENC_KEY` under 16 chars), DSN wrong | Read the service log; the process fails closed by design |
| Gateway `/health` fails | Gateway waiting on dependencies; `CORS_ORIGIN` unaffected | `$C logs gateway-service`; confirm `Keycloak` and `redis` reachable |
| Web loads but API calls go to `localhost` | `NEXT_PUBLIC_API_BASE_URL` was baked at build time with the default | Set the correct value in `infra/.env` and rebuild the `web` image |
| Login redirects fail or tokens rejected (401) | Public issuer differs from `KEYCLOAK_URL`/hostname; realm path (`/auth`) mismatch; clock skew | Align Keycloak hostname/proxy settings (Section 8.4); check NTP |
| Tokens lack `tid` / tenant data missing | User lacks `tenantId` attribute or mapper missing | Section 8.1 |
| Global search returns `SEARCH_UNAVAILABLE` (503) | Prod compose runs no Meilisearch | Section 8.5 |
| Queue messages lost after restart | LocalStack has no persistence volume | Section 8.6 |
| Rate limiting appears shared across all clients | `TRUSTED_PROXY_HOPS` unset (default 0) behind a proxy | Section 8.4 |
| Analytics embeds return 500 `CONFIG_MISSING` | `JWT_SECRET` not set in production | Add `JWT_SECRET` |
| Worker and API behave identically | Shared image tag overwritten at build (Section 6.4) | Inspect container `Cmd`; build with distinct tags |
| Resume regenerated secrets and Postgres rejects the password | `--resume` omitted, so `infra/.env` was rewritten | Restore the previous `.env`; always pass `--resume` after a first generation |

Diagnostic artefacts: installer log `.install-log/install-<timestamp>.log`; state file `.install-state.json`; container logs via `docker compose ... logs`.

---

# Appendix A. Accuracy and Drift

Each row compares a claim in an existing document or script with what the code does. **Status column added 2026-12-02**: *Fixed* and *Open* were re-checked against `install.sh` (1332 lines), `infra/docker-compose.prod.yml`, `infra/docker-compose.yml`, `Dockerfile` and the repository tree on that date; *Not re-verified* means the row is carried over from the original review and was not re-checked in this pass.

| # | Claim (source) | What the code actually does | Status 2026-12-02 | Recommendation |
|---|---|---|---|---|
| A-1 | Production is Kubernetes/Helm ("Helm / Kubernetes: Production govt deployments", `INSTALLATION-OPERATIONS-GUIDE.md`; installer menu "production HA, autoscaling", still printed at `install.sh:452`) | The packaged, working-by-construction path is single-host `docker-compose.prod.yml`. The Helm chart is version 0.1.0; `install.sh --mode helm` only prints a command. AWS Terraform ships only SQS/SNS/RDS replica (per brief) | Not re-verified (installer menu text unchanged) | Describe Helm as "on-prem / self-managed Kubernetes, with caveats". Do not claim EKS or HA |
| A-2 | Helm values `hpa`, `pdb`, `networkPolicy` enable autoscaling, disruption budgets and network isolation (`values.production.yaml`) | Unverifiable from the supplied files: if template keys differ, the overrides are silently ignored; `networkPolicy.enabled` may block egress to an external managed database | Not re-verified | Run the `helm template` check in Section 2.3; align key names; add an explicit egress rule for the database |
| A-3 | "PM2 (bare metal) ... Current staging environment" (`INSTALLATION-OPERATIONS-GUIDE.md`), runbook is entirely PM2, while the brief states production runs `docker-compose.prod.yml` | The pilot is PM2 (`ecosystem.config.js` loads to **134** apps, not 132) with Docker-based infra; the compose file is the packaged install path (`docs/DEPLOYMENT.md` A.1) | Partly resolved: app count corrected to 134; the signed-off statement of pilot runtime is still owner-gated | Obtain a signed-off statement of the pilot's actual runtime and add it to the Cloud/Infra architecture documents |
| A-4 | "33 services" / "~35 containers" / "Building 33 services + gateway + web" (`install.sh`, `README.md`) | `install.sh` derives counts from the compose file (`:798-812`); `grep "33 services\|~35"` finds no match in `install.sh` or `README.md`. Prod compose defines **70** services (5 infra + 31 API + 31 workers + `queue-service` + `gateway-service` + `web`); the platform has 67 service directories and 66 databases; the compose file covers 33 of the 67 service directories, so **34 service directories have no compose entry** (Section 6.6) | **Fixed** (text removed); the compose coverage gap remains | Keep derived counts; derive the service list from `services/` |
| A-5 | `install.sh` completes a compose install end-to-end | D-1 and D-2 are fixed (Section 4.9). Not executed end-to-end in this pass | **Fixed** (by reading) | Add a CI test that runs `--dry-run` and a throwaway-host install |
| A-6 | `--dry-run` "no changes will be made" | `configure_environment` SKIPs before writing (`install.sh:538-541`); `save_state` is a no-op (`:168`) | **Fixed** | None |
| A-7 | `--config FILE` for non-interactive configuration | The file is `source`d (`install.sh:1258`) after argument parsing; ports/CORS/API URL are locals of `configure_environment` (`:503-506`), so config values are ignored; file contents run as shell code | **Open** | Read named keys from the config file explicitly; document it as trusted code |
| A-8 | Resume continues "from last checkpoint" | Now a true per-step checkpoint (`run_step`, `install.sh:148-165`). `TOTAL_STEPS` is still 9 while 8 steps are shown (`:1262`) | **Fixed** (step-count cosmetic remains) | Correct `TOTAL_STEPS` |
| A-9 | Docker Compose "Flow A": `cp .env.example .env.local`, start `infra/docker-compose.yml` services, then `docker compose -f infra/docker-compose.prod.yml --env-file .env.local up -d`; `node scripts/ci/bootstrap-postgres.sh` (`INSTALLATION-OPERATIONS-GUIDE.md`) | Dev and prod compose define overlapping services and need different variable names. Installer uses `infra/.env`. `scripts/ci/bootstrap-postgres.sh` is a shell script | Not re-verified | Use one compose file per host; use `infra/.env`; run shell scripts with `bash` |
| A-10 | Helm "Flow B" uses `-f infra/onprem/helm/values.production.yaml` and installs Bitnami PostgreSQL with the CivitasOne values file; migration Job at `infra/onprem/k8s/base/migration-job.yaml` (`INSTALLATION-OPERATIONS-GUIDE.md`) | The values file is at `infra/onprem/helm/civitasone/values.production.yaml`; passing it to a Bitnami chart is incorrect | Not re-verified | Use the paths and commands in Section 6.5; verify the Job file exists |
| A-11 | Keycloak "8180 internal" and README "Keycloak Admin http://localhost:8180"; installer prints and probes `8180` | Port 8180 exists only in the dev compose. Prod compose does not publish Keycloak. Installer probe `install.sh:898-899`, printed URL `:1140` | **Open** (= D-4) | Publish via the reverse proxy or document `docker exec`-only access |
| A-12 | Keycloak 24.x tested (`INSTALLATION-OPERATIONS-GUIDE.md`, README) | Dev compose uses 24.0 (`infra/docker-compose.yml:258`); prod compose uses 25.0 | **Open** | Standardise the version; test the prod command on a stock image |
| A-13 | Keycloak secure by default | Prod compose runs HTTP with `--hostname-strict=false --http-enabled=true` and no proxy-header settings | Not re-verified | Terminate TLS in front; set hostname and proxy settings (Section 8.4) |
| A-14 | Object storage "Server-side encryption (AES-256), lifecycle archive 90d"; "real SQS (prod)" | Prod compose runs LocalStack 3.7; installer writes `AWS_ACCESS_KEY_ID=test` / `AWS_SECRET_ACCESS_KEY=test` | **Open** (placeholder keys: `install.sh:582-583`; data-volume claim not re-checked) | Use real AWS (or compatible) for production; add persistence if LocalStack is retained |
| A-15 | Government rails (PFMS, NACH, GSTN, eSign, DSC) integrated | No configuration for any of them in `.env.example`, compose or installer; defaults are mock/stub (brief) | Not re-verified | State as "mock until wired"; add a per-adapter go-live checklist |
| A-16 | Global search available out of the box (`SEARCH_ENGINE=meilisearch` default) | Prod compose has no Meilisearch service (`grep -i meilisearch infra/docker-compose.prod.yml` is empty); the dev compose does (`infra/docker-compose.yml:239`) | **Open** | Add Meilisearch/OpenSearch to the production topology |
| A-17 | "Direct :5432 connections forbidden in production" (`.env.example`) | Prod compose does not publish 5432, but publishes PgBouncer 6432 on all interfaces (`docker-compose.prod.yml:129-130`). The installer's per-service DSNs go direct to `postgres:5432` inside the compose network, bypassing PgBouncer (`install.sh:524-535`). Host-side migration no longer needs DB reachability (`CIVITAS_PSQL_MODE=compose`) | Partly fixed (migration reachability); 6432 exposure and DSN-bypasses-pgbouncer remain **Open** | Bind 6432 to a management interface; decide whether service DSNs should route via PgBouncer |
| A-18 | Readiness score 100 = production ready | Heuristic file-presence checks. The caching check now passes (`install.sh:1051`) and a TLS check was added (`:1092`); AWS placeholder keys are penalised (`:942`) | Partly fixed; still a hygiene heuristic | Do not use it as a go-live gate |
| A-19 | Prerequisite constants for Helm and Node | `MIN_NODE_VERSION` is now enforced (`install.sh:373`), `MIN_HELM_VERSION` in helm mode (`:397`). `kubectl` is never checked (`preflight_helm` `:393-405` tests only Helm) | Partly fixed; kubectl check **Open** | Add a kubectl check; enforce Node 22 to match `package.json` `engines` |
| A-20 | README gateway `http://localhost:4000` | Compose gateway is `8080`; README still says 4000 (`README.md:111`) | **Open** | Correct the README |
| A-21 | `.env.example` `QUEUE_SERVICE_PORT=3000`, `KEYCLOAK_URL=http://localhost:8080` | Still present (`.env.example:125`, `:81`); compose queue-service is `3030` per the original review, `3000` is the web port, `8080` is the gateway | **Open** (queue-service port not re-checked) | Correct the template to avoid port collisions |
| A-22 | `.env.example` states `max_connections=200` as the budget | Only the dev compose sets `max_connections=200` (`infra/docker-compose.yml:102`); prod compose sets none | **Open** | Add the setting to prod compose or reconcile `CONNECTION-BUDGET.md` |
| A-23 | Worker and API images are distinct | Same image name and tag, different `ENTRY` build arg, no `command`; the `Dockerfile` bakes `ENTRY` into `SERVICE_ENTRY` (`Dockerfile:71-77`, `:115`) | **Open (source-derived, runtime not executed)** ( high impact: one of each API/worker pair may run the wrong entry point) | Use distinct tags (for example `<svc>:<tag>-worker`) or a `command`/`SERVICE_ENTRY` override on the worker services |
| A-24 | Seed data / `validate-install.sh`, `backup-databases.sh`, `restore-drill.sh`, `migrate-all.mjs`, `bootstrap.generated.sql`, `DEPLOY.md`, `ecosystem.config.js` | All now present: `scripts/ops/validate-install.sh`, `scripts/ops/backup-databases.sh`, `scripts/ops/restore-drill.sh`, `scripts/dev/migrate-all.mjs`, `infra/db/bootstrap/bootstrap.generated.sql`, `infra/DEPLOY.md`, `ecosystem.config.js`, `.github/workflows/dr-drill.yml` (existence only; contents not audited) | **Fixed** (existence) | Audit the scripts' contents in a later pass |

---

# Appendix B. Quick Reference

| Task | Command |
|---|---|
| Installer help | `./install.sh --help` |
| Render compose config | `docker compose -f infra/docker-compose.prod.yml --env-file infra/.env config` |
| Start infrastructure only | `docker compose -f infra/docker-compose.prod.yml --env-file infra/.env up -d postgres pgbouncer redis localstack keycloak` |
| Start everything | `docker compose -f infra/docker-compose.prod.yml --env-file infra/.env up -d` |
| Status / logs | `... ps` / `... logs -f <service>` |
| Stop (keep data) | `... down` |
| Installer log / state | `.install-log/install-<timestamp>.log` / `.install-state.json` |
| Dev infrastructure | `docker compose -p civitasone --env-file infra/.env -f infra/docker-compose.yml up -d` |
| Helm render check | `helm template civitasone infra/onprem/helm/civitasone -f infra/onprem/helm/civitasone/values.production.yaml` |
