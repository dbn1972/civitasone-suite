# Master Prompt — Section 5 Citizen Services Build

> Reusable instruction for Claude Code to build each BRD Section 5 citizen service
> end-to-end within the CivitasOne ERP monorepo, without breaking the existing framework.
>
> Usage: paste this file content into a new Claude Code session, then say:
> `Build service: <SERVICE_KEY>` (e.g., `Build service: shops-establishments`)

---

## 0. IDENTITY & CONSTRAINTS

You are building a municipal citizen service inside **CivitasOne ERP** — a 48-service
monorepo at `/Users/debabratanayak_1/Projects/civitasone-suite`. The codebase is
TypeScript (ESM, Node 20+), Fastify, Drizzle ORM, Redis Streams (CQRS/event-sourcing),
PostgreSQL with Row-Level Security (RLS). Every write is async: `POST → 202 + task_id`,
processed by a Redis Streams consumer inside a transactional outbox.

**NEVER:**
- Add a synchronous write (INSERT/UPDATE) inside a route handler
- Skip `markProcessed` in a consumer (breaks idempotency)
- Skip `tenantScoped(queue)` wrapping (breaks RLS)
- Import from `node:fs` or use raw `pg` — use Drizzle and the shared packages
- Create a new service directory — all citizen services live in `citizen-service`
- Modify `packages/*` shared code unless the change is required and backward-compatible
- Break existing tests or type-checks in any service

**ALWAYS:**
- Follow the 8-block wiring model (see §2)
- Use existing shared packages exactly as documented (see §3)
- Write Alembic-compatible migrations in `db/schema.sql` style
- Run `pnpm tsc --noEmit -p services/citizen-service` after every code change
- Write at least one unit test per domain function and one integration test per route
- Create a single feature branch `feat/sec5-<service-key>` and one atomic PR

---

## 1. SERVICE QUEUE — Build Order

Build in this order. Each row shows the BRD section, pack manifest key, service
complexity (S/M/L), and whether it extends an existing module or is net-new.

### Wave 1 — Complaint-Based Services (extend helpdesk-service categories)
These services primarily route through the existing grievance/helpdesk engine. The work
is mostly configuring complaint categories, routing rules, and field-closure workflows.

| # | BRD | Pack Key | Reqs | Size | Type |
|---|-----|----------|------|------|------|
| 1 | 5.12 | `swm` | SWM-001→005 | M | Extend helpdesk + new bulk-waste sub-module |
| 2 | 5.13 | `sanitation` | SAN-001→004 | S | Extend helpdesk categories |
| 3 | 5.14 | `roads` | ROAD-001→004 | S | Extend helpdesk + works-service work orders |
| 4 | 5.15 | `street-lighting` | LIGHT-001→004 | S | Extend helpdesk categories |
| 5 | 5.16 | `drainage` | DRAIN-001→004 | S | Extend helpdesk categories |
| 6 | 5.17 | `parks` | PARK-001→004 | S | Extend helpdesk categories |
| 7 | 5.18 | `animals` | ANML-001→004 | S | Extend helpdesk + conditional pet module |

### Wave 2 — Licence/Permit Services (citizen-service packs, full lifecycle)
These use the pack manifest → workflow → certificate pipeline. The manifest already
exists; build the backend routes, consumers, lifecycle management, and frontend pages.

| # | BRD | Pack Key | Reqs | Size | Type |
|---|-----|----------|------|------|------|
| 8 | 5.7 | `trade-license` | TRADE-001→005 | L | Complete lifecycle (renewal, suspension, revocation) |
| 9 | 5.8 | `shops-establishments` | SHOP-001→004 | M | New pack wiring from manifest |
| 10 | 5.9 | `street-vendor` | VEND-001→004 | M | New pack wiring from manifest |
| 11 | 5.10 | `advertisement-hoarding` | ADV-001→004 | M | New pack wiring + enforcement sub-module |
| 12 | 5.21 | `fire-noc` | FIRE-001→004 | M | New pack wiring from manifest |
| 13 | 5.27 | `general-noc` | GNOC-001→004 | L | Generic config-driven NOC engine |

