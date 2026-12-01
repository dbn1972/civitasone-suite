---
title: "AI Services (ai-agent and ml) - Functional Requirements Spec"
doc_type: frs
status: draft
owner: AI/ML domain
segments: []   # segment-agnostic; no segment-specific behaviour found in either service
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/ai-agent-service/src/app.ts
  - services/ai-agent-service/src/worker.ts
  - services/ai-agent-service/src/topics.ts
  - services/ai-agent-service/.env.example
  - services/ai-agent-service/migrations/0001_ai_agent_foundation.sql
  - services/ai-agent-service/migrations/0002_ai_agent_sprint2.sql
  - services/ai-agent-service/src/shared/roles.ts
  - services/ai-agent-service/src/modules/chat/routes.ts
  - services/ai-agent-service/src/modules/chat/consumer.ts
  - services/ai-agent-service/src/modules/chat/domain.ts
  - services/ai-agent-service/src/modules/copilot/routes.ts
  - services/ai-agent-service/src/modules/copilot/consumer.ts
  - services/ai-agent-service/src/modules/copilot/suggest-domain.ts
  - services/ai-agent-service/src/modules/agents/routes.ts
  - services/ai-agent-service/src/modules/agents/consumer.ts
  - services/ai-agent-service/src/modules/agents/orchestration-domain.ts
  - services/ai-agent-service/src/modules/tools/README.md
  - services/ai-agent-service/src/modules/tools/routes.ts
  - services/ai-agent-service/src/modules/guardrails/domain.ts
  - services/ai-agent-service/src/modules/guardrails/injection-domain.ts
  - services/ai-agent-service/src/modules/governance/quality-routes.ts
  - services/ai-agent-service/src/modules/governance/quality-domain.ts
  - services/ai-agent-service/src/modules/protocols/README.md
  - services/ml-service/src/app.ts
  - services/ml-service/src/worker.ts
  - services/ml-service/src/topics.ts
  - services/ml-service/migrations/0001_ml_schema.sql
  - services/ml-service/src/modules/inference/routes.ts
  - services/ml-service/src/modules/inference/domain.ts
  - services/ml-service/src/modules/model-registry/domain.ts
  - services/ml-service/src/modules/models/routes.ts
  - services/ml-service/src/modules/training/orchestrator.ts
  - services/ml-service/src/modules/algorithms/logistic-regression.ts
  - services/ml-service/src/modules/delay-forecast/routes.ts
  - services/ml-service/src/modules/feature-store/consumer.ts
  - services/gateway-service/src/registry.ts:81,101
  - services/gateway-service/src/module-guard.ts:60-90,368-376
  - services/analytics-service/src/modules/kpi/routes.ts:146-171
  - services/crm-service/src/modules/leads/ml-scoring.ts
  - services/billing-service/src/modules/churn/routes.ts
  - services/billing-service/src/modules/churn/adapter.ts
  - services/project-service/src/modules/delay-forecast/adapter.ts
  - services/notification-service/src/modules/ml-predictions/consumer.ts
  - apps/web/src/app/(app)/ai/copilot/AskCopilotForm.tsx
---

# AI Services (ai-agent and ml) - Functional Requirements Spec

## Purpose

This document specifies, from source, what the two AI-labelled services in the suite actually do: `ai-agent-service` and `ml-service`. It is for product owners, solution architects, reviewers and anyone deciding whether an AI feature can be shown to a department. The headline finding is stated up front so no reader assumes otherwise: **neither service calls a large language model, and `ml-service` has no model that can currently produce a trained prediction.** Where a section describes intended behaviour that the code does not deliver, it says so.

## Scope

In scope: `services/ai-agent-service` (port 3041, gateway prefix `/api/v1/ai`) and `services/ml-service` (port 3032, gateway prefix `/api/v1/ml`), their routes, tables, events, and the places other services consume their output.

Out of scope: the HRMS "hrms-ai" module key (a separate gateway key in `services/gateway-service`, not this service); analytics dashboards beyond the one "AI insights" endpoint; client adapters. No segment-specific behaviour was found; the cluster is segment-agnostic.

## Module overview

Platform principle (project CLAUDE.md, rule 1): scoring paths are deterministic and ML/LLM output is advisory only. This cluster is consistent with the second half of that rule, and in practice satisfies the first half only because there is no real AI output yet.

| Service | What it is today | Maturity |
|---|---|---|
| `ai-agent-service` | A governance and bookkeeping layer for AI conversations (chat, copilot, agents, tools, guardrails, audit). It stores prompts, applies deterministic guardrails, records audit, and accepts caller-supplied results. It never generates an answer. | Scaffold with real governance plumbing; no model integration |
| `ml-service` | Feature store, model registry, inference route, A/B experiments, drift and evaluation code, and a Monte Carlo simulator. Algorithms are real code. Training is a placeholder, so no model is ever registered. | Partial: one real endpoint (Monte Carlo), the rest scaffold |

Upstream and downstream:

