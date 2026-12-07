import { eq, desc, ilike, and, inArray, type SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { tenantTransaction } from "@civitasone/db";
import { db, scopedRead } from "../../shared/db.js";
import { enqueue, type DrizzleTx } from "../../shared/outbox.js";
import type { ClearanceScope } from "./clearance.js";
import { documents, type DocumentRow, type DocumentInsert, type DocumentView } from "./schema.js";

export function toView(r: DocumentRow): DocumentView {
  return {
    id: r.id,
    tenantId: r.tenantId,
    title: r.title,
    category: r.category,
    status: r.status,
    tags: r.tags ?? [],
    accessLevel: r.accessLevel ?? "internal",
    fileType: r.fileType,
    fileSize: r.fileSize,
    author: r.author,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    version: r.version,
  };
}

/**
 * Access-level clearance. `levels === null` (or undefined) means "cleared for
 * everything"; otherwise only documents whose access_level is in `levels` are
 * returned. Applied inside the query so uncleared rows never leave the DB.
 */
export type Clearance = readonly string[] | ClearanceScope | null | undefined;

/** DEF-34: a ClearanceScope adds the ACL branch - owner OR an active (unexpired) share record naming the caller. */
const isScope = (c: Clearance): c is ClearanceScope => !!c && !Array.isArray(c);
export const levelsOf = (c: ClearanceScope | readonly string[]): readonly string[] => (isScope(c) ? c.levels : (c as readonly string[]));
/** True when the caller's read set depends on per-document ACL (owner/share), which the external search engine cannot evaluate. */
export const hasAcl = (c: Clearance): c is ClearanceScope => isScope(c) && c.actorId !== null;

export function clearanceCond(c: Clearance): SQL[] {
  if (!c) return [];
  if (!isScope(c) || c.actorId === null) return [inArray(documents.accessLevel, [...levelsOf(c)])];
  return [sql`(${inArray(documents.accessLevel, [...c.levels])}
    OR ${documents.createdBy} = ${c.actorId}
    OR EXISTS (SELECT 1 FROM knowledge.document_shares s
                WHERE s.tenant_id = ${documents.tenantId} AND s.document_id = ${documents.id}
                  AND s.shared_with = ${c.actorId} AND (s.expires_at IS NULL OR s.expires_at > now())))`];
}

export function clearanceSql(c: Clearance): SQL {
  if (!c) return sql``;
  const lv = sql.join(levelsOf(c).map((l) => sql`${l}`), sql`, `);
  if (!isScope(c) || c.actorId === null) return sql`AND d.access_level IN (${lv})`;
  return sql`AND (d.access_level IN (${lv})
    OR d.created_by = ${c.actorId}
    OR EXISTS (SELECT 1 FROM knowledge.document_shares s
                WHERE s.tenant_id = d.tenant_id AND s.document_id = d.id
                  AND s.shared_with = ${c.actorId} AND (s.expires_at IS NULL OR s.expires_at > now())))`;
}

/** Owner of a document (tenant-scoped), for share-management checks. null = no such document. */
export async function getOwner(tenantId: string, id: string): Promise<string | null> {
  const rows = await scopedRead((tx) =>
    tx.select({ createdBy: documents.createdBy }).from(documents)
      .where(and(eq(documents.tenantId, tenantId), eq(documents.id, id))).limit(1));
  return rows[0]?.createdBy ?? null;
}

export async function listByTenant(tenantId: string, limit: number, offset: number, levels?: Clearance): Promise<DocumentView[]> {
  const rows = await scopedRead((tx) =>
    tx.select().from(documents)
      .where(and(eq(documents.tenantId, tenantId), ...clearanceCond(levels)))
      .orderBy(desc(documents.updatedAt))
      .limit(limit)
      .offset(offset)
  );
  return rows.map(toView);
}

/**
 * GAP2-KNOWLEDGE-RECORDS-01: a records projection that joins each document to
 * the retention policy applied to its category, so the Records Management
 * view can surface real `retentionPeriod` / `disposalDueDate` / `department`
 * instead of always-absent fields (which made the review/weeding KPIs
 * structurally always 0).
 *
 * The link is document.category (a category NAME/slug on the document) →
 * knowledge.categories (name OR slug) → knowledge.retention_policies.category_id.
 * When a document's category has no applied retention policy, retention fields
 * come back null and the page shows the honest "—"/unconfigured state.
 *
 * disposalDueDate = created_at + retention_years years + retention_days days.
 * A policy with retention_years >= 100 is treated as "Permanent" (no disposal
 * due date), matching the page's `retentionPeriod.includes("perm")` KPI.
 */
export type RecordProjection = {
  id: string;
  title: string;
  status: string;
  createdAt: Date;
  department: string | null;
  retentionPeriod: string | null;
  disposalDueDate: string | null;
};

export async function listRecords(tenantId: string, limit: number, offset: number, levels?: Clearance): Promise<RecordProjection[]> {
  const rows = await scopedRead(async (tx) => {
    // RLS on knowledge.documents/categories/retention_policies is keyed on the
    // app.tenant_id GUC. scopedRead already runs inside db.transaction (so the
    // request's tenant hook has set it), but this raw cross-table join reads
    // categories/retention_policies which are not in this service's drizzle
    // SCHEMA map — set the GUC explicitly to guarantee RLS admits the join on
    // every path (direct-test included), matching the admin-service/config
    // repo pattern.
    await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
    return tx.execute(sql`
      SELECT
        d.id,
        d.title,
        d.status,
        d.created_at AS "createdAt",
        c.name AS department,
        rp.retention_years AS "retentionYears",
        rp.retention_days  AS "retentionDays",
        rp.action          AS "retentionAction"
      FROM knowledge.documents d
      -- One category per document: categories.name is not unique, so a
      -- name/slug match can hit several rows. Prefer the slug match, then the
      -- oldest category, so the choice is deterministic and never fans out.
      LEFT JOIN LATERAL (
        SELECT c1.id, c1.name
          FROM knowledge.categories c1
         WHERE c1.tenant_id = d.tenant_id
           AND (c1.name = d.category OR c1.slug = d.category)
         ORDER BY (c1.slug = d.category) DESC, c1.created_at ASC, c1.id ASC
         LIMIT 1
      ) c ON TRUE
      -- One policy per category: retention_policies.category_id is not unique.
      -- Take the longest retention (conservative for disposal), id as tiebreak.
      LEFT JOIN LATERAL (
        SELECT p.retention_years, p.retention_days, p.action
          FROM knowledge.retention_policies p
         WHERE p.tenant_id = d.tenant_id
           AND p.category_id = c.id
         ORDER BY p.retention_years DESC, p.retention_days DESC, p.id ASC
         LIMIT 1
      ) rp ON TRUE
      WHERE d.tenant_id = ${tenantId}
      ${clearanceSql(levels)}
      ORDER BY d.updated_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `);
  });
  const data = (rows as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? (rows as unknown as Array<Record<string, unknown>>);
  return data.map((r) => {
    const retentionYears = r.retentionYears === null || r.retentionYears === undefined ? null : Number(r.retentionYears);
    const retentionDays = r.retentionDays === null || r.retentionDays === undefined ? 0 : Number(r.retentionDays);
    const createdAt = new Date(r.createdAt as string);
    let retentionPeriod: string | null = null;
    let disposalDueDate: string | null = null;
    if (retentionYears !== null) {
      if (retentionYears >= 100) {
        retentionPeriod = "Permanent";
      } else {
        retentionPeriod = `${retentionYears} year${retentionYears === 1 ? "" : "s"}`;
        const due = new Date(createdAt);
        due.setFullYear(due.getFullYear() + retentionYears);
        due.setDate(due.getDate() + retentionDays);
        disposalDueDate = due.toISOString().slice(0, 10);
      }
    }
    return {
      id: String(r.id),
      title: String(r.title),
      status: String(r.status),
      createdAt,
      department: r.department === null || r.department === undefined ? null : String(r.department),
      retentionPeriod,
      disposalDueDate,
    };
  });
}

/**
 * GAP2-KNOWLEDGE-DASHBOARD-CAP-01: server-side repository-wide aggregate so the
 * dashboard StatCards reflect TRUE totals instead of a count over the first
 * (page-capped) 50 documents. Returns the total, counts by status, counts by
 * category, and a derived circular count (category contains "circular").
 */
export type DocumentsSummary = {
  total: number;
  byStatus: Record<string, number>;
  byCategory: Array<{ category: string; count: number }>;
  circulars: number;
  active: number;
  archived: number;
};

export async function summarize(tenantId: string, levels?: Clearance): Promise<DocumentsSummary> {
  return scopedRead(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
    const statusRows = (await tx.execute(sql`
      SELECT status, count(*)::int AS n
      FROM knowledge.documents d WHERE d.tenant_id = ${tenantId} ${clearanceSql(levels)}
      GROUP BY status`)) as unknown as Array<{ status: string; n: number }>;
    const categoryRows = (await tx.execute(sql`
      SELECT coalesce(category, 'general') AS category, count(*)::int AS n
      FROM knowledge.documents d WHERE d.tenant_id = ${tenantId} ${clearanceSql(levels)}
      GROUP BY coalesce(category, 'general')
      ORDER BY count(*) DESC`)) as unknown as Array<{ category: string; n: number }>;

    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const r of statusRows) {
      const n = Number(r.n);
      byStatus[r.status] = n;
      total += n;
    }
    const active = (byStatus["approved"] ?? 0) + (byStatus["under_review"] ?? 0);
    const archived = byStatus["archived"] ?? 0;
    const byCategory = categoryRows.map((r) => ({ category: String(r.category), count: Number(r.n) }));
    const circulars = byCategory
      .filter((c) => c.category.toLowerCase().includes("circular"))
      .reduce((s, c) => s + c.count, 0);
    return { total, byStatus, byCategory, circulars, active, archived };
  });
}