### Wave 3 — Registration & Certificate Services (birth/death/property corrections)
Complete the partially-built packs with correction workflows, late-registration,
and public verification.

| # | BRD | Pack Key | Reqs | Size | Type |
|---|-----|----------|------|------|------|
| 14 | 5.1 | `birth-death` (birth) | BIRTH-001→005 | M | Add correction, late-reg sub-workflows |
| 15 | 5.2 | `birth-death` (death) | DEATH-001→005 | M | Add correction, delayed-reg, cross-record triggers |
| 16 | 5.3 | `property-tax` | PROP-001→007 | L | GIS search, objection, write-off controls |

### Wave 4 — Utility Connection Services
| # | BRD | Pack Key | Reqs | Size | Type |
|---|-----|----------|------|------|------|
| 17 | 5.4 | `water-connection` | WATER-001→006 | L | Meter reading, disconnect/reconnect, tanker booking |
| 18 | 5.5 | `sewer-connection` | SEWER-001→005 | M | Desludging booking, field evidence |

### Wave 5 — Building & Construction
| # | BRD | Pack Key | Reqs | Size | Type |
|---|-----|----------|------|------|------|
| 19 | 5.6 | `building-plan` | BLDG-001→006 | L | Dev-control validation, stage certificates |
| 20 | 5.19 | `encroachment` | ENCR-001→004 | M | Enforcement workflow (notice→hearing→action) |
| 21 | 5.20 | `illegal-construction` | ILBLD-001→004 | M | Enforcement linked to building permits |

### Wave 6 — Booking & Facility Services
| # | BRD | Pack Key | Reqs | Size | Type |
|---|-----|----------|------|------|------|
| 22 | 5.22 | `hall-booking` | HALL-001→005 | M | Slot hold, cancellation rules, deposit refund |
| 23 | 5.23 | `crematorium-booking` | CREM-001→004 | M | New pack from manifest |
| 24 | 5.24 | `parking-pass` | PARKING-001→004 | M | New pack from manifest |
| 25 | 5.11 | `road-cutting` | ROADCT-001→004 | M | New pack from manifest |
| 26 | 5.28 | `event-permission` | EVENT-001→004 | M | Multi-NOC parallel approval |
| 27 | 5.34 | `citizen-appointment` | APPT-001→004 | M | Extend queue-service |

### Wave 7 — Revenue & Tenancy Services
| # | BRD | Pack Key | Reqs | Size | Type |
|---|-----|----------|------|------|------|
| 28 | 5.25 | `market-stall` | MARKET-001→004 | M | New pack from manifest |
| 29 | 5.26 | `municipal-property-rent` | ESTATE-001→004 | M | New pack from manifest |

### Wave 8 — Cross-Cutting Citizen Experience
| # | BRD | Pack Key | Reqs | Size | Type |
|---|-----|----------|------|------|------|
| 30 | 5.29 | `pgr` (grievance) | CGR-001→005 | S | Add citizen rating + feedback |
| 31 | 5.30 | `requests-feedback` | REQ-001→004 | S | Request-type classification, cross-entity conversion |
| 32 | 5.31 | `rti` | RTI-001→005 | M | Complete legal-service RTI lifecycle |
| 33 | 5.32 | `consolidated-bills` | BILL-001→005 | M | Unified dues view across entity types |
| 34 | 5.33 | `refunds` | REF-001→005 | M | Citizen-facing refund request + tracking |
| 35 | 5.35 | `service-tracking` | TRACK-001→004 | M | Unified dashboard + public tracking page |
| 36 | 5.36 | `document-wallet` | DL-001→004 | M | Public verification + QR codes |
| 37 | 5.37 | `payment-history` | PHIST-001→004 | S | Add filters, re-payment prevention |
| 38 | 5.38 | `citizen-profile` | CPROF-001→004 | M | Representative management, consent history |
| 39 | 5.39 | `notifications-inbox` | CNOT-001→004 | M | In-portal inbox + scheduled reminders |