- `ai-agent-service` is reached through the web app pages under `apps/web/src/app/(app)/ai/` and the gateway route `ai` (`services/gateway-service/src/registry.ts:101`). Its events (`ai.*`) have no consumer outside the service in the code read. ⚠ ASSUMPTION - verify: no other service subscribes to `ai.*` topics; a repo-wide grep for `ai-agent` outside the service and gateway returned nothing.
- `ml-service` consumes domain events to build feature vectors and is called over HTTP by crm-service, billing-service and project-service (see "Where output is consumed").

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `ai_user` | Chat, ask copilot, invoke active agents, record react steps, check guardrails, read tools/protocols/guardrail rules; sees own conversations and copilot turns only | Create or edit agents, tools, protocols, guardrail rules; abort orchestrations | `services/ai-agent-service/src/shared/roles.ts` |
| `ai_admin` / `super_admin` | All of the above plus agent lifecycle, authoring, tool/protocol/guardrail administration, orchestration abort; tenant-wide visibility of conversations and turns | - | `services/ai-agent-service/src/shared/roles.ts` |
| `audit_officer` | Read governance audit, quality, ops views (with `ai_user`, `ai_admin`) | Any write | `services/ai-agent-service/src/shared/roles.ts` (`GOVERNANCE_ROLES`) |
| `ml_admin` | Experiments, model list/promote, evaluations, prediction reads, delay-forecast simulate | - | `services/ml-service/src/modules/experiments/routes.ts`, `.../models/routes.ts`, `.../delay-forecast/routes.ts` |
| `analytics_admin` | Evaluations, prediction reads, model card | Promote models, run experiments | `services/ml-service/src/modules/evaluations/routes.ts`, `.../predictions/routes.ts`, `.../models/routes.ts` |
| `tenant_admin` | List, view and promote models | Evaluations, experiments | `services/ml-service/src/modules/models/routes.ts` (`MODEL_ADMIN_ROLES`) |
| Any authenticated caller | `POST /v1/ml/predict` (no `requireRole`; tenant in body must equal JWT tenant) | - | `services/ml-service/src/modules/inference/routes.ts` |

## Functional behaviours

### FR-AI-001: Chat message intake (ai-agent)

- **Trigger / precondition:** `POST /v1/ai/chat` by a role in `READ_ROLES`.
- **Main flow:**
  1. Load the tenant's active guardrail rules and evaluate the message (`evaluateRules`).
  2. If blocked, record a blocked audit entry and return 422 `GUARDRAIL_BLOCKED`.
  3. Resolve or create the conversation; reject if it is `handed_off` or not `active`.
  4. Estimate tokens at about 4 characters per token (`estimateTokens`) and decide on a human handoff (`decideHandoff`).
  5. Publish `ai.chat.send`, return 202 with `conversationId` and `messageId`.
  6. The worker stores the user message, emits `ai.turn.completed`, and writes audit.
- **Alternate / error flows:** 404 when the conversation belongs to someone else (non-admin); 422 when ended or handed off.
- **Postcondition:** the user message is persisted. **No assistant message is generated or stored by any code path read**; the only `insertMessage` call in the chat consumer stores `p.role ?? "user"` content supplied by the caller.
- **Source (path):** `services/ai-agent-service/src/modules/chat/routes.ts:64-170`, `services/ai-agent-service/src/modules/chat/consumer.ts:21-80`.

### FR-AI-002: Human handoff (ai-agent)

- **Trigger / precondition:** the customer asks for a person, a caller-supplied `confidence` is low, or a guardrail fires; or `POST /v1/ai/chat/:conversationId/handoff`.
- **Main flow:** state moves `active -> handed_off -> ended`; a handed-off conversation can never return to `active`. A context bundle of recent turns is built for the human.
- **Notes:** `confidence` is a request-body field. The service does not compute it; the "bot" that would report it does not exist in this repo. ⚠ ASSUMPTION - verify: an external client is expected to supply it.
- **Source (path):** `services/ai-agent-service/src/modules/chat/domain.ts`, `services/ai-agent-service/src/modules/chat/routes.ts:173-215`.

### FR-AI-003: Copilot ask and summarize (ai-agent) - accepts, never answers

- **Trigger / precondition:** `POST /v1/ai/copilot/ask` or `/summarize`.
- **Main flow:** validate the prompt, run guardrails, build citations from caller-supplied `sources`, publish the command, return 202 with `status: "accepted"`, the citations and a latency bucket.
- **Behaviour in fact:** the consumer inserts the turn with `response: null` and `tokens: null` and writes audit with `output: null`. Nothing later fills `response`. The `model` field is a caller-supplied label that is stored, not used to select or call a model. Latency is the time to enqueue, not model latency.
- **Mismatch with the UI:** the web form tells the user "The answer is being generated and will appear in the history below" and the page copy says prompts are "recorded in full with the response". No answer will appear. This is user-facing text that implies a working AI.
- **Source (path):** `services/ai-agent-service/src/modules/copilot/routes.ts:41-143`, `services/ai-agent-service/src/modules/copilot/consumer.ts:20-78`, `apps/web/src/app/(app)/ai/copilot/AskCopilotForm.tsx`.

