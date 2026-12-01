---
title: "ADR-0012: One immutable image, three target isolation tiers"
doc_type: explanation
status: "Proposed (target, not built)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - docs/DEPLOYMENT.md
  - docs/architecture/SYSTEM-ARCHITECTURE.md
  - infra/onprem/helm/civitasone
---

# ADR-0012: One immutable image, three target isolation tiers

- **Status:** Proposed (target, not built). The SAD records this as Decision 4, status "proposed".
- **Related:** [ADR-0002](ADR-0002-three-axis-tenancy-pool-silo-shard.md); `docs/DEPLOYMENT.md` B.2

## Context

Customer segments need different assurance: MSME and Section 8 tenants on shared infrastructure, PSU, department and university tenants on dedicated infrastructure, and Central government or strategic PSUs on sovereign infrastructure (separate cluster and account, or GI Cloud / MeghRaj). Forked builds per tier would be unmaintainable.

## Decision

The tier is configuration of the deployment target, not a code branch: Tier 1 shared pool (shared EKS namespace, shared RDS with RLS), Tier 2 dedicated (namespace and RDS per tenant), Tier 3 sovereign (separate cluster or account). One SHA-tagged image serves all; RLS stays on in every tier.

## Consequences

Known debt: this is a target. The pilot is one EC2 host with about 134 PM2 processes and Docker infrastructure (single failure domain, manual deploys). The repository ships a container build, the Helm chart `infra/onprem/helm/civitasone`, and an SQS/SNS/RDS-replica Terraform subset; it does not ship Terraform for VPC, EKS, primary RDS, ElastiCache, MSK, S3, KMS or IAM, and `infra/aws/envs` has only `production`. Namespace-per-tenant provisioning is not built. The mapping of code-level silo to Tier 2 is inferred, not stated (SAD assumption 2). Helm chart service counts lag the real fleet.