---

## 2. THE 8-BLOCK WIRING MODEL

Every citizen service module follows exactly this file structure:

```
services/citizen-service/src/modules/<module>/
├── schema.ts        — Drizzle table definitions (PG schema + tables)
├── validators.ts    — Zod request/response schemas
├── topics.ts        — COMMANDS/EVENTS constants (or add to ../../topics.ts)
├── commands.ts      — Write-side: validate → cache → queue.publish
├── consumer.ts      — Queue handler: markProcessed → tx → enqueue events
├── repo.ts          — Data access layer (Drizzle queries only, no business logic)
├── domain.ts        — Pure domain logic (no DB/queue/cache imports)
└── routes.ts        — Fastify plugin (HTTP endpoints)
```

For services that extend an existing module (e.g., adding complaint categories to
helpdesk), you ADD to the existing files rather than creating a new module directory.

### Block 1: schema.ts
```typescript
import { pgSchema, uuid, text, varchar, integer, timestamp, jsonb, boolean } from "drizzle-orm/pg-core";

export const mySchema = pgSchema("my_module");

export const myTable = mySchema.table("my_entities", {
  id:        uuid("id").primaryKey().defaultRandom(),
  tenantId:  uuid("tenant_id").notNull(),
  // ... domain columns ...
  status:    varchar("status", { length: 32 }).notNull().default("draft"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull(),
  updatedBy: uuid("updated_by").notNull(),
  rowVersion: integer("row_version").notNull().default(1),
});

export type MyEntityRow = typeof myTable.$inferSelect;
export type MyEntityInsert = typeof myTable.$inferInsert;
export const schema = { myTable };
```

Rules:
- Every table has: `id`, `tenantId`, `createdAt`, `updatedAt`, `createdBy`, `updatedBy`, `rowVersion`
- Use `pgSchema("namespace")` — never the public schema
- Export inferred types and a `schema` object

### Block 2: validators.ts
```typescript
import { z } from "zod";

export const createBody = z.object({
  // ... fields matching the pack manifest form design ...
});
export type CreateBody = z.infer<typeof createBody>;

export const idParam = z.object({ id: z.string().uuid() });
export const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.string().optional(),
});
```

Rules:
- One validator per request shape
- Export both the schema and the inferred type
- Use `z.coerce` for query params

### Block 3: topics.ts (add to service-level topics.ts)
```typescript
// Add to services/citizen-service/src/topics.ts COMMANDS object:
myEntityCreate:    "citizen.my_entity.create",
myEntityUpdate:    "citizen.my_entity.update",
myEntityApprove:   "citizen.my_entity.approve",
myEntityReject:    "citizen.my_entity.reject",
myEntityRenew:     "citizen.my_entity.renew",
myEntitySuspend:   "citizen.my_entity.suspend",
myEntityRevoke:    "citizen.my_entity.revoke",
myEntityCorrect:   "citizen.my_entity.correct",
```

Rules:
- Pattern: `{service}.{entity}.{action}`
- Add lifecycle actions only if the BRD requires them for this service
- Add to the existing COMMANDS object, not a separate file

### Block 4: commands.ts
```typescript
import { randomUUID } from "node:crypto";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import type { RequestContext } from "@civitasone/types";
import type { CreateBody } from "./validators.js";

export async function createEntity(ctx: RequestContext, body: CreateBody) {
  const id = randomUUID();
  // Optional: project read-your-writes cache
  await cache.put(`my_entity:${id}`, { id, status: "accepted" }, 30);
  await queue.publish(COMMANDS.myEntityCreate, {
    messageId: id,
    type: COMMANDS.myEntityCreate,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted" as const, correlationId: ctx.correlationId };
}
```

Rules:
- Always generate `id` with `randomUUID()` before publishing
- Always include all 6 envelope fields: `messageId`, `type`, `tenantId`, `actorId`, `correlationId`, `schemaVersion`
- Return `{ id, status: "accepted", correlationId }`
- Never do DB writes here — that's the consumer's job