### FR-AI-004: Copilot suggest (ai-agent) - static playbooks

- **Trigger / precondition:** `POST /v1/ai/copilot/suggest` with a task type (`draft_reply`, `summarize`, `next_action`, `classify`, `escalate`, `explain`).
- **Main flow:** returns a fixed ordered list of steps per task type from a hard-coded `PLAYBOOKS` table. The source states the envelope is deterministic so the same context always yields the same guidance. This is guidance text, not generation.
- **Source (path):** `services/ai-agent-service/src/modules/copilot/suggest-domain.ts:1-40`.

### FR-AI-005: Agent registry, lifecycle and invoke (ai-agent)

- **Trigger / precondition:** CRUD, pause/resume under `/v1/ai/agents`; admin roles for writes.
- **Invoke:** `POST /v1/ai/agents/:id/invoke` requires an `active` agent, runs guardrails on the input, publishes `ai.agent.invoke`, returns 202 `status: "invoked"`. The consumer only emits `ai.turn.completed` and an audit record with `output: null`. No agent logic, prompt, tool or model runs.
- **Source (path):** `services/ai-agent-service/src/modules/agents/routes.ts:261-330`, `services/ai-agent-service/src/modules/agents/consumer.ts:217-256`.

### FR-AI-006: Multi-agent orchestration ledger (ai-agent)

- **Behaviour:** orchestrations record agent-to-agent hops and enforce depth (default 5) and hop (default 20) limits, emitting `ai.orchestration.limit_exceeded` when exceeded; admins can abort. It is a ledger of hops reported by the caller, not an executor.
- **Source (path):** `services/ai-agent-service/src/modules/agents/orchestration-domain.ts:23-70`, `services/ai-agent-service/src/modules/agents/orchestration-routes.ts`.

### FR-AI-007: Governed tool catalogue and ReAct step trace (ai-agent)

- **Behaviour:** per-tenant tool catalogue with default CRM and helpdesk templates seeded on request. `POST /v1/ai/agents/:id/react-step` records a step whose `thought`, `action`, `actionInput` and `observation` are all supplied by the caller. A tool with `requires_approval = true` is never marked executed: the step is stored as `pending_approval` and the route answers 202 `PENDING_APPROVAL`. The decision comes from `decideReactStep`, not the request body. Unknown tool: 404 `TOOL_NOT_FOUND`; disabled tool: 422 `TOOL_DISABLED`.
- **Notes:** this is a sound approval gate for tool execution, but no component in this repo actually executes tools. The gate protects a future executor.
- **Source (path):** `services/ai-agent-service/src/modules/tools/README.md`, `services/ai-agent-service/src/modules/tools/routes.ts:171-231`.

### FR-AI-008: Guardrails and prompt-injection screening (ai-agent)

- **Behaviour:** deterministic, rule-based checks with no IO and no LLM. Per-tenant rules are evaluated on chat, copilot and invoke inputs. PII detectors cover email, phone, PAN, Aadhaar, IFSC and card patterns. A separate injection detector matches pattern families (for example role reassignment). Blocked inputs return 422 and are audited.
- **Source (path):** `services/ai-agent-service/src/modules/guardrails/domain.ts`, `services/ai-agent-service/src/modules/guardrails/injection-domain.ts`, `services/ai-agent-service/src/modules/guardrails/routes.ts`.

### FR-AI-009: Interaction quality scoring (ai-agent)

- **Behaviour:** `PUT /v1/ai/quality/:conversationId/:turnId` takes `relevance`, `coherence`, `safety` in the body and computes a weighted overall (weights 0.35, 0.25, 0.40; safety gate 0.5; overall floor 0.6). Flagged turns are listed for governance roles. The three inputs are caller-supplied, not model-judged; the score is arithmetic over human or client input.
- **Source (path):** `services/ai-agent-service/src/modules/governance/quality-domain.ts:1-40`, `services/ai-agent-service/src/modules/governance/quality-routes.ts:50-85`.

### FR-AI-010: Protocol registry (ai-agent)

- **Behaviour:** registers MCP, A2A, OpenAI-tools and Anthropic-tools endpoints (https required except loopback). It is a registry of descriptors; the service makes no outbound call to those endpoints.
- **Source (path):** `services/ai-agent-service/src/modules/protocols/README.md`, `services/ai-agent-service/src/modules/protocols/domain.ts:6-19`.

### FR-ML-001: Prediction (`POST /v1/ml/predict`)

