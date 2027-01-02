import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const rolesMock = vi.fn();
const recoveriesMock = vi.fn();
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => rolesMock() }));
vi.mock("../_data/loaders", () => ({
  getRecoveries: (...a: unknown[]) => recoveriesMock(...a),
  getEmployeeLabels: async () => ({ "22222222-2222-4222-8222-222222222222": "Asha Rao (E-101)" }),
  currentPeriodIst: () => "2027-01",
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import AdvanceRecoveriesPage from "./page";

describe("advance recoveries page", () => {
  beforeEach(() => {
    recoveriesMock.mockReset();
    rolesMock.mockReturnValue(["payroll_officer"]);
    recoveriesMock.mockResolvedValue({
      data: [
        { advanceId: "a1", advanceNo: "ADV-001", employeeId: "22222222-2222-4222-8222-222222222222", kind: "principal", seq: 1, duePeriod: "2027-01", remainingMinor: 250000 },
        { advanceId: "a2", advanceNo: "ADV-002", employeeId: "22222222-2222-4222-8222-222222222222", kind: "interest", seq: 1, duePeriod: "2027-01", remainingMinor: 1050 },
      ],
      source: "api",
    });
  });

  it("defaults to the current payroll month and totals what is due exactly", async () => {
    render(await AdvanceRecoveriesPage({ searchParams: Promise.resolve({}) }));
    expect(recoveriesMock).toHaveBeenCalledWith("2027-01");
    expect(screen.getByRole("status")).toHaveTextContent("2 instalments due for");
    expect(screen.getByRole("status")).toHaveTextContent("₹2,510.50");
  });

  it("uses a valid period from the query and ignores a malformed one", async () => {
    await AdvanceRecoveriesPage({ searchParams: Promise.resolve({ period: "2027-03" }) });
    expect(recoveriesMock).toHaveBeenLastCalledWith("2027-03");
    await AdvanceRecoveriesPage({ searchParams: Promise.resolve({ period: "garbage" }) });
    expect(recoveriesMock).toHaveBeenLastCalledWith("2027-01");
  });

  it("is payroll-staff only", async () => {
    rolesMock.mockReturnValue(["employee"]);
    render(await AdvanceRecoveriesPage({ searchParams: Promise.resolve({}) }));
    expect(recoveriesMock).not.toHaveBeenCalled();
  });
});
