/**
 * Custody-chain writer (transactional). Call INSIDE a consumer tx that already holds the
 * evidence row lock (`lockEvidence`) — the lock serialises appends so `seq` never collides;
 * UNIQUE(tenant_id, evidence_id, seq) is the backstop.
 *
 * The chain is created lazily: the first append writes a deterministic genesis `submitted`
 * entry (actor = original submitter, time = evidence.created_at) so existing exhibits that
 * predate migration 0031 get a chain without a backfill.
 */
import { and, eq } from "drizzle-orm";
import { evidence } from "./schema.js";
import * as irepo from "./integrity-repo.js";
import { appendCustody as chainAppend, type CustodyAction, type CustodyEntry } from "./integrity-domain.js";

export interface CustodyAppendInput {
  tenantId: string;
  evidenceId: string;
  action: CustodyAction;
  actor: string;
  fromHolder?: string | null;
  toHolder?: string | null;
  note?: string | null;
  at?: Date;
}

export async function appendCustody(tx: any, input: CustodyAppendInput): Promise<CustodyEntry> {
  let head: CustodyEntry | undefined;
  const last = await irepo.getChainHead(tx, input.tenantId, input.evidenceId);
  if (last) head = irepo.toEntry(last);
  else {
    const rows = await tx.select({ submittedBy: evidence.submittedBy, createdAt: evidence.createdAt, createdBy: evidence.createdBy })
      .from(evidence).where(and(eq(evidence.tenantId, input.tenantId), eq(evidence.id, input.evidenceId))).limit(1);
    const ev = rows[0];
    if (ev) {
      const genesis = chainAppend(undefined, {
        tenantId: input.tenantId, evidenceId: input.evidenceId, action: "submitted",
        actor: ev.submittedBy ?? ev.createdBy ?? input.actor, fromHolder: null, toHolder: null,
        note: "genesis", occurredAt: ev.createdAt ?? new Date(),
      });
      await irepo.insertCustodyRow(tx, genesis);
      head = genesis;
    }
  }
  const entry = chainAppend(head, {
    tenantId: input.tenantId, evidenceId: input.evidenceId, action: input.action, actor: input.actor,
    fromHolder: input.fromHolder ?? null, toHolder: input.toHolder ?? null, note: input.note ?? null,
    occurredAt: input.at ?? new Date(),
  });
  await irepo.insertCustodyRow(tx, entry);
  return entry;
}