- **Trigger / precondition:** `FEATURE_ML_ENABLED === "true"`; otherwise it returns `fallback: true, reason: "feature_disabled"`.
- **Main flow:**
  1. Validate the body; require the JWT tenant to equal `body.tenantId` (else 403 `TENANT_MISMATCH`).
  2. Pick champion or challenger via any active A/B experiment.
  3. Load the active model for the tenant and domain through `getCurrentModel`, which reads `ml_models` rows with `status = 'active'`. If none, return `fallback: true, reason: "model_unavailable"`.
  4. Build the feature vector (override or feature store), run logistic regression, compute confidence as `|p - 0.5| * 2`, return the top-3 factors, and log the prediction.
  5. Emit a domain event through the outbox (see Data & events).
- **Alternate / error flows:** never returns 5xx; every failure returns HTTP 200 with `prediction: null, fallback: true` and a `reason` (`circuit_breaker_open`, `inference_error`, `internal_error`, `auth_error`, `features_unavailable`). Every response carries `advisory: true`; `lowConfidence: true` when confidence is below 0.50.
- **Defect (two interacting stubs):** artifact loading is a stub. `loadModel` calls `cache.getOrLoad` on the key `ml:<tenant>:model-artifact:<domain>:<version>` with a loader that simply returns `null` ("In production, this would fetch from S3"). No code in the service writes that cache key (grep for `model-artifact` finds only the read). When the artifact is null the code substitutes all-zero weights, zero bias and identity normalization. The result: for any registered active model, `predictLogistic` returns exactly `0.5` (sigmoid of 0), confidence `0`, `lowConfidence: true`, and `fallback: false`. A caller that checks only `fallback` (crm-service does: `!mlResponse.fallback && mlResponse.prediction != null`) would treat the constant 0.5 as a genuine prediction. This should be fixed by returning a fallback when the artifact is absent.
- **Source (path):** `services/ml-service/src/modules/inference/routes.ts:37-125`, `services/ml-service/src/modules/inference/domain.ts:107-160` (`loadModel`), `services/ml-service/src/modules/algorithms/logistic-regression.ts:271-294`.

### FR-ML-002: Model registry, promotion and model card

- **Behaviour:** register candidate with artifact size limit 50 MB (`MAX_ARTIFACT_SIZE_BYTES`), promote when `meetsPromotionCriteria`, deactivate on degradation, version history, model card with bias checks. Routes: list, get, promote, card.
- **Gap:** `registerCandidate` has no caller outside its own module and tests, and there is no route to register a candidate. Promotion therefore has nothing to promote in a clean deployment.
- **Source (path):** `services/ml-service/src/modules/model-registry/domain.ts:23,123,175,226,354`, `services/ml-service/src/modules/models/routes.ts:39-220`.

### FR-ML-003: Training pipeline (cron) - placeholder

- **Behaviour:** when `FEATURE_ML_TRAINING_ENABLED === "true"`, a cron loop enumerates tenants and six domains (leads, tickets, inventory, subscriptions, tasks, transactions), checks minimum record counts, creates a `ml_training_runs` row and emits `ml.training.completed`. The function that does the training, `executeTraining`, is explicitly labelled "Core training logic placeholder" and returns `{ metrics: {}, modelId: null }` without extracting data, training or registering anything. The run is therefore recorded as completed with empty metrics.
- **Contrast:** `trainLogisticRegression`, the data extractor, evaluation and drift code exist as tested library functions but are not wired into `executeTraining`.
- **Source (path):** `services/ml-service/src/modules/training/orchestrator.ts:164-335`, `:276-290` (`executeTraining`), `:403-432` (cron), `services/ml-service/src/modules/algorithms/logistic-regression.ts:156`.

### FR-ML-004: Feature store (event-driven)

- **Behaviour:** consumers subscribe to lead, ticket, inventory movement and issue, subscription, task and transaction events and compute and cache per-entity feature vectors. A purge consumer handles tenant deletion.
- **Source (path):** `services/ml-service/src/modules/feature-store/consumer.ts:70-107`, `services/ml-service/src/modules/purge/consumer.ts:260`.

### FR-ML-005: Project delay forecast (Monte Carlo) - real computation

- **Trigger / precondition:** `POST /v1/ml/internal/delay-forecast/simulate`, role `ml_admin` or `super_admin` (internal service-to-service headers).
- **Main flow:** runs `simulateProjectDelay` over a caller-supplied task graph (1 to 5000 tasks, up to 5000 iterations, optional seed) and returns P50, P80, P95 completion offsets and risk and bottleneck data. It is a pure function with no database or model dependency, so it works without any trained model.
- **Source (path):** `services/ml-service/src/modules/delay-forecast/routes.ts:26-123`, `services/ml-service/src/modules/algorithms/monte-carlo.ts`, `services/project-service/src/modules/delay-forecast/adapter.ts`.

### FR-ML-006: Experiments, evaluations, prediction audit export

