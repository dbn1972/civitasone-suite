/**
 * D-F1 backfill: give every EXISTING budget allocation (budget.finance_budget_allocation) that has no BE/RE row in
 * budget.finance_budgets the row the journal / payment / bill-posting provision control reads, so those heads can be spent
 * against without a hand-seeded BE. New allocations get the row in the allocation consumer (allocation-repo.ts
 * syncBudgetProvisionTx); this script is only for allocations written before that fix.
 *
 * BE = RE = allocated_minor; utilised_minor = the allocation's actual_minor (so a head that is already spent does not
 * start with full headroom). An existing BE/RE row is never touched.
 *
 * OWNER-RUN / DEPLOY-GATED (same class as backfill-standard-gl-heads.ts and backfill-sanction-approvals.ts): both tables
 * are FORCE ROW LEVEL SECURITY on app.tenant_id and the finance migrations run as the RLS-enforced finance_svc role, so a
 * SQL migration would see zero tenants and silently do nothing. Run this with the owner/admin DATABASE_URL (tenant
 * discovery needs to see every tenant), or pass --tenant explicitly. Each tenant is written in its own transaction with a
 * transaction-local set_config('app.tenant_id', ...) (never a session SET: pgbouncer transaction pooling).
 *
 * DRY RUN BY DEFAULT. From services/finance-service:
 *   DATABASE_URL=... pnpm exec tsx scripts/backfill-budget-provision.ts [--tenant <uuid> ...]          # report only
 *   DATABASE_URL=... pnpm exec tsx scripts/backfill-budget-provision.ts --apply [--tenant <uuid> ...]  # write
 * Idempotent: ON CONFLICT (tenant_id, head_id, fy) DO NOTHING; a second --apply finds nothing to do.
 */
import { pathToFileURL } from "node:url";
import postgres from "postgres";

type Sql = ReturnType<typeof postgres>;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BudgetProvisionPlan { tenantId: string; headId: string; fy: string; allocatedMinor: string; utilisedMinor: string }

function inTenant<T>(sql: Sql, tenantId: string, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return fn(tx as unknown as Sql);
  }) as Promise<T>;
}

async function tenantsToScan(sql: Sql, tenants?: string[]): Promise<string[]> {
  if (tenants && tenants.length > 0) return [...new Set(tenants)];
  const rows = await sql<{ tenant_id: string }[]>`SELECT DISTINCT tenant_id::text AS tenant_id FROM budget.finance_budget_allocation ORDER BY 1`;
  return rows.map((r) => r.tenant_id);
}

export async function planBudgetProvision(sql: Sql, tenants?: string[]): Promise<BudgetProvisionPlan[]> {
  for (const t of tenants ?? []) if (!UUID_RE.test(t)) throw new Error(`not a tenant uuid: ${t}`);
  const plans: BudgetProvisionPlan[] = [];
  for (const tenantId of await tenantsToScan(sql, tenants)) {
    plans.push(...await inTenant(sql, tenantId, async (tx) => {
      const rows = await tx<{ head_id: string; fy: string; allocated: string; actual: string }[]>`
        SELECT a.head_id::text AS head_id, a.fy, a.allocated_minor::text AS allocated, a.actual_minor::text AS actual
          FROM budget.finance_budget_allocation a
         WHERE a.tenant_id = ${tenantId}::uuid AND a.allocated_minor > 0
           AND NOT EXISTS (SELECT 1 FROM budget.finance_budgets b WHERE b.tenant_id = a.tenant_id AND b.head_id = a.head_id AND b.fy = a.fy)
         ORDER BY a.fy, a.head_id`;
      return rows.map((r) => ({ tenantId, headId: r.head_id, fy: r.fy, allocatedMinor: r.allocated, utilisedMinor: r.actual }));
    }));
  }
  return plans;
}

/** Writes the plans, one transaction per tenant; returns how many rows were inserted. Never touches an existing row. */
export async function applyBudgetProvision(sql: Sql, plans: BudgetProvisionPlan[]): Promise<number> {
  const byTenant = new Map<string, BudgetProvisionPlan[]>();
  for (const p of plans) {
    if (!UUID_RE.test(p.tenantId)) throw new Error(`not a tenant uuid: ${p.tenantId}`);
    byTenant.set(p.tenantId, [...(byTenant.get(p.tenantId) ?? []), p]);
  }
  let n = 0;
  for (const [tenantId, list] of byTenant) {
    n += await inTenant(sql, tenantId, async (tx) => {
      let c = 0;
      for (const p of list) {
        const res = await tx`
          INSERT INTO budget.finance_budgets (tenant_id, head_id, fy, be_minor, re_minor, utilised_minor, created_by, updated_by)
          SELECT a.tenant_id, a.head_id, a.fy, a.allocated_minor, a.allocated_minor, a.actual_minor, a.updated_by, a.updated_by
            FROM budget.finance_budget_allocation a
           WHERE a.tenant_id = ${tenantId}::uuid AND a.head_id = ${p.headId}::uuid AND a.fy = ${p.fy}
          ON CONFLICT (tenant_id, head_id, fy) DO NOTHING`;
        c += res.count;
      }
      return c;
    });
  }
  return n;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const tenants: string[] = [];
  for (let i = 0; i < args.length; i++) if (args[i] === "--tenant" && args[i + 1]) tenants.push(args[++i]!);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const sql = postgres(url, { max: 1 });
  try {
    if (tenants.length === 0) {
      const [{ n }] = await sql<{ n: string }[]>`SELECT count(DISTINCT tenant_id)::text AS n FROM budget.finance_budget_allocation`;
      if (n === "0") process.stderr.write("WARNING: 0 tenants visible - are you running under an owner/BYPASSRLS DATABASE_URL? FORCE RLS hides every tenant from a service role (finance_svc), so this run would silently find nothing to do. Pass --tenant <uuid> or use the owner role.\n");
    }
    const plans = await planBudgetProvision(sql, tenants);
    for (const p of plans) process.stdout.write(`${p.tenantId} ${p.fy} ${p.headId} BE=RE=${p.allocatedMinor} utilised=${p.utilisedMinor}\n`);
    if (!apply) { process.stdout.write(`DRY RUN: ${plans.length} BE/RE rows would be created. Re-run with --apply to write.\n`); return; }
    const n = await applyBudgetProvision(sql, plans);
    process.stdout.write(`APPLIED: ${n} BE/RE rows created.\n`);
  } finally {
    await sql.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => { process.stderr.write(`${(err as Error).message}\n`); process.exit(1); });
}
