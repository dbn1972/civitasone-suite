/**
 * DEF-24 / DEF-25 / DEF-26 -- producer/consumer contract for the finance-posting cluster.
 *
 *  refund-service  -> finance-service   refund.disbursement.completed / .reversed   (payout reaches the ledger)
 *  revenue-service -> finance-service   revenue.demand.raised / adjustment.applied / write_off.applied / waiver.applied
 *  grant-service   -> finance-service   finance.payment.eft.initiate carries fundId + scheme + rail reference
 *
 * Topic strings are asserted against BOTH owners' own topics maps (the CI analyzer only resolves a literal or the
 * service's own topics.ts entry), each consumer must be registered by the finance worker's module, and the module
 * catalogue + admin migration must declare the new finance -> refund soft dependency (module-catalogue-parity).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EVENTS as REFUND } from "../../services/refund-service/src/topics.js";
import { EVENTS as REVENUE } from "../../services/revenue-service/src/topics.js";
import { CONSUMED_EVENTS as FINANCE } from "../../services/finance-service/src/topics.js";
import { MODULE_CATALOGUE } from "../../packages/schemas/src/module-catalogue.js";

const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

describe("DEF-24 refund payouts -> finance", () => {
  it("finance consumes exactly the topics refund-service owns", () => {
    expect(FINANCE.refundDisbursementCompleted).toBe(REFUND.disbursementCompleted);
    expect(FINANCE.refundDisbursementReversed).toBe(REFUND.disbursementReversed);
    expect(REFUND.disbursementReversed).toBe("refund.disbursement.reversed");
  });

  it("refund-service emits both facts with the amount finance posts", () => {
    const src = read("services/refund-service/src/modules/reconciliation/consumer.ts");
    expect(src).toMatch(/topic: EVENTS\.disbursementCompleted[\s\S]{0,400}\.\.\.ledgerFacts/);
    expect(src).toMatch(/amountMinor: disb\.disbursedAmountMinor\.toString\(\)/);
    expect(src).toMatch(/topic: EVENTS\.disbursementReversed[\s\S]{0,500}amountMinor: pre\.disbursedAmountMinor\.toString\(\)/);
  });

  it("finance registers the payout consumers through its revenue-gl module", () => {
    expect(read("services/finance-service/src/modules/revenue-gl/consumer.ts")).toContain("registerRefundPayoutConsumers(queue)");
    const c = read("services/finance-service/src/modules/revenue-gl/refund-payout-consumer.ts");
    expect(c).toContain("CONSUMED_EVENTS.refundDisbursementCompleted");
    expect(c).toContain("CONSUMED_EVENTS.refundDisbursementReversed");
  });
});

describe("DEF-25 municipal demand / adjustment / write-off / waiver -> finance", () => {
  it("finance consumes exactly the topics revenue-service owns", () => {
    expect(FINANCE.revenueDemandRaised).toBe(REVENUE.demandRaised);
    expect(FINANCE.revenueAdjustmentApplied).toBe(REVENUE.adjustmentApplied);
    expect(FINANCE.revenueWriteOffApplied).toBe(REVENUE.writeOffApplied);
    expect(FINANCE.revenueWaiverApplied).toBe(REVENUE.waiverApplied);
    expect(REVENUE.waiverApplied).toBe("revenue.waiver.applied");
  });

  it("revenue-service emits the waiver fact on approval and ties a write-off to its demand", () => {
    const arrears = read("services/revenue-service/src/modules/arrears/consumer.ts");
    expect(arrears).toMatch(/topic: EVENTS\.waiverApplied[\s\S]{0,400}waiverId, demandId: row\.demandId[\s\S]{0,200}amountMinor: row\.amountMinor\.toString\(\)/);
    expect(arrears).toMatch(/topic: EVENTS\.writeOffApplied[\s\S]{0,500}demandId: writeOff\.demandId/);
  });

  it("finance registers the receivable consumers and the receipt clears the receivable on accrual tenants", () => {
    expect(read("services/finance-service/src/modules/revenue-gl/consumer.ts")).toContain("registerRevenueReceivableConsumers(queue)");
    const c = read("services/finance-service/src/modules/revenue-gl/receivable-consumer.ts");
    for (const t of ["revenueDemandRaised", "revenueWriteOffApplied", "revenueWaiverApplied", "revenueAdjustmentApplied"]) expect(c).toContain(`CONSUMED_EVENTS.${t}`);
    const receipt = read("services/finance-service/src/modules/revenue-billing/consumer.ts");
    expect(receipt).toMatch(/accountingBasis === "accrual"[\s\S]{0,300}clearAccruedTx\([\s\S]{0,200}assesseeId: p\.assesseeId/); // BBPS clears at assessee level
    expect(receipt).toContain("receiptLines(amount, cleared");
    expect(read("services/finance-service/src/modules/revenue-gl/receivable-consumer.ts")).toContain("clearAccruedTx(");
  });
});

describe("DEF-26 grant release -> finance carries the fund and a real rail reference", () => {
  it("every EFT command grant-service publishes carries the fund context", () => {
    const d = read("services/grant-service/src/modules/disbursement/consumer.ts");
    const e = read("services/grant-service/src/modules/disbursement/eoffice-consumer.ts");
    expect((d.match(/\.\.\.fundCtx/g) ?? []).length).toBe(2); // first release + retry
    expect(e).toMatch(/\.\.\.fundCtx/); // post-approval release
    expect(read("services/grant-service/src/modules/disbursement/fund-context.ts")).toMatch(/fundId: scheme\.fundId/);
  });

  it("finance passes fund, scheme and a producer-supplied rail reference through to finance.payment.made", () => {
    const f = read("services/finance-service/src/modules/integrations/consumer.ts");
    expect(f).toMatch(/\.\.\.\(p\.fundId \? \{ fundId: p\.fundId \} : \{\}\)/);
    expect(f).toMatch(/\.\.\.\(p\.railReference \? \{ railReference: p\.railReference \} : \{\}\)/);
    expect(f).toContain("INVALID_FUND_ID");
  });

  it("grant-service no longer marks a disbursement paid without a real rail reference", () => {
    const d = read("services/grant-service/src/modules/disbursement/consumer.ts");
    expect(d).toContain("disbursement_awaiting_rail_reference");
    expect(d).toContain("pfms_reconcile_missing_rail_reference");
  });
});

describe("module catalogue + admin registry migration (finance -> refund soft dependency)", () => {
  it("the catalogue declares it and migration 0071 rewrites the finance row to match", () => {
    const fin = MODULE_CATALOGUE.find((m) => m.id === "finance")!;
    for (const dep of ["refund", "revenue", "grant"]) expect(fin.softDeps).toContain(dep);
    const sql = read("services/admin-service/migrations/0071_finance_soft_deps_refund.sql");
    const arr = `ARRAY[${fin.softDeps.map((d) => `'${d}'`).join(",")}]::text[]`;
    expect(sql).toContain(arr);
    expect(sql).toMatch(/BEGIN;[\s\S]*UPDATE composition\.module_registry[\s\S]*WHERE id = 'finance'[\s\S]*COMMIT;/);
  });
});
