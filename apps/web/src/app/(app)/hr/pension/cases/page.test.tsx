import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const h = vi.hoisted(() => ({ roles: ["finance_officer"] as string[], cases: vi.fn() }));
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => h.roles, getSessionUserId: () => "u1" }));
vi.mock("../_data/loaders", () => ({ getPensionCases: (...a: unknown[]) => h.cases(...a) }));
vi.mock("../_data/subject", () => ({
  getEmployeeLabels: async () => ({ "emp-1": "Asha Rao (E001)" }),
  labelFor: (l: Record<string, string>, id: string) => l[id] ?? "Unknown employee",
}));

import Page from "./page";

const row = { id: "3f2b1c1e-aaaa-4bbb-8ccc-1234567890ab", employeeId: "emp-1", retirementType: "superannuation", retirementDate: "2027-03-31", eligible: true, monthlyPensionMinor: "4400000", status: "sanctioned", ppoNumber: "PPO/2027/000123" };

async function renderPage() {
  const ui = await Page({ searchParams: Promise.resolve({}) });
  return render(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);
}

describe("pension cases list page", () => {
  beforeEach(() => {
    h.roles = ["finance_officer"];
    h.cases.mockReset();
  });
  it("shows money in rupees and masks the PPO number", async () => {
    h.cases.mockResolvedValue({ source: "api", data: [row] });
    await renderPage();
    expect(screen.getByText("₹44,000.00")).toBeInTheDocument();
    expect(screen.queryByText("PPO/2027/000123")).not.toBeInTheDocument();
    expect(screen.getByText(/0123/)).toBeInTheDocument();
  });
  it("hides the open-case action from a read-only role", async () => {
    h.cases.mockResolvedValue({ source: "api", data: [] });
    await renderPage();
    expect(screen.queryByRole("link", { name: "Open a pension case" })).not.toBeInTheDocument();
  });
  it("offers the open-case action to HR officers", async () => {
    h.roles = ["hr_officer"];
    h.cases.mockResolvedValue({ source: "api", data: [] });
    await renderPage();
    expect(screen.getByRole("link", { name: "Open a pension case" })).toHaveAttribute("href", "/hr/pension/cases/new");
  });
  it("denies a role outside the read set", async () => {
    h.roles = ["employee"];
    await renderPage();
    expect(h.cases).not.toHaveBeenCalled();
  });
});