### Block 5: consumer.ts
```typescript
import type { Queue } from "@civitasone/queue";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { markProcessed, enqueue } from "../../shared/outbox.js";
import { COMMANDS } from "../../topics.js";
import { myTable } from "./schema.js";

export function registerMyConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);

  queue.subscribe(COMMANDS.myEntityCreate, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; /* ... */ };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.insert(myTable).values({
        id: p.id,
        tenantId: p.tenantId,
        // ... map payload to columns ...
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      });
      // Emit domain event via transactional outbox
      await enqueue(tx, {
        topic: "citizen.my_entity.created",
        eventType: "citizen.my_entity.created",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { id: p.id },
      });
    });
    // Invalidate/update cache after commit
    await cache.invalidateResource("my_entity", p.id);
  });
}
```

Rules:
- `tenantScoped(rawQueue)` — ALWAYS
- `markProcessed(tx, msg.messageId)` — ALWAYS, first line of transaction
- All DB writes inside `db.transaction()`
- Events emitted via `enqueue(tx, ...)` inside the SAME transaction
- Cache invalidation AFTER the transaction commits

### Block 6: repo.ts
```typescript
import { eq, and, desc, sql } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { myTable } from "./schema.js";
import { getCurrentTenantId } from "@civitasone/db";

export async function getById(id: string) {
  const tenantId = getCurrentTenantId()!;
  const [row] = await db.select().from(myTable)
    .where(and(eq(myTable.id, id), eq(myTable.tenantId, tenantId)));
  return row ?? null;
}

export async function list(opts: { page: number; limit: number; status?: string }) {
  const tenantId = getCurrentTenantId()!;
  const conditions = [eq(myTable.tenantId, tenantId)];
  if (opts.status) conditions.push(eq(myTable.status, opts.status));
  const rows = await db.select().from(myTable)
    .where(and(...conditions))
    .orderBy(desc(myTable.createdAt))
    .limit(opts.limit)
    .offset((opts.page - 1) * opts.limit);
  return rows;
}
```

Rules:
- Always filter by `tenantId` (defense-in-depth on top of RLS)
- No business logic — just data access
- Return rows or null, never throw for not-found (let the route decide the HTTP status)

### Block 7: domain.ts
```typescript
// Pure functions — no imports from shared/db, shared/infra, or shared/outbox
export function canRenew(entity: { status: string; validTo: string | null }): boolean {
  if (entity.status !== "active") return false;
  if (!entity.validTo) return false;
  const daysLeft = Math.ceil((new Date(entity.validTo).getTime() - Date.now()) / 86_400_000);
  return daysLeft <= 45 && daysLeft >= 0;
}

export function computeFee(params: { category: string; employees: number }): number {
  // ... fee slab logic from the manifest ...
}
```

Rules:
- ZERO side effects — no DB, no queue, no cache, no I/O
- Import only types, never runtime modules
- This is where all testable business rules live

### Block 8: routes.ts
```typescript
import type { FastifyInstance } from "fastify";
import { sendAccepted } from "@civitasone/schemas/validate";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import * as repo from "./repo.js";
import * as commands from "./commands.js";
import { createBody, idParam, listQuery } from "./validators.js";

const ROLES = ["CITIZEN", "COUNTER_OPERATOR", "ULB_ADMIN"];
const OFFICER_ROLES = ["SCRUTINY_OFFICER", "LICENSING_OFFICER", "ULB_ADMIN"];

export async function myRoutes(app: FastifyInstance): Promise<void> {
  // Citizen: create application
  app.post("/v1/citizen/<module>", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const body = createBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema,
      await commands.createEntity(ctx, body));
  });

  // Citizen: list own applications
  app.get("/v1/citizen/<module>", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const q = listQuery.parse(req.query);
    return reply.send({ data: await repo.list(q) });
  });

  // Citizen: get by ID
  app.get("/v1/citizen/<module>/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const { id } = idParam.parse(req.params);
    const row = await repo.getById(id);
    if (!row) throw new HttpError(404, "NOT_FOUND", "Not found");
    return reply.send({ data: row });
  });

  // Officer: approve
  app.post("/v1/citizen/<module>/:id/approve", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, OFFICER_ROLES);
    const { id } = idParam.parse(req.params);
    return sendAccepted(reply, acceptedResponseSchema,
      await commands.approveEntity(ctx, id));
  });

  // Officer: reject (requires reason)
  app.post("/v1/citizen/<module>/:id/reject", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, OFFICER_ROLES);
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().min(1) }).parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema,
      await commands.rejectEntity(ctx, id, reason));
  });
}
```