export async function searchByTenant(
  tenantId: string,
  query: string,
  category: string | undefined,
  limit: number,
  levels?: Clearance,
): Promise<DocumentView[]> {
  const conditions = [
    eq(documents.tenantId, tenantId),
    ...clearanceCond(levels),
    ilike(documents.title, `%${query}%`),
    ...(category ? [eq(documents.category, category)] : []),
  ];
  const rows = await scopedRead((tx) =>
    tx.select().from(documents)
      .where(and(...conditions))
      .orderBy(desc(documents.updatedAt))
      .limit(limit)
  );
  return rows.map(toView);
}

export type Writer = Pick<typeof db, "insert" | "update" | "select">;

export async function insert(tx: Writer, row: DocumentInsert): Promise<void> {
  await tx.insert(documents).values(row);
}

/**
 * UAT owner decision #15: insert unless a live (non-archived) document with the
 * same (tenant, case-insensitive trimmed title) already exists. Returns false
 * when the unique index `documents_tenant_title_live_uq` swallowed the row, so
 * the consumer can record a rejection instead of failing the whole transaction.
 */
export async function insertUnlessDuplicateTitle(tx: Writer, row: DocumentInsert): Promise<boolean> {
  const inserted = await tx.insert(documents).values(row).onConflictDoNothing().returning({ id: documents.id });
  return inserted.length > 0;
}

