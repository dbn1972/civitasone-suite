---
title: "How to Install CivitasOne"
doc_type: how-to
status: approved
owner: Platform/SRE
segments: []
version: 0.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - install.sh
  - infra/docker-compose.prod.yml
  - docs/design/INSTALL-GUIDE.md
  - docs/DEPLOYMENT.md
  - docs/operations/DR-BCP-PLAN.md
---

# How to Install CivitasOne

This is the canonical, start-from-zero install procedure. It describes `install.sh` (repo root, `VERSION="1.0.0"`, 1332 lines) **as it behaves now**. Line references like `install.sh:443-476` point at that file so you can check any claim.

## 1. Overview

`install.sh` is a one-command installer. It runs pre-flight checks, lets you pick a deployment mode, generates configuration and secrets, builds images, bootstraps the databases, runs migrations, starts the stack, and finishes with a health check and a 0-100 readiness score (`install.sh:1-32`).

| Mode | What `install.sh` does | Selected by |
|---|---|---|
| **Docker Compose** (default) | Full automated install on a single host using `infra/docker-compose.prod.yml` (`install.sh:1293-1303`) | menu option 1, `--mode compose`, or any non-interactive run (`install.sh:443-476`) |
| **Helm / Kubernetes** | Pre-flight (including Helm checks) only, then **prints** a `helm upgrade --install` command. It does not generate config or deploy anything (`install.sh:1304-1313`) | menu option 2, `--mode helm` |
| **Manual** | Generates `infra/.env` only, then prints guidance; you deploy yourself (`install.sh:1313-1320`) | menu option 3, `--mode manual` |

Deeper reference: [`docs/design/INSTALL-GUIDE.md`](design/INSTALL-GUIDE.md) (configuration reference, Helm caveats; read its currency warning first). The live pilot runtime (PM2 plus Docker-based infra on one host) is a different thing and is covered in [`docs/DEPLOYMENT.md`](DEPLOYMENT.md).

## 2. Prerequisites

Minimum versions are constants in `install.sh:45-48`; checks are in `preflight_os` (`install.sh:266`), `preflight_deps` (`:315`), `preflight_helm` (`:393`), `preflight_ports` (`:407`), `preflight_network` (`:422`).

| Requirement | Minimum | Result if not met |
|---|---|---|
| Architecture | x86_64, aarch64 or arm64 | FAIL |
| Memory | 4 GB minimum (8 GB recommended); checked on Linux via `/proc/meminfo` | under 4 GB FAIL, 4-8 GB WARN |
| Free disk | 20 GB minimum (50 GB recommended) | under 20 GB FAIL, 20-50 GB WARN |
| bash | 4+ | FAIL |
| `curl`, `openssl`, `jq`, `git` | present | FAIL if missing |
| Docker | 24.0.0 (`MIN_DOCKER_VERSION`), daemon running | FAIL |
| Docker Compose v2 | 2.20.0 (`MIN_COMPOSE_VERSION`) | missing is FAIL, too old is WARN |
| Node.js | 20.0.0 (`MIN_NODE_VERSION`) | FAIL. Needed on the host because migrations run `node scripts/dev/migrate-all.mjs`. Note: `package.json` declares `engines.node` >=22.0.0; `install.sh` only enforces 20.0.0 (`install.sh:48`). Use Node 22+. |
| `psql` client | any | WARN only (used for validation) |
| `kubectl` and Helm 3 | Helm 3.12.0 (`MIN_HELM_VERSION`) | **Helm mode only**; failure aborts |

Ports checked (`REQUIRED_PORTS`, `install.sh:42`): 8080 (gateway), 3000 (web), 5432 (Postgres), 6379 (Redis), 6432 (PgBouncer). A busy port is a WARN, not a stop, but it will conflict at start-up. Outbound reachability to Docker Hub and GitHub is checked and only WARNs if absent; if you are offline, pre-load images or use a private registry.

Any pre-flight FAIL saves state and exits with status 1 (`install.sh:1266-1275`).

## 3. Get the code

```bash
git clone <repository-url> civitasone-suite
cd civitasone-suite
```

`install.sh` changes to its own directory and uses paths relative to it, so run it from a full checkout (`install.sh:1226-1228`).

## 4. Quick start (Docker Compose, the default)

```bash
./install.sh
```

Choose option 1 at the prompt, or skip the prompt with `./install.sh --mode compose`. Then answer, or accept the defaults for, the port and URL prompts. What happens, in order:

