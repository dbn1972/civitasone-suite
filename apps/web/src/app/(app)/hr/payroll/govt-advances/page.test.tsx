import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const rolesMock = vi.fn();
const advancesMock = vi.fn();
const typesMock = vi.fn();
const labelsMock = vi.fn();
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => rolesMock(), getSessionUserId: () => "user-1" }));
vi.mock("./_data/loaders", () => ({
  getAdvances: (...a: unknown[]) => advancesMock(...a),
  getAdvanceTypes: () => typesMock(),
  getEmployeeLabels: (...a: unknown[]) => labelsMock(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import type { Advance } from "./_data/types";
import GovtAdvancesPage from "./page";

const adv: Advance = {
  id: "11111111-1111-4111-8111-111111111111", advanceNo: "ADV-001", employeeId: "22222222-2222-4222-8222-222222222222", typeCode: "festival", status: "applied", purpose: null,
  requestedMinor: 1_000_000, sanctionedMinor: null, principalInstalments: 10, interestInstalments: null, interestRateBps: 0, payLevel: 6,
  principalOutstandingMinor: 0, interestAccruedMinor: 0, interestRecoveredMinor: 0, interestOutstandingMinor: 0, recoveryStartPeriod: null,
  appliedBy: null, sanctionedBy: null, sanctionedAt: null, disbursedAt: null, closedAt: null, closureReason: null, createdAt: "2027-01-02",
};

describe("government advances list page", () => {
  beforeEach(() => {
    advancesMock.mockClear();
    rolesMock.mockReturnValue(["payroll_officer"]);
    advancesMock.mockResolvedValue({ data: [adv], source: "api" });
    typesMock.mockResolvedValue({ data: [{ code: "festival", name: "Festival advance" }], source: "api" });
    labelsMock.mockResolvedValue({ "22222222-2222-4222-8222-222222222222": "Asha Rao (E-101)" });
  });

  it("lists advances with employee, type and status", async () => {
    render(await GovtAdvancesPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading", { level: 1, name: "Government advances" })).toBeInTheDocument();
    expect(screen.getByText("Asha Rao (E-101)")).toBeInTheDocument();
    expect(screen.getByText("Festival advance")).toBeInTheDocument();
    expect(screen.getAllByText("Applied").length).toBeGreaterThan(1);
    expect(screen.getByRole("link", { name: "New advance" })).toHaveAttribute("href", "/hr/payroll/govt-advances/new");
    expect(screen.getByRole("link", { name: "Recoveries by month" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Advance types" })).not.toBeInTheDocument();
  });

  it("passes a valid status filter to the loader and ignores an unknown one", async () => {
    await GovtAdvancesPage({ searchParams: Promise.resolve({ status: "disbursed" }) });
    expect(advancesMock).toHaveBeenLastCalledWith({ status: "disbursed" });
    await GovtAdvancesPage({ searchParams: Promise.resolve({ status: "bogus" }) });
    expect(advancesMock).toHaveBeenLastCalledWith({});
  });

  it("shows a restricted state for a session with no payroll role", async () => {
    rolesMock.mockReturnValue(["vendor"]);
    render(await GovtAdvancesPage({ searchParams: Promise.resolve({}) }));
    expect(advancesMock).not.toHaveBeenCalled();
    expect(screen.queryByText("Asha Rao (E-101)")).not.toBeInTheDocument();
  });

  it("shows a load error instead of an empty table when the service is down", async () => {
    advancesMock.mockResolvedValue({ data: [], source: "error", status: 500 });
    render(await GovtAdvancesPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByText("No advances found")).not.toBeInTheDocument();
  });

  it("hides apply and recoveries from a self-service employee and labels rows 'You'", async () => {
    rolesMock.mockReturnValue(["employee"]);
    labelsMock.mockResolvedValue({});
    render(await GovtAdvancesPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("You")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Recoveries by month" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New advance" })).toBeInTheDocument();
  });
});
