import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => ["hr_admin"], getSessionUserId: () => "u1" }));
vi.mock("../_data/loaders", () => ({
  getFamilyAwards: async () => ({ source: "api", data: [{ id: "a1", employeeId: "emp-1", caseId: null, beneficiaryName: "Meena Rao", relationship: "spouse", deathDate: "2026-01-10", lastBasicMinor: "9000000", enhancedMonthlyMinor: "4500000", normalMonthlyMinor: "2700000", enhancedUntil: "2033-01-10", status: "pending", proposedBy: "maker-1", decisionNote: null, currentPhase: "enhanced", currentMonthlyMinor: "4500000" }] }),
}));
vi.mock("../_data/subject", () => ({ getEmployeeLabels: async () => ({ "emp-1": "Suresh Rao (E044)" }), getSubjectLogins: async () => ({}) }));
vi.mock("@/app/_components/EmployeePicker", () => ({ EmployeePicker: () => <span>picker</span> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import Page from "./page";

describe("family pension awards page", () => {
  it("renders the award list with one h1", async () => {
    const ui = await Page();
    render(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("Meena Rao")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record a family pension award" })).toBeInTheDocument();
  });
});