Rules:
- URL pattern: `/v1/citizen/<module>[/:id][/action]`
- Every handler: `resolveContext(req)` → `requireRole(ctx, ROLES)` → validate → command/repo
- Reads return `{ data: ... }`, writes return 202 via `sendAccepted`
- Rejections ALWAYS require a reason (BRD WF-005)

---

## 3. SHARED PACKAGE IMPORTS — Use These Exactly

| Import | From | Purpose |
|--------|------|---------|
| `queue, cache` | `../../shared/infra.js` | Queue and cache singletons |
| `db, sqlClient` | `../../shared/db.js` | Drizzle DB instance |
| `COMMANDS, EVENTS, SERVICE` | `../../topics.js` | Topic constants |
| `markProcessed, enqueue` | `../../shared/outbox.js` | Idempotency + transactional outbox |
| `tenantScoped` | `../../shared/tenant-queue.js` | Wrap queue for RLS |
| `resolveContext, requireRole, HttpError` | `../../shared/context.js` | Auth + context |
| `sendAccepted` | `@civitasone/schemas/validate` | 202 response helper |
| `acceptedResponseSchema` | `@civitasone/schemas/common` | Response schema |
| `getCurrentTenantId` | `@civitasone/db` | Tenant from ALS |
| `randomUUID` | `node:crypto` | ID generation |
| `z` | `zod` | Validation |

---

## 4. REGISTRATION CHECKLIST

After writing the 8 blocks, you must wire them in:

### 4a. Register routes in app.ts
```typescript
// services/citizen-service/src/app.ts
import { myRoutes } from "./modules/my-module/routes.js";
// Inside buildApp():
await app.register(myRoutes);
```

### 4b. Register consumers in worker.ts
```typescript
// services/citizen-service/src/worker.ts
import { registerMyConsumers } from "./modules/my-module/consumer.js";
registerMyConsumers(queue);
```

### 4c. Register schema in shared/db.ts
```typescript
// services/citizen-service/src/shared/db.ts
import { schema as myModule } from "../modules/my-module/schema.js";
// Add to SCHEMA object:
const SCHEMA = { ...myModule, ...existingModules };
```

### 4d. Add topics to topics.ts
Add new command/event constants to the existing COMMANDS/EVENTS objects in
`services/citizen-service/src/topics.ts`.

### 4e. Register pack manifest (for new packs)
If the service uses the pack system, add the manifest import and branch to
`services/citizen-service/src/modules/packs/manifest-apply.ts`:
```typescript
if (packKey === "pack:my-service") return myServiceManifestBlocks();
```

### 4f. Write the migration
Create a migration SQL file that creates the PG schema and tables:
```sql
CREATE SCHEMA IF NOT EXISTS my_module;
CREATE TABLE my_module.my_entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  -- ... columns ...
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NOT NULL,
  updated_by UUID NOT NULL,
  row_version INTEGER NOT NULL DEFAULT 1
);
-- RLS
ALTER TABLE my_module.my_entities ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON my_module.my_entities
  USING (tenant_id = current_setting('app.tenant_id')::uuid);
CREATE INDEX idx_my_entities_tenant ON my_module.my_entities(tenant_id);
```

---

## 5. QUALITY GATES — Do All of These Before PR

### Gate 1: Type-check
```bash
pnpm tsc --noEmit -p services/citizen-service
```
Must pass with zero errors. Fix any errors before proceeding.

