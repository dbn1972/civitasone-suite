/**
 * DEF-16 / DEF-31 / DEF-33 — workflow-service's case registry and reject dispatch, wired for real.
 *
 * Before: workflow subscribed to `court.case.created` while court-service emits `court.case.registered`;
 * `legal.matter.created`, `citizen.request.created` and `workflow.case.create` had no emitter; and a rejected
 * payroll_run / asset_disposal task dispatched nothing. The fleet-wide gate could not see any of it because the
 * registry subscribed through a loop variable over bare string literals.
 *
 * These assertions pin the fixed wiring so a rename on either side fails CI:
 *   - every registry source topic is declared in workflow's OWN CONSUMED_EVENTS / COMMANDS map (the only
 *     shapes the analyzer can resolve) and the consumer subscribes through that map, never a bare literal;
 *   - each is declared in `EVENTS` of the owning service AND actually emitted by it;
 *   - each reject DISPATCH topic is a command the target service declares and subscribes to.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { loadContracts, type ServiceContract } from "./lib/topic-registry.js";

const contracts = loadContracts();
const svc = (name: string): ServiceContract => {
  const c = contracts.find((x) => x.service === name);
  if (!c) throw new Error(`no contract for ${name}`);
  return c;
};
const workflow = svc("workflow-service");

/** [workflow CONSUMED_EVENTS key, topic, owning service] */
const REGISTRY_SOURCES = [
  ["courtCaseRegistered", "court.case.registered", "court-service"],
  ["legalMatterCreated", "legal.matter.created", "legal-service"],
  ["helpdeskTicketCreated", "helpdesk.ticket.created", "helpdesk-service"],
  ["citizenRequestCreated", "citizen.request.created", "citizen-service"],
] as const;

describe("DEF-16/33 — case-registry source topics", () => {
  for (const [key, topic, owner] of REGISTRY_SOURCES) {
    it(`${topic}: declared by workflow (CONSUMED_EVENTS.${key}), declared AND emitted by ${owner}`, () => {
      const consumed = workflow.consumed.find((r) => r.key === key);
      expect(consumed?.topic).toBe(topic);
      expect(consumed?.mapName).toBe("CONSUMED_EVENTS");
      const produced = svc(owner).produced.find((r) => r.topic === topic);
      expect(produced, `${owner} EVENTS must declare ${topic}`).toBeDefined();
      const o = svc(owner);
      const wired = o.emittedInCode.has(topic) || o.referencedSymbols.has(`EVENTS.${produced!.key}`);
      expect(wired, `${owner} must actually emit ${topic}`).toBe(true);
    });
  }

  it("workflow.case.create is workflow's own declared command (generic intake), subscribed through COMMANDS", () => {
    expect(workflow.commands.find((r) => r.key === "createCase")?.topic).toBe("workflow.case.create");
    expect(workflow.referencedSymbols.has("COMMANDS.createCase")).toBe(true);
  });

  it("the old dead topic name court.case.created exists nowhere in service source", () => {
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name === "node_modules" || e.name === "dist") continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith(".ts") && readFileSync(p, "utf8").includes("court.case.created")) hits.push(p);
      }
    };
    for (const s of readdirSync("services")) if (existsSync(join("services", s, "src"))) walk(join("services", s, "src"));
    expect(hits).toEqual([]);
  });

  it("the registry consumer subscribes through the topics map, not bare string literals", () => {
    const src = readFileSync("services/workflow-service/src/modules/case-registry/consumer.ts", "utf8");
    const map = src.slice(src.indexOf("REGISTRATION_MAP"), src.indexOf("export function registerCaseRegistryConsumers"));
    expect(map).not.toMatch(/topic:\s*"/);
    for (const [key] of REGISTRY_SOURCES) expect(map).toContain(`CONSUMED_EVENTS.${key}`);
    expect(map).toContain("COMMANDS.createCase");
  });
});

describe("DEF-31 — reject commands reach the owning service", () => {
  const dispatch = (key: string) => workflow.dispatched.find((r) => r.key === key)?.topic;

  it("payroll_run reject -> payroll.run.reject, a command payroll-service declares and subscribes to", () => {
    expect(dispatch("payrollRunReject")).toBe("payroll.run.reject");
    const payroll = svc("payroll-service");
    expect(payroll.commands.some((r) => r.topic === "payroll.run.reject")).toBe(true);
    expect(payroll.referencedSymbols.has("COMMANDS.runReject")).toBe(true);
  });

  it("asset_disposal reject -> asset.dispose.reject, declared in asset-service CONSUMED and subscribed", () => {
    expect(dispatch("assetDisposeReject")).toBe("asset.dispose.reject");
    const asset = svc("asset-service");
    const ref = asset.consumed.find((r) => r.topic === "asset.dispose.reject");
    expect(ref).toBeDefined();
    expect(asset.referencedSymbols.has(`${ref!.mapName}.${ref!.key}`)).toBe(true);
  });
});
