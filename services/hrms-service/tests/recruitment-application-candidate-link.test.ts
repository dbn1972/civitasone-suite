/**
 * UAT D4: an application persists the candidate profile it belongs to (matched on normalised email within the
 * tenant), through both insert paths. A tx stub captures the row handed to INSERT.
 */
import { describe, it, expect } from "vitest";
import * as repo from "../src/modules/recruitment/repo.js";
import * as eligibilityRepo from "../src/modules/recruitment/eligibility-repo.js";

const TENANT = "aaaaaaaa-0274-4000-8000-0000000000d4";
const CANDIDATE = "cccccccc-0274-4000-8000-0000000000d4";

function fakeTx(candidateRows: Array<{ id: string }>) {
  const inserted: Array<Record<string, unknown>> = [];
  let lookups = 0;
  const select = () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => { lookups++; return candidateRows; } }) }) }) });
  const insert = () => ({ values: async (row: Record<string, unknown>) => { inserted.push(row); } });
  return { tx: { select, insert } as never, inserted, lookups: () => lookups };
}
const row = (over: Record<string, unknown> = {}) => ({
  id: "bbbbbbbb-0274-4000-8000-0000000000d4", tenantId: TENANT, jobOpeningId: "dddddddd-0274-4000-8000-0000000000d4",
  applicantName: "Asha Verma", email: "Asha.Verma@Example.com", createdBy: "aaaaaaaa-0274-4000-8000-0000000000a1", updatedBy: "aaaaaaaa-0274-4000-8000-0000000000a1", ...over,
}) as never;

describe("application <-> candidate link (D4)", () => {
  it("repo.insertApplication stores the matching candidate id", async () => {
    const t = fakeTx([{ id: CANDIDATE }]);
    await repo.insertApplication(t.tx, row());
    expect(t.inserted[0]).toMatchObject({ candidateId: CANDIDATE, applicantName: "Asha Verma" });
  });
  it("eligibility-repo.insertApplication stores it too", async () => {
    const t = fakeTx([{ id: CANDIDATE }]);
    await eligibilityRepo.insertApplication(t.tx, row());
    expect(t.inserted[0]).toMatchObject({ candidateId: CANDIDATE });
  });
  it("no candidate profile -> candidateId stays unset (HR-recorded applicant)", async () => {
    const t = fakeTx([]);
    await repo.insertApplication(t.tx, row());
    expect(t.inserted[0]).not.toHaveProperty("candidateId");
  });
  it("an explicit candidateId is kept and not re-looked-up; no email -> no lookup", async () => {
    const t = fakeTx([{ id: "ffffffff-0000-4000-8000-000000000000" }]);
    await repo.insertApplication(t.tx, row({ candidateId: CANDIDATE }));
    expect(t.inserted[0]).toMatchObject({ candidateId: CANDIDATE });
    expect(t.lookups()).toBe(0);
    await repo.insertApplication(t.tx, row({ email: null }));
    expect(t.lookups()).toBe(0);
  });
});