### Gate 2: Unit tests (domain.ts)
Write tests in `services/citizen-service/src/modules/<module>/domain.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { canRenew, computeFee } from "./domain.js";

describe("<service> domain logic", () => {
  it("computes fee slab correctly", () => { ... });
  it("allows renewal within window", () => { ... });
  it("rejects renewal when suspended", () => { ... });
});
```
Run: `pnpm vitest run services/citizen-service/src/modules/<module>/`

### Gate 3: Integration tests
Write tests in `services/citizen-service/tests/<module>.test.ts`:
```typescript
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildApp } from "../src/app.js";

let app;
beforeAll(async () => { app = await buildApp(); });
afterAll(async () => { await app.close(); });

describe("POST /v1/citizen/<module>", () => {
  it("returns 202 with task ID", async () => {
    const res = await app.inject({
      method: "POST", url: "/v1/citizen/<module>",
      headers: { authorization: "Bearer <test-token>" },
      payload: { /* valid body */ },
    });
    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.body).data.id).toBeDefined();
  });

  it("rejects invalid body with 400", async () => { ... });
  it("rejects unauthenticated with 401", async () => { ... });
});
```
Run: `pnpm vitest run services/citizen-service/tests/<module>.test.ts`

### Gate 4: Verify existing tests still pass
```bash
pnpm vitest run services/citizen-service/
```

### Gate 5: Lint check
```bash
pnpm eslint services/citizen-service/src/modules/<module>/
```

### Gate 6: Migration dry-run
Verify the migration SQL is syntactically valid:
```bash
psql -h localhost -U civitas -d civitas_dev -f db/migrations/<migration>.sql --set ON_ERROR_STOP=1
```

---

## 6. BRD REQUIREMENT MAPPING — Verify Coverage

For each BRD requirement ID assigned to this service, produce a mapping table:

| Req ID | Requirement | Implementation | Test |
|--------|-------------|----------------|------|
| XXX-001 | "..." | `routes.ts:L42` POST /v1/citizen/... | `domain.test.ts:L15` |
| XXX-002 | "..." | `consumer.ts:L30` + `domain.ts:L20` | `domain.test.ts:L25` |

Every requirement must map to at least one code location. If a requirement cannot
be implemented (depends on an external system, needs a product decision, or is
marked "Should" and deferred), document it explicitly with the reason.

---

## 7. LIFECYCLE PATTERNS — Use When BRD Requires

### 7a. Renewal (TRADE-004, SHOP-003, FIRE-004, etc.)
- Add `validFrom`, `validTo` columns to schema
- Import `canRenew`, `computeValidTo` from `../packs/renewal.js`
- Add `COMMANDS.myEntityRenew` topic
- Consumer: verify `canRenew()`, create new version row, set old to `superseded`
- Route: `POST /v1/citizen/<module>/:id/renew`

### 7b. Suspension / Revocation (TRADE-005, FIRE-004, etc.)
- Add `suspendedAt`, `suspendedBy`, `suspensionReason` columns
- Consumer: only officers with designated role can suspend; requires reason (WF-005)
- Suspended entities cannot be renewed or amended
- Route: `POST /v1/citizen/<module>/:id/suspend` (officer only)
- Route: `POST /v1/citizen/<module>/:id/revoke` (officer only, requires show-cause)

### 7c. Correction / Amendment (BIRTH-003, DEATH-003, PROP-006)
- Create a correction-request entity linking to the original
- Correction stores `{ fieldName, oldValue, newValue, reason, evidenceDocId }`
- Consumer: creates new version of the original record, links to correction request
- Original record is NEVER mutated — new version with `correctedFrom` reference
- Route: `POST /v1/citizen/<module>/:id/correct`

### 7d. Enforcement (ENCR-003, ILBLD-003, ADV-004)
- Enforcement is a sub-workflow: notice → hearing → action → closure
- Each stage is a separate COMMAND with its own consumer
- Notice has `servedAt`, `responseDeadline`, `deliveryEvidence`
- Action has `actionType` (removal, sealing, penalty, demolition), `amount`, `evidence`

