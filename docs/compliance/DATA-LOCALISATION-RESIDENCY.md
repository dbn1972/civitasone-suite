---
title: "Data Localisation and Residency Posture"
doc_type: compliance
status: draft
owner: Platform Architect
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/design/CLOUD-ARCH.md
  - docs/design/INFRA-NETWORK.md
  - docs/design/SECURITY-ARCH.md
  - docs/design/SAD.md
  - docs/architecture/MULTI-TENANCY.md
  - docs/SELF-HOSTING.md
  - docs/COMPLIANCE.md
  - docs/product/CIVITASONE-MASTER-BRD.md
  - packages/db/src/tenant-router.ts
  - infra/onprem/helm/civitasone
---

# Data Localisation and Residency Posture

## Purpose

States where CivitasOne data can lawfully and technically live, what the platform guarantees, and what remains design intent. Readers: department CISOs, procurement evaluators, auditors.

## Scope

Primary data stores, backups, logs, queues, third-party calls and tenancy tiers (pool and silo). Out: contractual hosting empanelment and the legal definition of "sovereign". Tier-3 sovereign hosting: no document in the repo defines or evidences a Tier-3 facility or a MeitY-empanelled cloud choice; a search of `docs/` found residency text only in the architecture, SAD and BRD files cited here. ⚠ ASSUMPTION — verify: any Tier-3 or empanelment requirement must come from the customer contract.

## Deployment options and residency posture

| Option | Residency position | Evidence | Status |
|---|---|---|---|
| On-premises Kubernetes in State Data Centre, NIC or PSU facility | In-country by construction | `docs/design/INFRA-NETWORK.md` section on deployment comparison; Helm chart `infra/onprem/helm/civitasone`; `docs/SELF-HOSTING.md` | Design and chart exist; ⚠ ASSUMPTION — verify a clean install in a customer DC has been performed and evidenced |
| On-premises VM, air-gapped | In-country | INFRA-NETWORK.md | Design |
| AWS Mumbai `ap-south-1`, DR in Hyderabad `ap-south-2` | Indian regions for DPDP residency | `docs/design/CLOUD-ARCH.md` section 1 (decisions 1) and diagrams, labelled TARGET design | Target; CLOUD-ARCH notes no Terraform exists for the primary RDS, so retention and region pinning are not enforced in code |
| Single host (UAT, small office) | Wherever the host is | INFRA-NETWORK.md | Host-dependent |

Multi-region routing and residency routing are explicitly roadmap, not capability (CLOUD-ARCH item 4; INFRA-NETWORK; `SCALE-TO-1-LAKH-ANALYSIS.md` gap 5).

## Data flows that can cross the boundary

| Flow | Residency risk | Status |
|---|---|---|
| Database, Redis, queue and object storage | Stay in the deployment region if the operator places them there | Operator responsibility; SQS in the cloud option is regional (CLOUD-ARCH section 6 table) |
| Backups and cross-region copy | DR design copies to a second region | Keep both regions in India; ⚠ ASSUMPTION — verify no default non-Indian target in scripts |
| Email, SMS, push, payment gateways, e-invoice, AI services | Third-party endpoints may be outside India | Not traced in this pass. Notification email runs as a stub that marks delivery as done (DEF-18); adapters' hosting is unknown. ⚠ ASSUMPTION — verify per adapter |
| LLM or AI calls (`ai-services`) | Prompt data could leave India if a foreign model API is configured | ⚠ ASSUMPTION — verify; not assessed here |
| Logs and metrics | Central stack location is operator-chosen | VAPT-014: central logging not deployed at baseline |

## Tenancy tiers and residency

| Tier | Isolation | Residency capability | Status |
|---|---|---|---|
| Pool (default) | Shared per-service database, `tenant_id` plus forced RLS | Same region as the shared cluster | Built and the proven model |
| Silo (regulated tenants) | Dedicated database hosting all service schemas | Registry has `region` and `kms_key_ref` fields; "place the DB in a region" is the design (MULTI-TENANCY.md sections 4 and 7) | Router, registry columns, provisioning state machine and script built. Only estab-service is converted to `dbFor(tenantId)`. Redis-backed resolver, outbox and consumer silo routing, KMS/BYOK and residency wiring are open (SECURITY-ARCH section on tenancy; SAD risk 2; MULTI-TENANCY section 8) |

## Gaps

1. Residency is a deployment property, not an enforced platform control: nothing in code refuses a non-Indian region.
2. Silo residency and BYOK are unwired beyond estab-service.
3. The gateway can trust a client `x-tenant-id` in non-enforcing modes (DEF-05), weakening tenant isolation claims for pool tenants.
4. Third-party and AI egress is unassessed.
5. No Tier-3 or sovereign-hosting evidence.

## What is needed for conformance

- A deployment standard stating the approved regions or DCs, pinned in IaC (Terraform for RDS and storage is absent today).
- An egress register listing every third-party endpoint with its hosting country, reviewed per release.
- Finish silo rollout and residency and KMS wiring for tenants that contractually require it.
- A restore test in the second Indian region (CLOUD-ARCH gap 9).
- Customer confirmation of whether Tier-3, MeitY-empanelled or NIC hosting is required.

## Assumptions & open questions

- ⚠ ASSUMPTION — verify: an actual on-prem install exists and is evidenced (owner: DevOps).
- ⚠ ASSUMPTION — verify: backup and DR scripts target Indian regions only (owner: DevOps).
- ⚠ ASSUMPTION — verify: hosting country of every third-party adapter (owner: Platform Architect).
- Open: contractual hosting tier requirements per segment (owner: Product and the customer).

## Change log

| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Compliance Documentation Lead | Initial draft |
