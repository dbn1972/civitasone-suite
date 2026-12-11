import { eq, and, gte, lte, sql, inArray } from "drizzle-orm";
import { scopedRead } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { headNatureOf } from "../../shared/head-nature.js";
import { financeSanctions, financeBudgets, financeHeads } from "../budget/schema.js";
import { financePayments } from "../payments/schema.js";
import { financeLedger } from "../gl/schema.js";
import { financeMajorHeads } from "../hoa/schema.js";

/**
 * UX-006: null when there is no sanctioned budget (BE) on record for this
 * tenant/FY to compute utilisation against — not "a ₹0 budget, 0% used".
 * Fabricating 0 here is indistinguishable from a genuine zero-percent
 * utilisation against a real budget, and was actively misleading: real,
 * non-zero expenditure (financeLedger has posted debits) can exist with zero
 * rows in financeBudgets (budget formulation simply hasn't happened yet for
 * this tenant/FY), which previously still rendered a confident-looking
 * "0.0%" instead of surfacing that the utilisation is genuinely unknown/not
 * applicable. `null` here flows through FinanceDashboardSchema and the
 * frontend's formatPercent() to render "—", matching the same missing-data
 * convention formatMoney/formatRupees/formatBps already use.
 *
 * Exported (pure, no DB) so this exact rule is unit-testable directly.
 */
export function computeBudgetUtilisationPct(expenditureMinor: number, sanctionedMinor: number): number | null {
  return sanctionedMinor > 0 ? Math.round((expenditureMinor / sanctionedMinor) * 100) : null;
}

/**
 * GAP-FINANCE-DASHBOARD-04: the budget-estimate total as a bigint-safe decimal
 * string (paise). The aggregate arrives as a numeric string from the driver.
 * Missing or unparseable input is `undefined` (field omitted, "unknown"), never
 * "0": the UI reads "0" as "no budget estimate on record".
 */
export function sanctionedMinorString(totalBE: unknown): string | undefined {
  if (totalBE === null || totalBE === undefined || totalBE === "") return undefined;
  try {
    return BigInt(totalBE as string | number | bigint).toString();
  } catch {
    return undefined;
  }
}

/**
 * GAP-FINANCE-DASHBOARD-02: Indian fiscal-year bounds ("2026-27" ->
 * 2026-04-01..2027-03-31). Returns null for anything that is not a real,
 * consecutive FY label so a typo can never silently widen or shift the window.
 */
export function fyDateBounds(fy: string): { start: string; end: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(fy);
  if (!m) return null;
  const startYear = Number(m[1]);
  if (Number(m[2]) !== (startYear + 1) % 100) return null;
  return { start: `${startYear}-04-01`, end: `${startYear + 1}-03-31` };
}

/**
 * UAT P2 (A4, recon D02): every stored sanction status that is still awaiting a decision. sanctionCreate and
 * submit-approval store 'pending_approval' (and a saved draft is 'draft'); counting only 'pending' made the card read
 * 0 while two sanctions waited. Same buckets as the sanctions register (budget/domain.ts SANCTION_STATUS_TO_WEB).
 */
export const PENDING_SANCTION_STATUSES = ["draft", "pending", "pending_approval"] as const;

/**
 * UAT P2 (A4, recon D01): the heads whose postings are expenditure. The dashboard summed debits on EVERY head
 * (cash, bank, asset and payable legs included), which overstated expenditure several times over. Pure, so the rule
 * is unit-testable; the nature rule is the one the financial statements use (shared/head-nature.ts).
 */
export function expenseHeadIds(heads: ReadonlyArray<{ id: string; code: string; classification: string | null }>): string[] {
  return heads.filter((h) => headNatureOf(h.code, h.classification) === "expense").map((h) => h.id);
}

/** Label for expenditure booked to a head that carries no (or a malformed) head-of-account code. */
export const UNCLASSIFIED_MAJOR_HEAD_LABEL = "Unclassified (no head of account)";

/**
 * C24 / GAP-FINANCE-DASHBOARD-01 (owner-approved, Finance to confirm): the expenditure split by MAJOR HEAD OF ACCOUNT, over
 * exactly the same set of postings as totalExpenditure (net debit - credit on expense heads). `perHead` is the net per expense
 * head; each head rolls up to the 4-digit major head of its hoa_code, and a head with no usable HoA lands in one
 * "Unclassified" bucket, so the buckets always add up to totalExpenditure (reconciles by construction). Returns undefined
 * (the UI then says "not available") when there is nothing to split or any bucket nets negative -- the wire contract is a
 * non-negative paise string, and a net-credit bucket must not be drawn as a bar or silently clamped. Pure.
 */
export function buildCategoryBreakdown(
  perHead: ReadonlyArray<{ hoaCode: string | null; netMinor: bigint }>,
  majorHeadNames: ReadonlyMap<string, string>,
): Array<{ label: string; amountMinor: string }> | undefined {
  const buckets = new Map<string, bigint>();
  for (const h of perHead) {
    const code = /^\d{4}/.test((h.hoaCode ?? "").trim()) ? (h.hoaCode as string).trim().slice(0, 4) : "";
    buckets.set(code, (buckets.get(code) ?? 0n) + h.netMinor);
  }
  const rows = [...buckets.entries()].filter(([, v]) => v !== 0n);
  if (rows.length === 0 || rows.some(([, v]) => v < 0n)) return undefined;
  rows.sort((a, b) => (a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] > b[1] ? -1 : 1));
  return rows.map(([code, v]) => ({
    label: code === "" ? UNCLASSIFIED_MAJOR_HEAD_LABEL : majorHeadNames.get(code) ? `${code} - ${majorHeadNames.get(code)}` : code,
    amountMinor: v.toString(),
  }));
}