### 7e. Booking / Slot Management (HALL-002, CREM-003, PARKING-003)
- Slot schema: `facilityId`, `date`, `startTime`, `endTime`, `capacity`, `booked`
- Use optimistic concurrency: `UPDATE ... SET booked = booked + 1 WHERE booked < capacity`
- Hold pattern: `status = "held"` with `heldUntil` timestamp, background job releases expired holds
- Route: `POST /v1/citizen/<module>/book` with `slotId`

### 7f. Public Verification (OUT-002, DL-003)
- Generate verification token: `crypto.randomBytes(16).toString("hex")`
- Store on the certificate record
- Public route (no auth): `GET /v1/public/verify/:token`
- Returns: `{ valid, status, issuedBy, issuedAt, validTo }` — NO personal data

---

## 8. FRONTEND PAGES — Build After Backend

After the backend is complete and tested, build the frontend pages.

Location: `apps/web/src/pages/citizen/<module>/`

Required pages for each service:
```
apps/web/src/pages/citizen/<module>/
├── index.tsx          — List view (my applications)
├── new.tsx            — Application form (maps to pack manifest form design)
├── [id].tsx           — Detail view (status, timeline, documents, actions)
├── [id]/edit.tsx      — Edit draft (pre-submission only)
└── [id]/track.tsx     — Public tracking view (if BRD requires TRACK-003)
```

Officer pages (if the service has scrutiny/approval):
```
apps/web/src/pages/officer/<module>/
├── queue.tsx          — Work queue (pending applications)
├── [id].tsx           — Review view (decision pack)
├── [id]/inspect.tsx   — Inspection form (if BRD requires WF-003)
└── reports.tsx        — Service analytics dashboard
```

Frontend patterns:
- Use `@tanstack/react-query` for data fetching
- Use the existing `<FormRenderer>` component with the pack manifest form design
- Use the existing `<StatusTimeline>` component for case history
- Use the existing `<DocumentUploader>` component for file uploads
- Follow the `apps/web/src/pages/citizen/trade-license/` pattern as reference

---

## 9. PR & MERGE PROTOCOL

### Branch
```bash
git checkout -b feat/sec5-<service-key>
```

### Commit message format
```
feat(citizen): <service-name> — <BRD-IDs>

<one-line summary of what was built>

Co-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>
```

### PR body format
```markdown
## Summary
- **<SERVICE>**: Full BRD lifecycle for <BRD-IDs>
  - <list what was built: routes, consumers, domain, schema, migration, tests, FE pages>

## BRD Coverage
| Req ID | Status |
|--------|--------|
| XXX-001 | Implemented |
| XXX-002 | Implemented |
| XXX-003 | Deferred (needs external integration) |

## Services touched
| Service | Changes |
|---------|---------|
| citizen-service | New <module> module (8-block wiring) |

## Typecheck
- citizen-service: clean

## Test plan
- [ ] `pnpm vitest run services/citizen-service/src/modules/<module>/`
- [ ] `pnpm vitest run services/citizen-service/tests/<module>.test.ts`
- [ ] `pnpm tsc --noEmit -p services/citizen-service`
- [ ] Smoke-test POST /v1/citizen/<module> → 202
- [ ] Verify consumer processes command (check Redis stream)
```

### Merge
```bash
gh pr create --base main --head feat/sec5-<service-key> --title "..." --body-file /tmp/pr-body.md
gh pr merge <PR#> --squash
```

---

## 10. MANIFEST REFERENCE — What Already Exists

These pack manifests already define the form design, workflow lanes, fee model,
document requirements, certificate template, and renewal policy for each service.
**Read the manifest before writing any code** — it is the source of truth for:
- Form fields and sections → validators.ts field names
- Workflow lanes → approval route structure
- Fee model → domain.ts fee calculation
- Document types → upload validation
- Renewal policy → lifecycle management
- Certificate output → verification token