/** Oldest live document in the tenant whose title matches case-insensitively after trimming. */
export async function findLiveByTitle(
  tenantId: string,
  title: string,
): Promise<{ id: string; accessLevel: string; createdBy: string } | null> {
  const rows = await tenantTransaction(db, tenantId, (tx) =>
    (tx as Writer).select({ id: documents.id, accessLevel: documents.accessLevel, createdBy: documents.createdBy }).from(documents)
      .where(and(
        eq(documents.tenantId, tenantId),
        sql`lower(btrim(${documents.title})) = lower(btrim(${title}))`,
        sql`${documents.status} <> 'archived'`,
      ))
      .orderBy(documents.createdAt)
      .limit(1)
  );
  return rows[0] ? { id: rows[0].id, accessLevel: rows[0].accessLevel ?? "internal", createdBy: rows[0].createdBy } : null;
}

export async function getById(tenantId: string, id: string, levels?: Clearance): Promise<DocumentView | null> {
  const rows = await scopedRead((tx) =>
    tx.select().from(documents)
      .where(and(eq(documents.tenantId, tenantId), eq(documents.id, id), ...clearanceCond(levels)))
      .limit(1)
  );
  return rows[0] ? toView(rows[0]) : null;
}

export async function listByCategory(tenantId: string, categoryId: string, limit: number, offset: number, levels?: Clearance): Promise<DocumentView[]> {
  const rows = await scopedRead((tx) =>
    tx.select().from(documents)
      .where(and(eq(documents.tenantId, tenantId), eq(documents.category, categoryId), ...clearanceCond(levels)))
      .orderBy(desc(documents.updatedAt))
      .limit(limit)
      .offset(offset)
  );
  return rows.map(toView);
}