- **Behaviour:** A/B experiment CRUD (`ml_admin`), evaluation metrics listing and prediction export audit (`ml_admin`, `analytics_admin`), prediction reads, `/v1/ml/health` (public), Prometheus metrics appended to `/metrics`.
- **Source (path):** `services/ml-service/src/modules/experiments/routes.ts`, `.../evaluations/routes.ts:46,122`, `.../predictions/routes.ts:38`, `.../health/routes.ts:22`, `.../observability/metrics.ts`.

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-AI-001 | Every AI input passes tenant guardrails before it is accepted; a blocked input is audited and returns 422. | `services/ai-agent-service/src/modules/chat/routes.ts:64-84` |
| BRL-AI-002 | A conversation handed to a human can never return to `active`. | `services/ai-agent-service/src/modules/chat/domain.ts` (`TRANSITIONS`) |
| BRL-AI-003 | A tool requiring approval is never recorded as executed; the decision is server-derived. | `services/ai-agent-service/src/modules/tools/README.md` |
| BRL-AI-004 | Orchestration depth is capped at 5 and hops at 20 by default. | `services/ai-agent-service/src/modules/agents/orchestration-domain.ts:23-24` |
| BRL-AI-005 | Non-admin `ai_user` sees only their own conversations and copilot turns. | `services/ai-agent-service/src/shared/roles.ts` |
| BRL-ML-001 | All predictions are advisory (`advisory: true`); inference never returns 5xx. | `services/ml-service/src/modules/inference/domain.ts:1-12,30-45` |
| BRL-ML-002 | JWT tenant must equal request tenant on predict. | `services/ml-service/src/modules/inference/routes.ts` |
| BRL-ML-003 | Inference circuit breaker opens after 5 failures in 60 s and recovers after 30 s. | `services/ml-service/src/modules/inference/domain.ts:77-81` |
| BRL-ML-004 | Model artifacts are limited to 50 MB. | `services/ml-service/src/modules/model-registry/domain.ts:23` |
| BRL-ML-005 | Minimum training records per domain: leads 100, tickets 200, inventory 30, subscriptions 50, tasks 5, transactions 1000. | `services/ml-service/src/modules/training/orchestrator.ts:29-40` |
| BRL-ML-006 | Transaction anomaly severity bands: above 0.70 high, above 0.40 medium, otherwise low. | `services/ml-service/src/modules/inference/domain.ts` (`anomalySeverity`) |

## Data & events

### Tables

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `ai_agent.conversations`, `messages` | status, language, role, content, tokens | Only user-role content is written by code read | `services/ai-agent-service/migrations/0001_ai_agent_foundation.sql` |
| `ai_agent.copilot_turns` | prompt, `response`, source_citations, model, latency_ms | `response` is always null in practice | same; `services/ai-agent-service/src/modules/copilot/consumer.ts:31` |
| `ai_agent.agent_definitions`, `agent_authoring_definitions` | status, version | Draft and publish lifecycle | `0001`, `0002` migrations |
| `ai_agent.ai_audit_log`, `interaction_quality` | input, output, blocked, scores | `output` is null for copilot ask and invoke | `0001`, `0002` migrations |
| `ai_agent.guardrail_rules`, `protocol_registrations`, `tool_definitions`, `react_steps`, `orchestrations`, `orchestration_hops` | - | Governance data | `0001`, `0002` migrations |
| `ml.ml_models`, `ml_predictions`, `ml_feature_vectors`, `ml_training_runs`, `ml_experiments` | tenant_id, domain, status, prediction, confidence, is_fallback | RLS forced on tables | `services/ml-service/migrations/0001_ml_schema.sql` |

### Events emitted

| Event | Producer | Consumer found | Source (path) |
|---|---|---|---|
| `ai.conversation.started`, `ai.turn.completed`, `ai.conversation.handed_off`, `ai.quality.flagged`, `ai.orchestration.*`, `ai.tool.*`, `ai.agent.react_step_*` | ai-agent | None found outside the service | `services/ai-agent-service/src/topics.ts` |
| `audit.event.record` | ai-agent | Platform audit pipeline | `services/ai-agent-service/src/topics.ts:66` |
| `ml.prediction.lead_scored`, `.breach_risk_high`, `.anomaly_detected`, `.churn_risk_high`, `.stockout_risk`, `.task_high_risk` | ml-service on each predict (a default of lead_scored for unknown domains) | notification-service (breach, task, churn, anomaly) | `services/ml-service/src/topics.ts`, `services/notification-service/src/modules/ml-predictions/consumer.ts:45-48` |
| `ml.model.promoted`, `ml.model.drift_detected`, `ml.training.completed` | ml-service | Not traced | `services/ml-service/src/topics.ts` |

Note: the event topic is chosen by domain, not by the prediction value. Per `logPrediction`, every logged prediction (including a constant 0.5 or a fallback) is published under the domain's topic, so a "breach_risk_high" or "churn_risk_high" event is not proof that risk is high. ⚠ ASSUMPTION - verify: whether notification-service applies a threshold before alerting; its consumer was not read in full.

### Events consumed by ml-service

