import { eq, and, lte, inArray, desc, asc, sql } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { activeAsOf, lineAnnualCostPaise, lineVacancy, rosterReport } from "./domain.js";
import { cadres, sanctionedPosts, postProposals, postFilledCounts, rosters, rosterPoints } from "./schema.js";

export type GroupBy = "cadre" | "grade" | "office" | "unit";

export const listCadres = (tenantId: string) =>
  db.transaction((tx) => tx.select().from(cadres).where(eq(cadres.tenantId, tenantId)).orderBy(asc(cadres.code)));

export async function getPost(tenantId: string, id: string) {
  const [row] = await db.transaction((tx) => tx.select().from(sanctionedPosts)
    .where(and(eq(sanctionedPosts.tenantId, tenantId), eq(sanctionedPosts.id, id))).limit(1));
  return row ? serializePost(row) : undefined;
}

export async function listPosts(tenantId: string, q: { asOf?: string | undefined; cadreId?: string | undefined }, limit: number, offset: number) {
  const rows = await db.transaction((tx) => tx.select().from(sanctionedPosts)
    .where(q.cadreId ? and(eq(sanctionedPosts.tenantId, tenantId), eq(sanctionedPosts.cadreId, q.cadreId)) : eq(sanctionedPosts.tenantId, tenantId))
    .orderBy(asc(sanctionedPosts.postNumber)));
  const filtered = q.asOf ? rows.filter((r) => activeAsOf(r, q.asOf!)) : rows;
  const page = filtered.slice(offset, offset + limit).map(serializePost);
  return { data: page, pagination: { hasMore: offset + limit < filtered.length, pageSize: limit, total: filtered.length } };
}

function serializePost<T extends { annualPayPaise: bigint; annualAllowancesPaise: bigint }>(r: T) {
  return { ...r, annualPayPaise: r.annualPayPaise.toString(), annualAllowancesPaise: r.annualAllowancesPaise.toString() };
}

export const listProposals = (tenantId: string, status: string | undefined) =>
  db.transaction((tx) => tx.select().from(postProposals)
    .where(status ? and(eq(postProposals.tenantId, tenantId), eq(postProposals.status, status)) : eq(postProposals.tenantId, tenantId))
    .orderBy(desc(postProposals.proposedAt)).limit(200));

export async function getProposal(tenantId: string, id: string) {
  const [row] = await db.transaction((tx) => tx.select().from(postProposals)
    .where(and(eq(postProposals.tenantId, tenantId), eq(postProposals.id, id))).limit(1));
  return row;
}

/** Lines in force on `asOf`, joined to their cadre. */
async function linesAsOf(tenantId: string, asOf: string) {
  return db.transaction(async (tx) => {
    const posts = (await tx.select().from(sanctionedPosts).where(eq(sanctionedPosts.tenantId, tenantId)))
      .filter((p) => activeAsOf(p, asOf));
    const cads = await tx.select().from(cadres).where(eq(cadres.tenantId, tenantId));
    return { posts, cadreName: new Map(cads.map((c) => [c.id, c.name])) };
  });
}

function keyOf(p: { cadreId: string; payLevel: string; office: string; orgUnit: string }, by: GroupBy, cadreName: Map<string, string>): [string, string] {
  switch (by) {
    case "cadre": return [p.cadreId, cadreName.get(p.cadreId) ?? p.cadreId];
    case "grade": return [p.payLevel, p.payLevel];
    case "office": return [p.office, p.office];
    case "unit": return [p.orgUnit, p.orgUnit];
  }
}

/** Sanctioned strength as of a date. */
export async function cadreStrength(tenantId: string, asOf: string, by: GroupBy) {
  const { posts, cadreName } = await linesAsOf(tenantId, asOf);
  const acc = new Map<string, { key: string; label: string; sanctioned: number; lines: number }>();
  for (const p of posts) {
    const [key, label] = keyOf(p, by, cadreName);
    const r = acc.get(key) ?? { key, label, sanctioned: 0, lines: 0 };
    r.sanctioned += p.sanctionedCount; r.lines++;
    acc.set(key, r);
  }
  const rows = [...acc.values()].sort((a, b) => a.label.localeCompare(b.label));
  return { asOf, groupBy: by, rows, totalSanctioned: rows.reduce((a, r) => a + r.sanctioned, 0) };
}

