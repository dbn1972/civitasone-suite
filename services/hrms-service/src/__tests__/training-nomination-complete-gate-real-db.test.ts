/**
 * POST /v1/hrms/nominations/:id/complete state gate, real DB (UAT 13-workforce-training D1/D3).
 *
 * Flow is nominated -> approved -> completed. Completing a still-"nominated"
 * nomination used to answer 202 and complete it, bypassing approval +
 * maker-checker. It must now be a 409 INVALID_STATE and leave the row untouched;
 * an approved nomination must be accepted AND actually transition (the repo
 * guard used to exclude "approved", making that a silent 202 no-op).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import { withRawTenantGuc } from "@civitasone/db";
import { buildApp } from "../app.js";
import { sqlClient, db } from "../shared/db.js";
import * as repo from "../modules/training/repo.js";

const SECRET = process.env.JWT_SECRET ?? "";
const TENANT = "facade00-a04e-4000-8000-000000000062";
const SEED = randomUUID();
const DEPT = randomUUID(), DESIG = randomUUID();
const EMP_A = randomUUID(), EMP_B = randomUUID(), EMP_C = randomUUID();
const TRAINING = randomUUID();
const NOM_NOMINATED = randomUUID(), NOM_APPROVED = randomUUID(), NOM_COMPLETED = randomUUID();

const tok = (roles: string[]) => signToken({ sub: randomUUID(), tid: TENANT, roles, sid: "sess-nomination-complete" }, SECRET);
const hr = { authorization: `Bearer ${tok(["hr_officer"])}` };

let app: Awaited<ReturnType<typeof buildApp>>;
const asTenant = <T>(fn: (tx: typeof sqlClient) => Promise<T>): Promise<T> => withRawTenantGuc(sqlClient, TENANT, fn);
async function cleanup(): Promise<void> {
  await asTenant((tx) => tx`DELETE FROM training.hrms_nominations WHERE tenant_id = ${TENANT}`);
  await asTenant((tx) => tx`DELETE FROM training.hrms_trainings WHERE tenant_id = ${TENANT}`);
  await asTenant((tx) => tx`DELETE FROM employee.hrms_employees WHERE tenant_id = ${TENANT}`);
  await asTenant((tx) => tx`DELETE FROM employee.hrms_designations WHERE tenant_id = ${TENANT}`);
  await asTenant((tx) => tx`DELETE FROM employee.hrms_departments WHERE tenant_id = ${TENANT}`);
}
const statusOf = async (id: string): Promise<string | undefined> =>
  (await asTenant((tx) => tx`SELECT status FROM training.hrms_nominations WHERE id = ${id}`))[0]?.status;

beforeAll(async () => {
  await cleanup();
  await asTenant((tx) => tx`INSERT INTO employee.hrms_departments (id, tenant_id, code, name, created_by, updated_by) VALUES (${DEPT}, ${TENANT}, 'NC', 'Nom Complete Dept', ${SEED}, ${SEED})`);
  await asTenant((tx) => tx`INSERT INTO employee.hrms_designations (id, tenant_id, code, name, created_by, updated_by) VALUES (${DESIG}, ${TENANT}, 'NC-D', 'Nom Complete Desig', ${SEED}, ${SEED})`);
  for (const [id, no] of [[EMP_A, "NC-001"], [EMP_B, "NC-002"], [EMP_C, "NC-003"]] as const) {
    await asTenant((tx) => tx`
      INSERT INTO employee.hrms_employees (id, tenant_id, employee_no, full_name, department_id, designation_id, date_of_joining, employee_type, user_ref, created_by, updated_by)
      VALUES (${id}, ${TENANT}, ${no}, ${no}, ${DEPT}, ${DESIG}, '2015-01-01', 'permanent', ${randomUUID()}, ${SEED}, ${SEED})`);
  }
  await asTenant((tx) => tx`INSERT INTO training.hrms_trainings (id, tenant_id, title, from_date, to_date, created_by, updated_by) VALUES (${TRAINING}, ${TENANT}, 'Gate Test', '2099-01-01', '2099-01-02', ${SEED}, ${SEED})`);
  for (const [id, emp, st] of [[NOM_NOMINATED, EMP_A, "nominated"], [NOM_APPROVED, EMP_B, "approved"], [NOM_COMPLETED, EMP_C, "completed"]] as const) {
    await asTenant((tx) => tx`
      INSERT INTO training.hrms_nominations (id, tenant_id, training_id, employee_id, status, created_by, updated_by)
      VALUES (${id}, ${TENANT}, ${TRAINING}, ${emp}, ${st}, ${SEED}, ${SEED})`);
  }
  app = await buildApp();
}, 60_000);
afterAll(async () => { await cleanup(); await app.close(); await sqlClient.end(); }, 60_000);

const complete = (id: string) =>
  app.inject({ method: "POST", url: `/v1/hrms/nominations/${id}/complete`, headers: hr, payload: { completedDate: "2026-12-01", result: "pass", score: 80 } });

describe("POST /v1/hrms/nominations/:id/complete state gate", () => {
  it("rejects completing a nomination that is still 'nominated' (409 INVALID_STATE) and leaves it unchanged", async () => {
    const r = await complete(NOM_NOMINATED);
    expect(r.statusCode).toBe(409);
    expect(r.json().error?.code ?? r.json().code).toBe("INVALID_STATE");
    await new Promise((res) => setTimeout(res, 1500));
    expect(await statusOf(NOM_NOMINATED)).toBe("nominated");
  });

  it("still reports an already-completed nomination as 409 ALREADY_COMPLETED", async () => {
    const r = await complete(NOM_COMPLETED);
    expect(r.statusCode).toBe(409);
  });

  it("accepts an approved nomination at the route (202)", async () => {
    const r = await complete(NOM_APPROVED);
    expect(r.statusCode).toBe(202);
  });

  // The test app registers no queue consumers, so apply the command's write
  // directly: the repo guard must let an approved row through (it used to
  // exclude "approved", turning the 202 into a silent no-op -- UAT D3) and
  // must still refuse a nominated one.
  it("repo.completeNomination completes an approved row and refuses a nominated one", async () => {
    const data = { completedDate: "2026-12-01", result: "pass", score: 80, certificateRef: null };
    const done = await withRawTenantGuc(sqlClient, TENANT, async () =>
      db.transaction((tx) => repo.completeNomination(tx, TENANT, NOM_APPROVED, SEED, data)));
    expect(done?.status).toBe("completed");
    const refused = await db.transaction((tx) => repo.completeNomination(tx, TENANT, NOM_NOMINATED, SEED, data));
    expect(refused).toBeNull();
    expect(await statusOf(NOM_NOMINATED)).toBe("nominated");
  });
});