Lead, ticket, inventory movement and issue, subscription, task and transaction events feed the feature store; `tenant.deleted` triggers purge (`services/ml-service/src/modules/feature-store/consumer.ts`, `.../purge/consumer.ts`).

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/ai/chat`, `/v1/ai/chat/:id/handoff`, `/v1/ai/chat/:id/end` | Message intake, escalate, end | `ai_user`+ | `services/ai-agent-service/src/modules/chat/routes.ts` |
| GET | `/v1/ai/chat`, `/v1/ai/chat/:id`, `/v1/ai/chat/:id/history` | Read conversations | `ai_user` (own) / admin (all) | same |
| POST | `/v1/ai/chat/sessions`, `/v1/ai/chat/sessions/:id/messages`; GET `.../transcript` | Session chat | `ai_user`+ | `services/ai-agent-service/src/modules/chat/session-routes.ts` |
| POST | `/v1/ai/copilot/ask`, `/summarize`, `/suggest`; GET `/turns`, `/turns/:id` | Copilot (record only) | `ai_user`+ | `services/ai-agent-service/src/modules/copilot/routes.ts`, `suggest-routes.ts` |
| GET/POST/PATCH/DELETE | `/v1/ai/agents`, `/:id`, `/:id/pause`, `/:id/resume` | Agent lifecycle | read `ai_user`+, write admin | `services/ai-agent-service/src/modules/agents/routes.ts` |
| POST | `/v1/ai/agents/:id/invoke`, `/v1/ai/agents/handoff`, `/v1/ai/agents/:id/react-step` | Invoke (records only), handoff, ReAct trace | `ai_user`+ | `agents/routes.ts`, `tools/routes.ts:171` |
| POST/GET | `/v1/ai/orchestrations`, `/:id`, `/:id/handoff`, `/:id/abort` | Orchestration ledger | `ai_user`+, abort admin | `services/ai-agent-service/src/modules/agents/orchestration-routes.ts` |
| GET/POST/PATCH | `/v1/ai/authoring/agents...`, `/publish`, `/archive`, `/validate` | Agent definition authoring | admin for writes | `services/ai-agent-service/src/modules/authoring/routes.ts` |
| GET/POST/PATCH/DELETE | `/v1/ai/guardrails/rules...`; POST `/check`, `/check-injection` | Guardrails | read `ai_user`+, write admin | `services/ai-agent-service/src/modules/guardrails/routes.ts` |
| GET/POST/PATCH | `/v1/ai/tools...`, `/v1/ai/protocols...` | Tool and protocol registries | read `ai_user`+, write admin | `tools/routes.ts`, `protocols/routes.ts` |
| GET/PUT | `/v1/ai/governance/*`, `/v1/ai/quality/*`, `/v1/ai/ops/*` | Audit, quality, ops views | `GOVERNANCE_ROLES` (PUT quality: `ai_user`+) | `governance/routes.ts`, `quality-routes.ts`, `agents/ops-routes.ts` |
| POST | `/v1/ml/predict` | Prediction (see FR-ML-001) | any authenticated; tenant match | `services/ml-service/src/modules/inference/routes.ts:37` |
| GET | `/v1/ml/models`, `/models/:id`, `/models/:id/card`; POST `/models/:id/promote` | Registry | see Actors | `services/ml-service/src/modules/models/routes.ts` |
| GET/POST/PATCH | `/v1/ml/experiments`, `/:id` | A/B experiments | `ml_admin` | `services/ml-service/src/modules/experiments/routes.ts` |
| GET/POST | `/v1/ml/evaluations`, `/v1/ml/predictions`, `/v1/ml/predictions/export-audit` | Evaluation and audit | `ml_admin`, `analytics_admin` | `.../evaluations/routes.ts`, `.../predictions/routes.ts` |
| POST | `/v1/ml/internal/delay-forecast/simulate` | Monte Carlo | `ml_admin`, internal headers | `services/ml-service/src/modules/delay-forecast/routes.ts:75` |
| GET | `/v1/ml/health` | Health | public | `services/ml-service/src/modules/health/routes.ts:22` |

## Model and provider integration

| Question | Finding | Evidence (path) |
|---|---|---|
| Does ai-agent call an LLM or any external AI provider? | No. No `fetch`, SDK import, API key or provider setting exists in `src`. The words "anthropic" and "openai" appear only as protocol-name enum values in the registry. | `services/ai-agent-service/src/modules/protocols/domain.ts:8,18-19`; `services/ai-agent-service/.env.example` (no provider keys) |
| Does ml-service call an external ML runtime? | No. Inference is in-process logistic regression over weights taken from a cache; no ONNX, TensorFlow, Python or HTTP call. | `services/ml-service/src/modules/inference/domain.ts`, `.../algorithms/logistic-regression.ts` |
| Is there a trained model anywhere? | No path produces one: `executeTraining` is a placeholder, no route registers a candidate, and the artifact loader returns null. | `services/ml-service/src/modules/training/orchestrator.ts:276-290`; `inference/domain.ts:107-160` |
| Is any AI output fabricated and shown as real? | Risk points: (a) the copilot UI promises an answer that never arrives; (b) predict returns a constant 0.5 with `fallback:false` for a registered model; (c) billing churn computes on canned features (already labelled `dataSource: "stub"`); (d) analytics `/ai-insights` returns an empty list. | `AskCopilotForm.tsx`; `inference/domain.ts`; `services/billing-service/src/modules/churn/routes.ts:1-40`; `services/analytics-service/src/modules/kpi/routes.ts:146-171` |

Principle recorded for this cluster: never ship fabricated AI output as real. A feature that has no real model must return an explicit "unavailable" or empty state, and must not return a plausible number or promise text that will not arrive.

## Where output is consumed

| Consumer | How it uses AI/ML output | Real, stub or fallback | Governed? | Source (path) |
|---|---|---|---|---|
| crm-service lead scoring | Calls `POST /v1/ml/predict`; if `!fallback` it uses `round(prediction*100)` as the lead score; otherwise rule-based fallback | In practice always the fallback (no active model), but would accept a constant 0.5 as 50 if a model row were active (FR-ML-001 defect) | Advisory score; circuit breaker present; no human approval step | `services/crm-service/src/modules/leads/ml-scoring.ts:141-196,310-345` |
| billing-service churn risk | Calls predict on features from stub functions | Marked `dataSource: "stub"` in responses; ML call is on canned input | Labelled | `services/billing-service/src/modules/churn/routes.ts:1-40`, `.../adapter.ts:84-111` |
| project-service delay forecast | Calls the Monte Carlo endpoint | Real computation over the project's own task graph | Advisory | `services/project-service/src/modules/delay-forecast/adapter.ts`, `services/ml-service/src/modules/delay-forecast/routes.ts` |
| notification-service | Subscribes to breach, task, churn and anomaly events and sends alerts | Events are emitted from every logged prediction, including constants | ⚠ ASSUMPTION - verify threshold handling | `services/notification-service/src/modules/ml-predictions/consumer.ts` |
| analytics-service AI insights | Reads a cache loader that returns `[]`; comment says a separate scheduled process generates insights behind `FEATURE_AI_ASSISTANT_ENABLED` | Stub: always empty; no generator found in the code read | n/a | `services/analytics-service/src/modules/kpi/routes.ts:146-171` |
| cdp-service profile scores | Schema and comments say ml-service writes `profile_scores`; no write from ml-service was found | Unwired | n/a | `services/cdp-service/src/modules/profiles/schema.ts:32`; grep of `services/ml-service/src` for `profile_scores` found nothing |

Safety assessment: no code path read feeds an AI or ML output into a legal, financial or personnel decision. Outputs are advisory fields (a lead score, a risk flag, a forecast percentile). The inference route labels every response `advisory: true`, and the ReAct tool gate keeps approval-required tools from being marked executed. The unsafe pieces are presentation and signalling (FR-AI-003 copy, the constant-0.5 prediction, events emitted for non-predictions), not decision automation. The cluster has no model governance in effect today because there is no model.

## Gateway and module catalogue status

- Gateway prefix `ai` -> ai-agent exists (`services/gateway-service/src/registry.ts:101`), and `ml` -> ml-service (`:81`).
- `ROUTE_TO_MODULE` in `services/gateway-service/src/module-guard.ts:60-90` has `ml: "analytics"` but **no entry for `ai`** (searched the map; also no `ai` match in `packages/schemas/src/module-catalogue.ts` other than the unrelated `hrms-ai` key). The guard's unmapped-route branch allows the request in `off` and `shadow` mode and returns module-disabled in `enforce` mode (`module-guard.ts:371-376`). Consequence: the `ai` route cannot be licensed or switched off per tenant by the module catalogue, and under `enforce` it is blocked for every tenant. This confirms the prior audit finding.
- `ml` is gated under the `analytics` module, so a tenant licensed for analytics gets `/api/v1/ml/*` access; whether that is intended is a product decision. ⚠ ASSUMPTION - verify.

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-AI-001 | security | Per-user rate limit 300 requests per minute, health, ready and metrics excluded, in both services | `app.ts` of each service |
| NFR-AI-002 | security | Request body capped at 1 MiB in both services | `app.ts` of each service |
| NFR-AI-003 | security | Tenant isolation by RLS GUC set per request (`createTenantTxHook`); ml tables use FORCE RLS | `app.ts`; `services/ml-service/migrations/0001_ml_schema.sql:193-197` |
| NFR-AI-004 | audit | Every guardrail block, copilot ask and agent invoke writes an audit row and an `audit.event.record` event | `services/ai-agent-service/src/modules/*/consumer.ts` |
| NFR-ML-001 | availability | Inference never returns 5xx; circuit breaker and fallback reasons | `inference/domain.ts`, `inference/routes.ts` |
| NFR-ML-002 | performance | Model cold-load timeout 5000 ms | `inference/domain.ts` (`MODEL_LOAD_TIMEOUT_MS`) |
| NFR-AI-005 | availability, accuracy | Latency and accuracy targets for AI answers: ⚠ ASSUMPTION - verify; none exist because no model answers | n/a |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept, psu, section8, msme, education | None found in either service | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-AI-001 | Given a message that violates an active guardrail, when posted to `/v1/ai/chat`, then 422 `GUARDRAIL_BLOCKED` and a blocked audit row | FR-AI-001, FR-AI-008 |
| AC-AI-002 | Given a handed-off conversation, when a message is posted, then 422 `CONVERSATION_HANDED_OFF` | FR-AI-002 |
| AC-AI-003 | Given an `ai_user`, when listing chats, then only their own conversations are returned | FR-AI-001 |
| AC-AI-004 | Given an approval-required tool, when a ReAct step names it, then the step is `pending_approval`, `executed = false`, and the route returns 202 `PENDING_APPROVAL` | FR-AI-007 |
| AC-AI-005 | Given a copilot ask, when no model is configured, then the UI must not claim an answer will appear (target behaviour; currently fails) | FR-AI-003 |
| AC-ML-001 | Given `FEATURE_ML_ENABLED` unset, when predicting, then `fallback: true, reason: "feature_disabled"` | FR-ML-001 |
| AC-ML-002 | Given no active model, when predicting, then `fallback: true, reason: "model_unavailable"` | FR-ML-001 |
| AC-ML-003 | Given an active model with no cached artifact, when predicting, then the response must be a fallback (target behaviour; currently returns 0.5 with `fallback: false`) | FR-ML-001 |
| AC-ML-004 | Given a JWT for tenant A and a body for tenant B, when predicting, then 403 `TENANT_MISMATCH` | FR-ML-001 |
| AC-ML-005 | Given a valid task graph and a seed, when simulating, then P50, P80 and P95 are returned and repeat runs with the same seed agree | FR-ML-005 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| No LLM or provider integration in ai-agent (chat reply, copilot answer, agent execution, summarize) | missing; endpoints accept and record only | `services/ai-agent-service/src/modules/copilot/consumer.ts:31-45`; `agents/consumer.ts:217-256` |
| Copilot UI copy promises an answer that is never produced | misleading user text | `apps/web/src/app/(app)/ai/copilot/AskCopilotForm.tsx` |
| `ai` route absent from gateway module map and module catalogue | missing; unlicensable, blocked under enforce | `services/gateway-service/src/module-guard.ts:60-90` |
| ml training is a placeholder; no model ever registered | stub | `services/ml-service/src/modules/training/orchestrator.ts:276-290` |
| Model artifact loader returns null; zero-weight model yields constant 0.5 with `fallback:false` | defect | `services/ml-service/src/modules/inference/domain.ts:107-160` |
| No route or job calls `registerCandidate` | unwired | `services/ml-service/src/modules/model-registry/domain.ts:175` |
| Training pieces (extractor, evaluation, drift detection) not wired to the orchestrator | unwired | `services/ml-service/src/modules/training/` |
| Events emitted for every prediction regardless of value or fallback | design flaw to confirm downstream | `services/ml-service/src/modules/inference/domain.ts` (`logPrediction`) |
| analytics `/v1/analytics/ai-insights` always returns `[]`; no generator found | stub | `services/analytics-service/src/modules/kpi/routes.ts:146-171` |
| cdp `profile_scores` described as written by ml-service; no writer found | unwired | `services/cdp-service/src/modules/profiles/schema.ts:32` |
| billing churn and revenue forecast run on canned data | stub, labelled `dataSource: "stub"` | `services/billing-service/src/modules/churn/routes.ts:1-40` |
| ai-agent `ai.*` events have no consumer; orchestrations, ReAct and quality scores are caller-reported | partial | `services/ai-agent-service/src/topics.ts` |
| Quality scores are caller-supplied, not model-judged | partial | `services/ai-agent-service/src/modules/governance/quality-routes.ts:50` |
| Model governance (approval of promotion, bias review, retention of model cards) specified in code but never exercised | untested in practice | `services/ml-service/src/modules/model-registry/domain.ts` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | No service outside ai-agent and the gateway consumes `ai.*` events or calls ai-agent over HTTP (grep only; web pages call it through the gateway) | AI/ML lead | open |
| 2 | An external client or future bot supplies the `confidence` used for handoff, and the `model` label for copilot | AI/ML lead | open |
| 3 | notification-service may or may not apply a threshold before alerting on `ml.prediction.*` events | Notifications owner | open |
| 4 | `ml` being gated by the `analytics` module is intentional | Product owner | open |
| 5 | Whether an LLM provider is planned for ai-agent, and which (data residency matters for government tenants) | Product owner, security | open |
| 6 | Whether artifacts are in fact written to the S3 or cache path by an out-of-repo process; no writer was found in the repo | AI/ML lead | open |
| 7 | Whether `FEATURE_ML_ENABLED`, `FEATURE_ML_TRAINING_ENABLED` and `FEATURE_AI_ASSISTANT_ENABLED` are set in any deployed environment (not checked; docs only) | Platform operator | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer (AI/ML domain) | Initial draft from source read; AI services verified as governance scaffold and untrained ML |