/** Vacancy = sanctioned − filled, per line then rolled up. Filled = latest reported count on/before asOf. */
export async function vacancies(tenantId: string, asOf: string, by: GroupBy) {
  const { posts, cadreName } = await linesAsOf(tenantId, asOf);
  const ids = posts.map((p) => p.id);
  const counts = ids.length === 0 ? [] : await db.transaction((tx) => tx.select().from(postFilledCounts)
    .where(and(eq(postFilledCounts.tenantId, tenantId), inArray(postFilledCounts.postId, ids), lte(postFilledCounts.asOfDate, asOf)))
    .orderBy(asc(postFilledCounts.asOfDate)));
  const latest = new Map<string, number>();
  for (const c of counts) latest.set(c.postId, c.filledCount); // ascending => last write wins
  const acc = new Map<string, { key: string; label: string; sanctioned: number; filled: number; vacant: number; excess: number; unreportedLines: number }>();
  for (const p of posts) {
    const [key, label] = keyOf(p, by, cadreName);
    const r = acc.get(key) ?? { key, label, sanctioned: 0, filled: 0, vacant: 0, excess: 0, unreportedLines: 0 };
    const reported = latest.get(p.id);
    const filled = reported ?? 0;
    const v = lineVacancy(p.sanctionedCount, filled);
    r.sanctioned += p.sanctionedCount; r.filled += filled; r.vacant += v.vacant; r.excess += v.excess;
    if (reported === undefined) r.unreportedLines++;
    acc.set(key, r);
  }
  const rows = [...acc.values()].sort((a, b) => a.label.localeCompare(b.label));
  const sum = (k: "sanctioned" | "filled" | "vacant" | "excess" | "unreportedLines") => rows.reduce((a, r) => a + r[k], 0);
  return {
    asOf, groupBy: by, rows,
    totals: { sanctioned: sum("sanctioned"), filled: sum("filled"), vacant: sum("vacant"), excess: sum("excess"), unreportedLines: sum("unreportedLines") },
    note: "filled is caller-supplied (hrms incumbency wiring pending); lines with no reported count are treated as 0 filled and counted in unreportedLines",
  };
}

/** Post-based salary budget (sanctioned strength x annual cost per post), BigInt paise returned as strings. */
export async function salaryBudget(tenantId: string, asOf: string, by: GroupBy) {
  const { posts, cadreName } = await linesAsOf(tenantId, asOf);
  const acc = new Map<string, { key: string; label: string; sanctioned: number; payPaise: bigint; allowancesPaise: bigint; totalPaise: bigint }>();
  for (const p of posts) {
    const [key, label] = keyOf(p, by, cadreName);
    const r = acc.get(key) ?? { key, label, sanctioned: 0, payPaise: 0n, allowancesPaise: 0n, totalPaise: 0n };
    r.sanctioned += p.sanctionedCount;
    r.payPaise += BigInt(p.sanctionedCount) * p.annualPayPaise;
    r.allowancesPaise += BigInt(p.sanctionedCount) * p.annualAllowancesPaise;
    r.totalPaise += lineAnnualCostPaise(p.sanctionedCount, p.annualPayPaise, p.annualAllowancesPaise);
    acc.set(key, r);
  }
  const rows = [...acc.values()].sort((a, b) => a.label.localeCompare(b.label));
  const str = (r: (typeof rows)[number]) => ({ ...r, payPaise: r.payPaise.toString(), allowancesPaise: r.allowancesPaise.toString(), totalPaise: r.totalPaise.toString() });
  return {
    asOf, groupBy: by, rows: rows.map(str),
    totalPaise: rows.reduce((a, r) => a + r.totalPaise, 0n).toString(),
    note: "annual cost = sanctioned strength x (annual pay + annual allowances) per post, as entered on each line; not filled-strength based",
  };
}

export const listRosters = (tenantId: string) =>
  db.transaction((tx) => tx.select().from(rosters).where(eq(rosters.tenantId, tenantId)).orderBy(asc(rosters.name)));

export async function getRoster(tenantId: string, id: string) {
  return db.transaction(async (tx) => {
    const [roster] = await tx.select().from(rosters).where(and(eq(rosters.tenantId, tenantId), eq(rosters.id, id))).limit(1);
    if (!roster) return undefined;
    const points = await tx.select().from(rosterPoints)
      .where(and(eq(rosterPoints.tenantId, tenantId), eq(rosterPoints.rosterId, id))).orderBy(asc(rosterPoints.pointNo));
    return { roster, points, report: rosterReport(points) };
  });
}

export const countCadreByCode = async (tenantId: string, code: string) =>
  (await db.transaction((tx) => tx.select({ n: sql<number>`count(*)::int` }).from(cadres)
    .where(and(eq(cadres.tenantId, tenantId), eq(cadres.code, code)))))[0]!.n;

export async function getCadre(tenantId: string, id: string) {
  const [row] = await db.transaction((tx) => tx.select().from(cadres).where(and(eq(cadres.tenantId, tenantId), eq(cadres.id, id))).limit(1));
  return row;
}
export async function postNumberTaken(tenantId: string, postNumber: string): Promise<boolean> {
  const rows = await db.transaction((tx) => tx.select({ id: sanctionedPosts.id }).from(sanctionedPosts)
    .where(and(eq(sanctionedPosts.tenantId, tenantId), eq(sanctionedPosts.postNumber, postNumber))).limit(1));
  return rows.length > 0;
}
