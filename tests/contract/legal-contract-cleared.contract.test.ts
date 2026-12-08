/**
 * DEF-32 -- producer/consumer contract for legal.contract_review.cleared.
 *
 * legal-service emitted it, procurement cached it for 24h and nothing gated on it, contract-service never consumed it.
 * This pins both consumers to the producer: the topic string, the payload fields the producer really builds, the consumers'
 * subscription through THEIR OWN topics map (the CI analyzer resolves only string literals / the service's own topics.ts), and
 * the worker registration that makes the subscription live.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EVENTS as LEGAL_EVENTS } from "../../services/legal-service/src/topics.js";
import { CONSUMED_EVENTS as PROC_CONSUMED } from "../../services/procurement-service/src/topics.js";
import { CONSUMED_EVENTS as CONTRACT_CONSUMED } from "../../services/contract-service/src/topics.js";
import { MODULE_CATALOGUE } from "../../packages/schemas/src/module-catalogue.js";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("legal.contract_review.cleared contract (legal-service -> procurement-service, contract-service)", () => {
  it("both consumers use the exact topic legal-service emits", () => {
    expect(LEGAL_EVENTS.contractReviewCleared).toBe("legal.contract_review.cleared");
    expect(PROC_CONSUMED.legalContractCleared).toBe(LEGAL_EVENTS.contractReviewCleared);
    expect(CONTRACT_CONSUMED.legalContractCleared).toBe(LEGAL_EVENTS.contractReviewCleared);
  });

  it("the producer payload carries the fields both consumers read (reviewId, contractRef, valueMinor)", () => {
    const producer = read("services/legal-service/src/modules/contracts/consumer.ts");
    expect(producer).toMatch(/payload: \{ reviewId: p\.reviewId, contractRef: review\.contractRef, valueMinor: /);
    for (const f of ["services/procurement-service/src/modules/clearance/consumer.ts", "services/contract-service/src/modules/contracts/legal-consumer.ts"]) {
      const c = read(f);
      expect(c, f).toMatch(/reviewId/);
      expect(c, f).toMatch(/contractRef/);
      expect(c, f).toMatch(/valueMinor/);
    }
  });

  it("each consumer subscribes through its own topics map and the worker registers it", () => {
    expect(read("services/procurement-service/src/modules/clearance/consumer.ts")).toMatch(/queue\.subscribe\(CONSUMED_EVENTS\.legalContractCleared,/);
    expect(read("services/procurement-service/src/worker.ts")).toMatch(/registerClearanceConsumers\(queue\)/);
    expect(read("services/contract-service/src/modules/contracts/legal-consumer.ts")).toMatch(/queue\.subscribe\(CONSUMED_EVENTS\.legalContractCleared,/);
    expect(read("services/contract-service/src/worker.ts")).toMatch(/registerLegalClearanceConsumers\(queue\)/);
  });

  it("the gates read what the consumers store (PO approval and contract activation are wired, not dead)", () => {
    expect(read("services/procurement-service/src/modules/po/consumer.ts")).toMatch(/evaluateLegalGateTx\(/);
    expect(read("services/contract-service/src/modules/contracts/consumer.ts")).toMatch(/assertLegalCleared\(/);
    expect(read("services/contract-service/src/modules/contracts/commands.ts")).toMatch(/assertLegalClearedForActivation\(/);
  });

  it("the module catalogue declares both consumers' dependency on legal", () => {
    const soft = (id: string) => MODULE_CATALOGUE.find((m) => m.id === id)?.softDeps ?? [];
    expect(soft("procurement")).toContain("legal");
    expect(soft("contract")).toContain("legal");
  });
});
