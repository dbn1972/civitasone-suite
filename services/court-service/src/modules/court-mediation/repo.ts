import { eq, and, asc, desc, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import {
  courtMediation, courtMediationConsent, courtMediationSession, courtMediationNote,
  type MediationRow, type ConsentRow, type SessionRow, type NoteRow,
} from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;
export type { MediationRow, ConsentRow, SessionRow, NoteRow };

// ─── Mediation ──────────────────────────────────────────────────────────────────

export async function getMediationTx(tx: Writer, tenantId: string, id: string): Promise<MediationRow | undefined> {
  const rows = await tx.select().from(courtMediation)
    .where(and(eq(courtMediation.tenantId, tenantId), eq(courtMediation.id, id))).limit(1);
  return rows[0];
}
/** Row-locked read for the consumer: serialises concurrent session/consent writes per mediation. */
export async function getMediationForUpdateTx(tx: Writer, tenantId: string, id: string): Promise<MediationRow | undefined> {
  const rows = await tx.select().from(courtMediation)
    .where(and(eq(courtMediation.tenantId, tenantId), eq(courtMediation.id, id))).limit(1).for("update");
  return rows[0];
}
export async function getMediation(tenantId: string, id: string): Promise<MediationRow | undefined> {
  return scopedRead((tx) => getMediationTx(tx, tenantId, id));
}
export async function insertMediation(tx: Writer, row: typeof courtMediation.$inferInsert): Promise<void> {
  await tx.insert(courtMediation).values(row).onConflictDoNothing({ target: courtMediation.id });
}
export async function listMediationsByCase(tenantId: string, caseId: string): Promise<MediationRow[]> {
  return scopedRead((tx) => tx.select().from(courtMediation)
    .where(and(eq(courtMediation.tenantId, tenantId), eq(courtMediation.caseId, caseId)))
    .orderBy(desc(courtMediation.createdAt)));
}
export async function findOpenMediationForCase(tenantId: string, caseId: string): Promise<MediationRow | undefined> {
  return scopedRead(async (tx) => {
    const rows = await tx.select().from(courtMediation).where(and(
      eq(courtMediation.tenantId, tenantId), eq(courtMediation.caseId, caseId),
      sql`${courtMediation.status} IN ('referred','mediator_assigned','in_session')`,
    )).limit(1);
    return rows[0] as MediationRow | undefined;
  });
}

// ─── Consents ───────────────────────────────────────────────────────────────────

export async function listConsentsTx(tx: Writer, tenantId: string, mediationId: string): Promise<ConsentRow[]> {
  return tx.select().from(courtMediationConsent)
    .where(and(eq(courtMediationConsent.tenantId, tenantId), eq(courtMediationConsent.mediationId, mediationId)))
    .orderBy(asc(courtMediationConsent.createdAt));
}
export async function listConsents(tenantId: string, mediationId: string): Promise<ConsentRow[]> {
  return scopedRead((tx) => listConsentsTx(tx, tenantId, mediationId));
}
/** Upsert one consent per (mediation, party): a re-recorded decision replaces the earlier one (version bumped). */
export async function upsertConsent(tx: Writer, row: typeof courtMediationConsent.$inferInsert): Promise<void> {
  await tx.insert(courtMediationConsent).values(row).onConflictDoUpdate({
    target: [courtMediationConsent.tenantId, courtMediationConsent.mediationId, courtMediationConsent.partyId],
    set: {
      decision: row.decision, decidedOn: row.decidedOn, partyActorId: row.partyActorId ?? sql`${courtMediationConsent.partyActorId}`,
      updatedBy: row.updatedBy ?? null, updatedAt: new Date(), version: sql`${courtMediationConsent.version} + 1`,
    },
  });
}

// ─── Sessions ───────────────────────────────────────────────────────────────────

export async function listSessionsTx(tx: Writer, tenantId: string, mediationId: string): Promise<SessionRow[]> {
  return tx.select().from(courtMediationSession)
    .where(and(eq(courtMediationSession.tenantId, tenantId), eq(courtMediationSession.mediationId, mediationId)))
    .orderBy(asc(courtMediationSession.sessionNo));
}
export async function listSessions(tenantId: string, mediationId: string): Promise<SessionRow[]> {
  return scopedRead((tx) => listSessionsTx(tx, tenantId, mediationId));
}
export async function getSessionTx(tx: Writer, tenantId: string, mediationId: string, sessionId: string): Promise<SessionRow | undefined> {
  const rows = await tx.select().from(courtMediationSession).where(and(
    eq(courtMediationSession.tenantId, tenantId), eq(courtMediationSession.mediationId, mediationId), eq(courtMediationSession.id, sessionId),
  )).limit(1);
  return rows[0];
}
export async function getSession(tenantId: string, mediationId: string, sessionId: string): Promise<SessionRow | undefined> {
  return scopedRead((tx) => getSessionTx(tx, tenantId, mediationId, sessionId));
}
export async function nextSessionNoTx(tx: Writer, tenantId: string, mediationId: string): Promise<number> {
  const rows = await tx.select({ max: sql<number>`coalesce(max(${courtMediationSession.sessionNo}), 0)` }).from(courtMediationSession)
    .where(and(eq(courtMediationSession.tenantId, tenantId), eq(courtMediationSession.mediationId, mediationId)));
  return Number(rows[0]?.max ?? 0) + 1;
}
export async function insertSession(tx: Writer, row: typeof courtMediationSession.$inferInsert): Promise<void> {
  await tx.insert(courtMediationSession).values(row).onConflictDoNothing({ target: courtMediationSession.id });
}

// ─── Notes (CONFIDENTIAL — only the note-read route may call listNotes, behind decideNotesAccess) ───

export async function insertNote(tx: Writer, row: typeof courtMediationNote.$inferInsert): Promise<void> {
  await tx.insert(courtMediationNote).values(row).onConflictDoNothing({ target: courtMediationNote.id });
}
export async function listNotes(tenantId: string, mediationId: string, f: { sharedOnly: boolean }): Promise<NoteRow[]> {
  return scopedRead((tx) => tx.select().from(courtMediationNote).where(and(
    eq(courtMediationNote.tenantId, tenantId), eq(courtMediationNote.mediationId, mediationId),
    f.sharedOnly ? eq(courtMediationNote.visibility, "shared_with_parties") : undefined,
  )).orderBy(asc(courtMediationNote.createdAt)));
}
