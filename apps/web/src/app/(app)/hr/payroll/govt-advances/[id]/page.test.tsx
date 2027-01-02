import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const rolesMock = vi.fn();
const loaders = {
  getAdvance: vi.fn(), getAdvanceSchedule: vi.fn(), getAdvanceTypes: vi.fn(), getEmployeeLabels: vi.fn(), getForeclosureQuote: vi.fn(),
};
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => rolesMock(), getSessionUserId: () => "user-officer" }));
vi.mock("@/app/_data/loaders", () => ({ getMyProfile: async () => ({ data: { id: "emp-officer" }, source: "api" }) }));
vi.mock("../_data/loaders", () => ({
  getAdvance: (...a: unknown[]) => loaders.getAdvance(...a),
  getAdvanceSchedule: (...a: unknown[]) => loaders.getAdvanceSchedule(...a),
  getAdvanceTypes: (...a: unknown[]) => loaders.getAdvanceTypes(...a),
  getEmployeeLabels: (...a: unknown[]) => loaders.getEmployeeLabels(...a),
  getForeclosureQuote: (...a: unknown[]) => loaders.getForeclosureQuote(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import type { Advance } from "../_data/types";
import AdvanceDetailPage from "./page";

const adv: Advance = {
  id: "a1", advanceNo: "ADV-001", employeeId: "emp-1", typeCode: "festival", status: "disbursed", purpose: "Diwali",
  requestedMinor: 1_000_000, sanctionedMinor: 900_000, principalInstalments: 9, interestInstalments: null, interestRateBps: 0, payLevel: 6,
  principalOutstandingMinor: 800_000, interestAccruedMinor: 0, interestRecoveredMinor: 0, interestOutstandingMinor: 0, recoveryStartPeriod: "2027-02",
  appliedBy: "user-filer", sanctionedBy: "user-other", sanctionedAt: "2027-01-05", disbursedAt: "2027-01-06", closedAt: null, closureReason: null, createdAt: "2027-01-02",
};

describe("advance detail page", () => {
  beforeEach(() => {
    rolesMock.mockReturnValue(["payroll_admin"]);
    loaders.getAdvance.mockResolvedValue({ data: adv, source: "api" });
    loaders.getAdvanceSchedule.mockResolvedValue({ data: [{ seq: 1, kind: "principal", duePeriod: "2027-02", amountMinor: 100_000, deductedMinor: 0, status: "pending" }], source: "api" });
    loaders.getAdvanceTypes.mockResolvedValue({ data: [{ code: "festival", name: "Festival advance" }], source: "api" });
    loaders.getEmployeeLabels.mockResolvedValue({ "emp-1": "Asha Rao (E-101)" });
    loaders.getForeclosureQuote.mockResolvedValue({ data: { principalMinor: 800_000, interestMinor: 0, totalMinor: 800_000 }, source: "api" });
  });

  it("shows the summary, the foreclosure quote, the schedule and the actions", async () => {
    render(await AdvanceDetailPage({ params: Promise.resolve({ id: "a1" }) }));
    expect(screen.getByRole("heading", { level: 1, name: "Advance ADV-001" })).toBeInTheDocument();
    expect(screen.getByLabelText("Foreclosure quote")).toBeInTheDocument();
    expect(screen.getByText("Total to close today")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Recovery schedule" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Foreclose…" })).toBeEnabled();
  });

  it("hides the action panel from a non-decider", async () => {
    rolesMock.mockReturnValue(["hr_admin"]);
    render(await AdvanceDetailPage({ params: Promise.resolve({ id: "a1" }) }));
    expect(screen.queryByRole("button", { name: "Foreclose…" })).not.toBeInTheDocument();
  });

  it("explains a missing advance instead of showing a generic failure", async () => {
    loaders.getAdvance.mockResolvedValue({ data: null, source: "error", status: 404 });
    render(await AdvanceDetailPage({ params: Promise.resolve({ id: "zzz" }) }));
    expect(screen.getByText("Advance not found")).toBeInTheDocument();
  });
});