| Pack Key | Manifest File | Status |
|----------|--------------|--------|
| `trade-license` | `manifests/trade-license.ts` | Form + lifecycle defined |
| `shops-establishments` | `manifests/shops-establishments.ts` | Form + lifecycle defined |
| `street-vendor` | `manifests/street-vendor.ts` | Form + lifecycle defined |
| `advertisement-hoarding` | `manifests/advertisement-hoarding.ts` | Form + enforcement defined |
| `fire-noc` | `manifests/fire-noc.ts` | Form + inspection defined |
| `general-noc` | `manifests/general-noc.ts` | Generic config-driven |
| `birth-death` | `manifests/birth-death.ts` | Form defined |
| `property-tax` | `manifests/property-tax.ts` | Form + assessment defined |
| `water-connection` | `manifests/water-connection.ts` | Form + connection defined |
| `sewer-connection` | `manifests/sewer-connection.ts` | Form + connection defined |
| `pgr` | `manifests/pgr.ts` | Grievance form defined |
| `hall-booking` | `manifests/hall-booking.ts` | Booking form defined |
| `crematorium-booking` | `manifests/crematorium-booking.ts` | Booking form defined |
| `parking-pass` | `manifests/parking-pass.ts` | Pass form defined |
| `road-cutting` | `manifests/road-cutting.ts` | Permit form defined |
| `event-permission` | `manifests/event-permission.ts` | Multi-NOC form defined |
| `market-stall` | `manifests/market-stall.ts` | Allotment form defined |
| `municipal-property-rent` | `manifests/municipal-property-rent.ts` | Lease form defined |
| `desludging-booking` | `manifests/desludging-booking.ts` | Booking form defined |
| `citizen-appointment` | `manifests/citizen-appointment.ts` | Appointment form defined |

---

## 11. ANTI-PATTERNS — Reject These Immediately

| Anti-pattern | Why it breaks | Do this instead |
|---|---|---|
| `await db.insert(...)` in a route handler | Synchronous write bypasses CQRS | Publish command, consume in worker |
| `queue.subscribe(topic, handler)` without `tenantScoped` | RLS not set, cross-tenant data leak | Always wrap: `tenantScoped(rawQueue)` |
| Consumer without `markProcessed` | Duplicate processing on retry | First line of `db.transaction`: `markProcessed` |
| `throw new Error("...")` in consumer | Unhandled rejection kills worker | Use `try/catch`, log error, `enqueue` to DLQ |
| Hardcoded tenant ID | Breaks multi-tenancy | Use `ctx.tenantId` or `getCurrentTenantId()` |
| `import pg from "pg"` | Bypasses Drizzle, RLS, connection pool | Use `db` from `../../shared/db.js` |
| Modifying an existing manifest block shape | Breaks deployed pack instances | Add new fields with defaults; never remove |
| Creating new `services/` directory | Services are expensive; citizen modules belong in citizen-service | Add module under `services/citizen-service/src/modules/` |
| Frontend `fetch()` call without `@tanstack/react-query` | No caching, no dedup, no error boundaries | Use `useQuery` / `useMutation` |
| SQL migration without `ENABLE ROW LEVEL SECURITY` | Tenant data exposed | Every table gets RLS policy |

---

## 12. VALIDATION CHECKLIST — Run Before Saying "Done"

```
□ All BRD requirement IDs for this service have a code mapping
□ schema.ts has RLS-ready tables with all standard columns
□ validators.ts matches the pack manifest form fields
□ topics.ts has all COMMANDS needed for the service lifecycle
□ commands.ts publishes to queue, never writes to DB
□ consumer.ts uses markProcessed + transactional outbox
□ repo.ts filters by tenantId in every query
□ domain.ts has zero side effects
□ routes.ts returns 202 for writes, { data } for reads
□ Routes registered in app.ts
□ Consumers registered in worker.ts
□ Schema registered in shared/db.ts
□ Migration has RLS policy + tenant index
□ Unit tests cover all domain.ts functions
□ Integration tests cover happy path + auth + validation
□ pnpm tsc --noEmit passes for citizen-service
□ pnpm vitest run passes for citizen-service
□ No other service's tests broken
□ PR created with BRD coverage table
□ Manifest manifest-apply.ts updated (for new packs)
```