// Returns whether a row was actually found and updated (false = no matching
// document for this tenant/id -- see updateStatusDirect's caller for why
// this matters).
export async function updateStatus(tx: Writer, tenantId: string, id: string, status: string): Promise<boolean> {
  const updated = await tx.update(documents)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(documents.tenantId, tenantId), eq(documents.id, id)))
    .returning({ id: documents.id });
  return updated.length > 0;
}

// Fixes a fake-success bug -- full history and independent-review findings
// in PR #828. `documents` carries FORCE ROW LEVEL SECURITY keyed on
// app.tenant_id; this must run inside a transaction that sets that GUC from
// an explicit tenantId, not a bare db.update()/db.transaction() (those only
// get the GUC via AsyncLocalStorage, populated solely by createTenantTxHook
// reading req.headers['x-tenant-id'] -- present on real gateway-proxied
// traffic (services/gateway-service/src/jwt-edge.ts injects it from the
// JWT), but NOT on any path that reaches this service without that hop,
// e.g. this module's own read functions below when tested directly). Using
// tenantTransaction(db, tenantId, fn) here sidesteps that dependency
// entirely, matching the pattern already used in revenue-service,
// crm-service, project-service, and finance-service.
//
// Returns whether a row was actually matched: a nonexistent/foreign-tenant
// id must not silently "succeed" either (the caller turns `false` into 404).
export async function updateStatusDirect(tenantId: string, id: string, status: string): Promise<boolean> {
  return tenantTransaction(db, tenantId, (tx) => updateStatus(tx as Writer, tenantId, id, status));
}

export type PublishOutcome = "ok" | "not_found" | "self_publish";

/**
 * Publish/unpublish with maker-checker and an audit event, in ONE tenant-scoped
 * transaction. Publishing (-> approved) a document the caller authored is refused
 * (`self_publish`, nothing written); the audit row is enqueued in the same
 * transaction as the status change so the two can never diverge.
 */
export async function setStatusAudited(
  tenantId: string,
  id: string,
  actor: { actorId: string; correlationId: string },
  published: boolean,
): Promise<PublishOutcome> {
  return tenantTransaction(db, tenantId, async (tx) => {
    const w = tx as unknown as Writer;
    const rows = await w.select().from(documents)
      .where(and(eq(documents.tenantId, tenantId), eq(documents.id, id)))
      .for("update");
    const row = rows[0];
    if (!row) return "not_found" as const;
    // Maker-checker: the author of a document may not be the one who approves it.
    if (published && row.createdBy === actor.actorId) return "self_publish" as const;
    const status = published ? "approved" : "draft";
    await updateStatus(w, tenantId, id, status);
    await enqueue(tx as unknown as DrizzleTx, {
      topic: "audit.event.record",
      eventType: "audit.event.record",
      tenantId,
      actorId: actor.actorId,
      correlationId: actor.correlationId,
      payload: {
        service: "knowledge",
        action: published ? "publish" : "unpublish",
        resourceType: "document",
        resourceId: id,
        outcome: "success",
        previousStatus: row.status,
        newStatus: status,
      },
    });
    return "ok" as const;
  });
}

export type ArchiveOutcome = "ok" | "not_found" | "already_archived";

/**
 * D6 / GAP-KNOWLEDGE-LIST-01: soft-archive (status -> archived; the row, its
 * versions and shares are retained). The required reason travels in the audit
 * event that is enqueued in the SAME tenant-scoped transaction as the status
 * change, so the archive and its audit trail can never diverge.
 */
export async function archiveAudited(
  tenantId: string,
  id: string,
  actor: { actorId: string; correlationId: string },
  reason: string,
): Promise<ArchiveOutcome> {
  return tenantTransaction(db, tenantId, async (tx) => {
    const w = tx as unknown as Writer;
    const rows = await w.select().from(documents)
      .where(and(eq(documents.tenantId, tenantId), eq(documents.id, id)))
      .for("update");
    const row = rows[0];
    if (!row) return "not_found" as const;
    if (row.status === "archived") return "already_archived" as const;
    await updateStatus(w, tenantId, id, "archived");
    await enqueue(tx as unknown as DrizzleTx, {
      topic: "audit.event.record",
      eventType: "audit.event.record",
      tenantId,
      actorId: actor.actorId,
      correlationId: actor.correlationId,
      payload: {
        service: "knowledge",
        action: "archive",
        resourceType: "document",
        resourceId: id,
        outcome: "success",
        previousStatus: row.status,
        newStatus: "archived",
        reason,
      },
    });
    return "ok" as const;
  });
}