1. **Pre-flight.** OS, architecture, memory, disk, tools, Docker, Compose, Node, ports, network (section 2). Skipped on `--resume` if it already passed.
2. **Mode selection** (`install.sh:443`). Not asked when `--mode` is given; non-interactive runs default to `compose`.
3. **`configure_environment`** (`install.sh:478-598`). Prompts for gateway port (default 8080), web port (3000), public API URL (`http://localhost:8080`) and CORS origin (`http://localhost:3000`), then generates, with `openssl`:
   - platform secrets (`INTERNAL_SERVICE_SECRET`, `DEVICE_TRUST_SECRET`, `CANDIDATE_JWT_SECRET`),
   - the PII and MFA encryption keys (`MFA_ENC_KEY`, `PII_ENC_KEY`, `CITIZEN_PII_KEY`, `CRM_PII_KEY`),
   - the Postgres and Keycloak admin passwords,
   - one least-privilege `DATABASE_URL_<SVC>` per service, with the list derived from `infra/docker-compose.prod.yml` so it cannot drift,
   - LocalStack-style AWS settings (placeholder `test` credentials; replace for real AWS).

   Everything is written to **`infra/.env`** with mode 600. Secret values are not echoed.
4. **`compose_validate`** (`:600`). Runs `docker compose ... config -q`; fails if any required variable is unset.
5. **`compose_pull_or_build`** (`:617`). Builds only the images that are missing locally (derived from the compose file). Parallelism is capped by `COMPOSE_PARALLEL_LIMIT` (default 6). First builds take several minutes.
6. **`compose_start_infra`** (`:667`). Starts `postgres pgbouncer redis localstack keycloak` and waits up to 120 s for health (a timeout is a WARN).
7. **`compose_run_migrations`** (`:713`). Applies the DB bootstrap and migrations:
   - `01-bootstrap.sql` inside the Postgres container (WARN if already done),
   - four extra bootstrap files streamed in: `infra/db/bootstrap/bootstrap_new_services.sql`, `infra/db/bootstrap/bootstrap_contract.sql`, `scripts/ci/bootstrap-remaining-services.sql`, `infra/db/bootstrap/bootstrap_missing_services.sql`,
   - a check that **every `<svc>_svc` role named in the generated DSNs exists**. Any missing file or role fails the step,
   - `assert_own_postgres` (`:230`), a safety check that the target Postgres belongs to this installer's compose project,
   - `node scripts/dev/migrate-all.mjs` with `CIVITAS_PSQL_MODE=compose`.
8. **`compose_start_services`** (`:787`). `docker compose up -d` for the whole stack; waits up to 180 s for at least 90% of the services defined in the compose file to be running or healthy.
9. **`post_install_validate`** (`:839`) and **`compute_readiness_score`** (`:917`). See section 6.
10. **Summary** (`print_summary`, `:1126`). Access points, counters, management commands.

**Project isolation.** All compose calls run under `COMPOSE_PROJECT_NAME`, which defaults to **`civitasone-install`** (`install.sh:221`). Override by exporting `COMPOSE_PROJECT_NAME` before running. `CIVITAS_PSQL_REQUIRE_MODE=1` makes DB scripts fail rather than fall back to a hard-coded `civitasone-postgres` container (`:222-224`). This keeps the installer from touching another stack on the same host.

## 5. Other modes and flags

| Command | Effect |
|---|---|
| `./install.sh --help` (`-h`) | Print usage and exit |
| `./install.sh --mode compose\|helm\|manual` | Skip the mode prompt; any other value is an error |
| `./install.sh --non-interactive` | No prompts: mode defaults to compose, ports and URLs use defaults |
| `./install.sh --config install.conf` | Implies non-interactive. The file must exist and is **`source`d as shell code**, so treat it as trusted. Because it is sourced late, it can set shell variables such as `MODE`; ports, CORS and API URL are local to `configure_environment` and are **not** changed by it. Edit `infra/.env` afterwards for those |
| `./install.sh --dry-run` | Reports what would happen. Writes no `infra/.env` and no state file; build, start, migrations and post-install checks are SKIPped. Pre-flight still runs (and reads your host) |
| `./install.sh --validate` | Runs only the post-install checks and readiness score against an existing stack, then exits |
| `./install.sh --resume` | Continues from the last checkpoint (section 7) |

**Helm mode is not an automated install.** After pre-flight it prints a `helm upgrade --install civitasone infra/onprem/helm/civitasone ...` command and points to `infra/DEPLOY.md`. It generates no configuration (despite its message saying so). The chart is early (0.1.0); see INSTALL-GUIDE section 2.3 for caveats. **Manual mode** writes `infra/.env` and stops; run `./install.sh --validate` after you deploy.

## 6. Verify the install

The installer prints pass/warn/fail counters. Then confirm yourself:

```bash
export COMPOSE_PROJECT_NAME=civitasone-install   # if you did not override it
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env ps
curl -sf http://localhost:8080/health            # gateway (use your GATEWAY_PORT)
curl -sf http://localhost:3000 >/dev/null && echo web ok   # use your WEB_PORT
./install.sh --validate                          # re-run checks and score any time
```