/**
 * `fy` (optional): scope expenditure to ledger postings dated inside that FY
 * and budget estimates to that FY. Omitted -> legacy all-time totals.
 * Expenditure = net debits (debit - credit, so a reversal cancels its original) on expense heads only.
 */
export async function getDashboard(tenantId: string, fy?: string) {
  const bounds = fy ? fyDateBounds(fy) : null;
  if (fy && !bounds) throw new Error("invalid fiscal year");
  return cache.getOrLoad(
    cache.makeKey(tenantId, "dashboard", `summary:${fy ?? "all"}`),
    async () => {
      return scopedRead(async (tx) => {
        const heads = await tx.select({ id: financeHeads.id, code: financeHeads.code, classification: financeHeads.classification, hoaCode: financeHeads.hoaCode })
          .from(financeHeads)
          .where(eq(financeHeads.tenantId, tenantId));
        const expenseIds = expenseHeadIds(heads);
        const ledgerScope = bounds
          ? and(eq(financeLedger.tenantId, tenantId), gte(financeLedger.postingDate, bounds.start), lte(financeLedger.postingDate, bounds.end))
          : eq(financeLedger.tenantId, tenantId);
        const [[pendingRow], [payRow], expPerHead, [budgetRow], majorRows] = await Promise.all([
          tx.select({ count: sql<number>`count(*)::int` })
            .from(financeSanctions)
            .where(and(eq(financeSanctions.tenantId, tenantId), inArray(financeSanctions.status, [...PENDING_SANCTION_STATUSES]))),
          tx.select({ count: sql<number>`count(*)::int` })
            .from(financePayments)
            // UAT P2: "this month" = since the 1st of the current calendar month in India (it counted every payment).
            .where(and(eq(financePayments.tenantId, tenantId), sql`${financePayments.status} NOT IN ('failed', 'cancelled')`, sql`${financePayments.createdAt} >= (date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`)),
          expenseIds.length === 0
            ? Promise.resolve([] as Array<{ headId: string; net: string }>)
            : tx.select({ headId: financeLedger.headId, net: sql<string>`coalesce(sum(${financeLedger.debitMinor} - ${financeLedger.creditMinor}), 0)::text` })
              .from(financeLedger)
              .where(and(ledgerScope, inArray(financeLedger.headId, expenseIds)))
              .groupBy(financeLedger.headId),
          tx.select({ totalBE: sql<number>`coalesce(sum(be_minor), 0)::bigint` })
            .from(financeBudgets)
            .where(fy
              ? and(eq(financeBudgets.tenantId, tenantId), eq(financeBudgets.fy, fy))
              : eq(financeBudgets.tenantId, tenantId)),
          tx.select({ code: financeMajorHeads.code, description: financeMajorHeads.description }).from(financeMajorHeads),
        ]);
        const hoaByHead = new Map(heads.map((h) => [h.id, h.hoaCode] as const));
        const perHead = expPerHead.map((r) => ({ hoaCode: hoaByHead.get(r.headId) ?? null, netMinor: BigInt(r.net) }));
        const totalExpenditureMinor = perHead.reduce((s, r) => s + r.netMinor, 0n);
        const categoryBreakdown = buildCategoryBreakdown(perHead, new Map(majorRows.map((m) => [String(m.code).trim(), m.description] as const)));
        const sanctioned = Number(budgetRow?.totalBE ?? 0);
        const expenditure = Number(totalExpenditureMinor);
        const budgetUtilisationPct = computeBudgetUtilisationPct(expenditure, sanctioned);
        return {
          budgetUtilisationPct,
          pendingSanctions: pendingRow?.count ?? 0,
          paymentsThisMonth: payRow?.count ?? 0,
          // Minor units (paise) — formatMoney() on the frontend expects this
          // scale directly. Dividing by 100 here previously sent rupees,
          // which formatMoney() then re-divided again, rendering every
          // amount 100x too small (the same bug fixed in gl/queries.ts).
          totalExpenditure: Number(totalExpenditureMinor),
          // GAP-FINANCE-DASHBOARD-04: the budget-estimate total (paise, decimal
          // string). NOTE: BE ONLY (`sum(be_minor)`): no RE / re-appropriation and
          // not the sanctions table, so the UI calls it a "budget estimate". Lets it
          // derive "remaining"/"over estimate" by exact subtraction instead of
          // back-computing from the rounded percentage.
          sanctionedMinor: sanctionedMinorString(budgetRow?.totalBE),
          // C24: split of totalExpenditure by major head of account (same debit set; sums to it). Omitted when not derivable.
          ...(categoryBreakdown ? { categoryBreakdown } : {}),
        };
      });
    },
    30,
  );
}
