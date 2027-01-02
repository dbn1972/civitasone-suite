import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const h = vi.hoisted(() => ({ roles: ["hr_admin"] as string[], getVersions: vi.fn() }));
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => h.roles, getSessionUserId: () => "u1" }));
vi.mock("./_data/loaders", () => ({ getPolicyVersions: (...a: unknown[]) => h.getVersions(...a) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import Page from "./page";

const v = { id: null, leaveTypeCode: "EL", effectiveFrom: "2000-01-01", status: "approved", source: "system_default", accrualFrequency: "half_yearly", accrualPerPeriod: 15, accrualPerCompletedMonth: 2.5, maxDaysPerYear: 30, maxAccumulation: 300, carryForward: true, carryForwardCap: null, encashmentRule: "on_retirement", encashmentMaxDays: 300, minServiceMonths: 0, countMethod: "calendar", maxContinuousDays: 180, sandwichRule: false, prefixSuffixRule: false, halfPayConversionRatio: null, requestedBy: null, decidedBy: null, decidedAt: null, decisionNote: null, reason: null };

async function renderPage() {
  const ui = await Page({ searchParams: Promise.resolve({}) });
  return render(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);
}

describe("leave policy versions page", () => {
  beforeEach(() => {
    h.roles = ["hr_admin"];
    h.getVersions.mockReset();
  });
  it("lists versions for an admin with a single h1", async () => {
    h.getVersions.mockResolvedValue({ data: [v], source: "api" });
    await renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "EL (1)" })).toBeInTheDocument();
  });
  it("denies a role outside the read set without loading data", async () => {
    h.roles = ["employee"];
    await renderPage();
    expect(h.getVersions).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "EL (1)" })).not.toBeInTheDocument();
  });
  it("shows an honest load-error state instead of an empty list", async () => {
    h.getVersions.mockResolvedValue({ data: [], source: "error", status: 500 });
    await renderPage();
    expect(screen.queryByText(/No policy versions/i)).not.toBeInTheDocument();
  });
});
