/**
 * Employee commands unit tests — mock-based.
 * Tests all command functions that publish to queue.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";

const { publishMock, putMock, invalidateMock, insertValuesMock, enqueueMock } = vi.hoisted(() => ({
  publishMock: vi.fn(async () => randomUUID()),
  putMock: vi.fn(async () => undefined),
  invalidateMock: vi.fn(async () => undefined),
  insertValuesMock: vi.fn(),
  enqueueMock: vi.fn(async () => undefined),
}));

// UAT F127: createEmployee now writes the employee-create audit event to the
// outbox in the insert's transaction; capture it separately from the row insert.
// UAT D1/D2: the category lookup reads the engagement tables, which this mock-db suite does not model.
vi.mock("../src/modules/employee/engagement-policy.js", async (orig) => ({
  ...(await orig<typeof import("../src/modules/employee/engagement-policy.js")>()),
  resolveEngagementCategory: async () => "legacy",
}));
vi.mock("../src/shared/outbox.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  enqueue: (...a: any[]) => enqueueMock(...a),
}));

vi.mock("../src/shared/infra.js", () => ({
  queue: { publish: (...a: any[]) => publishMock(...a) },
  cache: { put: (...a: any[]) => putMock(...a), invalidate: (...a: any[]) => invalidateMock(...a), makeKey: (...parts: string[]) => parts.join(":") },
}));

// createEmployee does a direct Drizzle insert (no queue/cache) -- capture the
// exact .values() object so we can assert every validated field actually
// reaches the insert (HR-A deep-verify: several fields -- category, station,
// managerId, pran, pan, aadhaarRef, bankAccountNo, bankIfsc, esicIpNumber,
// uanNumber, gstin, sacCode, agencyRef, napsId, disability -- passed
// createEmployeeBody validation but were silently dropped before this insert).
vi.mock("../src/shared/db.js", () => ({
  db: {},
  scopedRead: async (fn: any) =>
    fn({
      insert: (_table: unknown) => ({
        values: (v: unknown) => {
          insertValuesMock(v);
          return { returning: async (_sel: unknown) => [{ id: "11111111-1111-1111-1111-111111111111" }] };
        },
      }),
    }),
}));

import {
  createEmployee, confirmEmployee, transferEmployee,
  separateEmployee, updateEmployee,
  submitTransferForApproval, submitPromotionForApproval,
} from "../src/modules/employee/commands.js";
import type { RequestContext } from "@civitasone/types";

const TENANT = "10000000-aaaa-4000-8000-000000000001";
const ACTOR = "20000000-bbbb-4000-8000-000000000001";

function ctx(): RequestContext {
  return { tenantId: TENANT, actorId: ACTOR, roles: ["hr_admin"], correlationId: randomUUID(), sessionId: "s1" } as RequestContext;
}

beforeEach(() => { vi.clearAllMocks(); });

describe("createEmployee", () => {
  it("UAT F127: emits one employee-create audit event (ids only) inside the insert transaction", async () => {
    const r = await createEmployee(ctx(), {
      employeeNo: "EMP-F127", fullName: "Audit Person", departmentId: randomUUID(),
      designationId: randomUUID(), dateOfJoining: "2026-01-01",
      employeeType: "permanent" as any, basicMinor: 5000000n, currency: "INR", pan: "ABCDE1234F",
    } as any);
    expect(enqueueMock).toHaveBeenCalledOnce();
    const [tx, event] = enqueueMock.mock.calls[0] as unknown as [{ insert: unknown }, Record<string, any>];
    // same transaction object the employee row was inserted through
    expect(typeof tx.insert).toBe("function");
    expect(event).toMatchObject({
      topic: "audit.event.record", eventType: "audit.event.record",
      tenantId: TENANT, actorId: ACTOR,
      payload: { service: "hrms", action: "create", resourceType: "employee", resourceId: r.id, outcome: "success" },
    });
    expect(JSON.stringify(event.payload)).not.toContain("Audit Person");
  });

  it("inserts a row and returns accepted", async () => {
    const r = await createEmployee(ctx(), {
      employeeNo: "EMP001", fullName: "Test", departmentId: randomUUID(),
      designationId: randomUUID(), dateOfJoining: "2026-01-01",
      employeeType: "permanent" as any, basicMinor: 5000000n, currency: "INR",
    } as any);
    expect(r.status).toBe("accepted");
    expect(r.id).toBeDefined();
    expect(insertValuesMock).toHaveBeenCalledOnce();
  });

  it("persists category, station, managerId, pran and other statutory/type-specific fields (HR-A finding: previously silently dropped)", async () => {
    const mgr = randomUUID();
    await createEmployee(ctx(), {
      employeeNo: "EMP002", fullName: "Test Two", departmentId: randomUUID(),
      designationId: randomUUID(), dateOfJoining: "2026-01-01",
      employeeType: "permanent", basicMinor: 5000000n, currency: "INR",
      category: "OBC", station: "CGO Complex, New Delhi", managerId: mgr,
      pran: "110012345678", pan: "ABCDE1234F", aadhaarRef: "masked-ref-1",
      bankAccountNo: "00011122233", bankIfsc: "SBIN0001234",
      esicIpNumber: "3100000000", uanNumber: "100200300400",
      gstin: "29ABCDE1234F1Z5", sacCode: "998311",
      agencyRef: "AG/DEP/2025/017", napsId: "NAPS-2025-0001",
      disability: true,
    } as any);
    expect(insertValuesMock).toHaveBeenCalledOnce();
    const inserted = insertValuesMock.mock.calls[0][0];
    expect(inserted.category).toBe("OBC");
    expect(inserted.station).toBe("CGO Complex, New Delhi");
    expect(inserted.managerId).toBe(mgr);
    expect(inserted.pran).toBe("110012345678");
    expect(inserted.pan).toBe("ABCDE1234F");
    expect(inserted.aadhaarRef).toBe("masked-ref-1");
    expect(inserted.bankAccountNo).toBe("00011122233");
    expect(inserted.bankIfsc).toBe("SBIN0001234");
    expect(inserted.esicIpNumber).toBe("3100000000");
    expect(inserted.uanNumber).toBe("100200300400");
    expect(inserted.gstin).toBe("29ABCDE1234F1Z5");
    expect(inserted.sacCode).toBe("998311");
    expect(inserted.agencyRef).toBe("AG/DEP/2025/017");
    expect(inserted.napsId).toBe("NAPS-2025-0001");
    expect(inserted.disability).toBe(true);
  });

  it("defaults the new optional fields to null/false when omitted (no regression for minimal payloads)", async () => {
    await createEmployee(ctx(), {
      employeeNo: "EMP003", fullName: "Test Three", departmentId: randomUUID(),
      designationId: randomUUID(), dateOfJoining: "2026-01-01",
      employeeType: "permanent", basicMinor: 0n, currency: "INR",
    } as any);
    const inserted = insertValuesMock.mock.calls[0][0];
    expect(inserted.category).toBeNull();
    expect(inserted.station).toBeNull();
    expect(inserted.managerId).toBeNull();
    expect(inserted.pran).toBeNull();
    expect(inserted.disability).toBe(false);
  });
});

describe("confirmEmployee", () => {
  it("publishes confirm command", async () => {
    const r = await confirmEmployee(ctx(), randomUUID(), { confirmationDate: "2026-06-01" } as any);
    expect(r.status).toBe("accepted");
    expect(publishMock).toHaveBeenCalledOnce();
    expect(invalidateMock).toHaveBeenCalledOnce();
  });
});

describe("transferEmployee", () => {
  it("publishes transfer command", async () => {
    const r = await transferEmployee(ctx(), randomUUID(), {
      fromDeptId: randomUUID(), toDeptId: randomUUID(), effectiveDate: "2026-07-01",
    } as any);
    expect(r.status).toBe("accepted");
    expect(publishMock).toHaveBeenCalledOnce();
  });
});

describe("submitTransferForApproval", () => {
  it("publishes transfer submit-approval command", async () => {
    const r = await submitTransferForApproval(ctx(), randomUUID(), {
      fromDeptId: randomUUID(), toDeptId: randomUUID(), effectiveDate: "2026-07-01",
    } as any);
    expect(r.status).toBe("accepted");
    expect(r.id).toBeDefined(); // new transfer ID
    expect(publishMock).toHaveBeenCalledOnce();
  });
});

describe("submitPromotionForApproval", () => {
  it("publishes promotion submit-approval command", async () => {
    const r = await submitPromotionForApproval(ctx(), randomUUID(), {
      fromDesigId: randomUUID(), toDesigId: randomUUID(), effectiveDate: "2026-08-01",
    } as any);
    expect(r.status).toBe("accepted");
    expect(r.id).toBeDefined();
    expect(publishMock).toHaveBeenCalledOnce();
  });
});

describe("separateEmployee", () => {
  it("publishes separate command", async () => {
    const r = await separateEmployee(ctx(), randomUUID(), {
      separationType: "retirement", effectiveDate: "2026-06-30", encashmentDays: 200,
    } as any);
    expect(r.status).toBe("accepted");
    expect(publishMock).toHaveBeenCalledOnce();
  });
});

describe("updateEmployee", () => {
  it("publishes update command", async () => {
    const r = await updateEmployee(ctx(), randomUUID(), {
      mobile: "9876543210", email: "x@gov.in",
    } as any);
    expect(r.status).toBe("accepted");
    expect(publishMock).toHaveBeenCalledOnce();
  });

  it("forwards statutory / type-specific identifiers + managerId onto the queue payload", async () => {
    const mgr = randomUUID();
    await updateEmployee(ctx(), randomUUID(), {
      managerId: mgr,
      esicIpNumber: "3100000000", pran: "110012345678",
      gstin: "29ABCDE1234F1Z5", sacCode: "998311",
      agencyRef: "AG/DEP/2025/017", napsId: "NAPS-2025-0001",
    } as any);
    const payload = publishMock.mock.calls[0][1].payload;
    expect(payload.managerId).toBe(mgr);
    expect(payload.esicIpNumber).toBe("3100000000");
    expect(payload.pran).toBe("110012345678");
    expect(payload.gstin).toBe("29ABCDE1234F1Z5");
    expect(payload.sacCode).toBe("998311");
    expect(payload.agencyRef).toBe("AG/DEP/2025/017");
    expect(payload.napsId).toBe("NAPS-2025-0001");
  });

  // Data-corruption guard: bankAccountNo/bankIfsc are masked on read
  // (pii-mask.ts maskValue -- "*******1234"). A caller that echoes that
  // masked placeholder straight back on save (the EditEmployeeForm.tsx bug
  // fixed alongside this guard) must never have it persisted over the real
  // value -- it must be rejected before the update is even queued.
  describe("masked-placeholder write-back guard", () => {
    it("rejects a masked-placeholder bankAccountNo instead of publishing it", async () => {
      await expect(
        updateEmployee(ctx(), randomUUID(), { bankAccountNo: "*******2345" } as any),
      ).rejects.toThrow(/masked/i);
      expect(publishMock).not.toHaveBeenCalled();
    });

    it("rejects a masked-placeholder bankIfsc instead of publishing it", async () => {
      await expect(
        updateEmployee(ctx(), randomUUID(), { bankIfsc: "*******1234" } as any),
      ).rejects.toThrow(/masked/i);
      expect(publishMock).not.toHaveBeenCalled();
    });

    it("rejects when either field is a masked placeholder even if the other is genuine", async () => {
      await expect(
        updateEmployee(ctx(), randomUUID(), {
          bankAccountNo: "00099988877", bankIfsc: "*******1234",
        } as any),
      ).rejects.toThrow(/masked/i);
      expect(publishMock).not.toHaveBeenCalled();
    });

    it("still forwards a genuine new bankAccountNo/bankIfsc onto the queue payload", async () => {
      await updateEmployee(ctx(), randomUUID(), {
        bankAccountNo: "00099988877", bankIfsc: "HDFC0001234",
      } as any);
      expect(publishMock).toHaveBeenCalledOnce();
      const payload = publishMock.mock.calls[0][1].payload;
      expect(payload.bankAccountNo).toBe("00099988877");
      expect(payload.bankIfsc).toBe("HDFC0001234");
    });
  });
});
