import type { Queue, CommandEnvelope } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { registerCaseTx } from "./repo.js";
import { auditFailedCreate } from "../../shared/numbers.js";
import { caseDeviations } from "./schema.js";
import { CONSUMED_EVENTS } from "../../topics.js";

const AUDIT_TOPIC = "audit.event.record";

/**
 * CAP-031 — cross-domain case registration. Each source domain emits its own
 * "created" event; we map it onto the canonical registry row and upsert it
 * idempotently (unique on tenant+source_service+source_ref_id). Inbox-dedup and
 * the registry insert commit in ONE transaction so a mid-flight crash never
 * marks a message processed without registering it.
 *
 * NOTE: the queue passed in MUST be tenantScoped() (see worker.ts) so each
 * handler runs inside runWithTenant — workflow.cases is FORCE-RLS and
 * workflow_svc is NOBYPASSRLS, so a GUC-less insert is rejected.
 */
interface DomainCaseEvent {
  id?: string; caseId?: string; ticketId?: string; tenantId?: string; title?: string; subject?: string; name?: string;
  caseType?: string; type?: string; priority?: string;
  sourceRefId?: string; metadata?: Record<string, unknown>;
}

// DEF-33: the former `workflow.case.create` intake topic is retired -- nothing ever emitted it and the manual
// path (POST /v1/workflow/cases) registers synchronously via repo.registerCase, so the topic only created a
// phantom contract. Every source below has a real emitter in its owning service.
// Topics come from THIS service's own topics map (never a bare literal / imported symbol) so the
// CI event-contract analyzer can resolve them: a typo or a rename in the emitting service (DEF-16:
// workflow listened for a court "created" topic while court-service emits "registered") is then a dead-subscription failure, not silent.
export const REGISTRATION_MAP: ReadonlyArray<{ topic: string; sourceService: string; defaultType: string }> = [
  { topic: CONSUMED_EVENTS.courtCaseRegistered, sourceService: "court", defaultType: "court_case" },
  { topic: CONSUMED_EVENTS.legalMatterCreated, sourceService: "legal", defaultType: "legal_matter" },
  { topic: CONSUMED_EVENTS.helpdeskTicketCreated, sourceService: "helpdesk", defaultType: "ticket" },
  { topic: CONSUMED_EVENTS.citizenRequestCreated, sourceService: "citizen", defaultType: "service_request" },
];

export function registerCaseRegistryConsumers(q: Queue): void {
  for (const m of REGISTRATION_MAP) {
    q.subscribe(m.topic, async (msg: CommandEnvelope<DomainCaseEvent>) => {
      const p = msg.payload;
      const sourceRefId = p.sourceRefId ?? p.id ?? p.caseId ?? p.ticketId;
      if (!sourceRefId) return;
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        await registerCaseTx(tx as never, {
          tenantId: p.tenantId ?? msg.tenantId,
          title: p.title ?? p.subject ?? p.name ?? `${m.sourceService} case`,
          caseType: p.caseType ?? p.type ?? m.defaultType,
          sourceService: m.sourceService,
          sourceRefId,
          priority: p.priority ?? "normal",
          metadata: p.metadata ?? {},
          actorId: msg.actorId,
          correlationId: msg.correlationId,
        });
        await enqueue(tx, { topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { service: "workflow-service", action: "register", resourceType: "case", resourceId: sourceRefId, outcome: "success" } });
      });
    }, auditFailedCreate("register", "case"));
  }

  // CAP-031 — deviation observation recorder (simple register; the full waiver
  // lifecycle is the deviations module, CAP-039).
  q.subscribe("workflow.case.deviation", async (msg: CommandEnvelope<{ id: string; caseId: string; tenantId: string; type: string; description: string; severity?: string }>) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.insert(caseDeviations).values({
        id: p.id, tenantId: p.tenantId, caseId: p.caseId,
        type: p.type, description: p.description, severity: p.severity ?? "medium",
        status: "open", createdBy: msg.actorId,
      });
      await enqueue(tx, { topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { service: "workflow-service", action: "process", resourceType: "case_registry", resourceId: p.id, outcome: "success" } });
    });
  });
}