`post_install_validate` probes the gateway `/health`, the web app, Redis ping, `pg_isready`, LocalStack SQS and Keycloak readiness.

**Readiness score** (`:917-1125`): 0-100, from 20 checks across security, reliability, observability, backup/DR, performance, documentation and hygiene. **85 or more** reads "READY FOR PRODUCTION", **60-84** "NEEDS ATTENTION", **below 60** "NOT PRODUCTION READY". It is a configuration and file-presence heuristic, not a load or security test, and several checks look at repository files, so it scores lower on a host without the full source tree. The generated `AWS_*=test` placeholders cost points by design. Do not treat the score alone as a go-live decision.

## 7. Troubleshooting and resume

- **Logs:** `.install-log/install-<timestamp>.log` in the repo root. `die` messages print its path.
- **Resume is a per-step checkpoint** (`run_step`, `install.sh:142-165`; state in `:167-197`). After each step that completes cleanly (no new FAIL **and** no new WARN), the installer records `<mode>:<step>` (for example `compose:compose_run_migrations`) in the `completed` field of `.install-state.json`. `./install.sh --resume` loads that file and skips steps recorded as complete **for the same mode**; steps that failed or warned run again. If `infra/.env` is missing, `configure_environment` re-runs even if recorded complete. Dry runs record nothing. The state file is deleted after a run with zero failures.
- **Do not re-run without `--resume` after a first attempt** unless you want new secrets: `configure_environment` regenerates `infra/.env`, and a Postgres volume already initialised with the old password will no longer match.
- **Step banner numbers** use a hard-coded total of 9 although the compose path has fewer numbered steps. Cosmetic.
- **Pre-flight failure:** fix the named cause and re-run.
- **Missing roles / migration failure:** the step dies with "Re-run with --resume after fixing"; read the log, fix, resume.

Known installer caveats still present (the earlier defects D-1, D-2, D-3, D-5, D-6 listed in INSTALL-GUIDE section 4.9 are **fixed**):

- **D-4, Keycloak probe and URL.** The readiness probe and the printed "Keycloak Admin" address use `localhost:8180` (with `8080` as a fallback, which is the gateway). The production compose does not necessarily publish Keycloak on 8180, so that check can pass or fail for the wrong reason and the printed URL may be unreachable. Check Keycloak with `docker compose ... exec keycloak ...` or your reverse proxy instead.
- **Stale service counts (not an installer defect).** Counts such as "33 services" may remain in the README and some older docs; the installer itself derives counts from `docker compose config --services` (`install.sh:798-800`), with no hard-coded count.
- The summary suggests `./scripts/ops/validate-install.sh` (it exists in the repo); `./install.sh --validate` is the installer's own check.

## 8. Secrets and configuration

All generated configuration, including every secret, lives in **`infra/.env`** (mode 600, created by `configure_environment`). This guide intentionally prints no secret values; read them from that file on the host. The installer does not write any separate key files. Never commit `infra/.env`.

- The per-service database passwords are the bootstrap defaults (`<svc>_dev_pw`). **Rotate them before real production use** (the installer prints this warning at the end).
- `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` are `test` placeholders for LocalStack; set real values for real AWS.
- **Back up the PII and MFA encryption keys** (`PII_ENC_KEY`, `CITIZEN_PII_KEY`, `CRM_PII_KEY`, `MFA_ENC_KEY`) to a secrets manager. Losing them makes encrypted data unrecoverable. This is risk **DR-3** ("key files not backed up", Critical) in [`docs/operations/DR-BCP-PLAN.md`](operations/DR-BCP-PLAN.md), and a database backup alone does not cover it.
- Variable-by-variable reference: `docs/reference/CONFIGURATION-REFERENCE.md` (being added in a parallel docs wave; until it lands, see INSTALL-GUIDE section 5).

## 9. Next steps

- Open the web app (default `http://localhost:3000`), then configure Keycloak realm, SSO and MFA, and onboard your first tenant (INSTALL-GUIDE section 8; the onboarding handover document, `ONBOARDING-HANDOVER.md`, is not yet in the repo).
- Pilot-style runtime operations and the target AWS design: [`docs/DEPLOYMENT.md`](DEPLOYMENT.md).
- Backup, restore and disaster recovery: [`docs/operations/DR-BCP-PLAN.md`](operations/DR-BCP-PLAN.md). Set up `scripts/ops/backup-databases.sh`.
- Day-2 operations, per-service runbooks and escalation: [`docs/runbooks/`](runbooks/README.md) and the operations sections of [`docs/INSTALLATION-OPERATIONS-GUIDE.md`](INSTALLATION-OPERATIONS-GUIDE.md).
- Infrastructure sizing, network zoning and TLS for on-prem: [`docs/SELF-HOSTING.md`](SELF-HOSTING.md).
