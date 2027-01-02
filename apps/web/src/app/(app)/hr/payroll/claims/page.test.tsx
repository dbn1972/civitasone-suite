import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const rolesMock = vi.fn();
const claimsMock = vi.fn();
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => rolesMock(), getSessionUserId: () => "user-1" }));
vi.mock("./_data/loaders", () => ({ getClaims: (...a: unknown[]) => claimsMock(...a) }));
vi.mock("../govt-advances/_data/loaders", () => ({ getEmployeeLabels: async () => ({ "22222222-2222-4222-8222-222222222222": "Asha Rao (E-101)" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import type { Claim } from "./_data/types";
import ClaimsPage from "./page";

const claim: Claim = {
  id: "33333333-3333-4333-8333-333333333333", claimNo: "CLM-001", employeeId: "22222222-2222-4222-8222-222222222222", claimType: "ltc", status: "verified", payLevel: 6, details: {},
  claimedMinor: 1_200_000, entitlementMinor: 900_000, breakdown: [], approvedMinor: null, blockYear: "2026-29", academicYear: null, childRef: null,
  submittedBy: null, verifiedBy: null, sanctionedBy: null, sanctionedAt: null, paymentPeriod: null, createdAt: "2027-01-02",
};

describe("claims list page", () => {
  beforeEach(() => {
    claimsMock.mockReset();
    claimsMock.mockResolvedValue({ data: [claim], source: "api" });
    rolesMock.mockReturnValue(["payroll_admin"]);
  });

  it("lists claims with type, amounts and status, and offers admin links", async () => {
    render(await ClaimsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading", { level: 1, name: "Employee claims" })).toBeInTheDocument();
    expect(screen.getByText("Asha Rao (E-101)")).toBeInTheDocument();
    expect(screen.getByText("LTC")).toBeInTheDocument();
    expect(screen.getByText("₹12,000.00")).toBeInTheDocument();
    expect(screen.getByText("₹9,000.00")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Entitlement rules" })).toHaveAttribute("href", "/hr/payroll/claims/rules");
    expect(screen.getByRole("link", { name: "New claim" })).toHaveAttribute("href", "/hr/payroll/claims/new");
  });

  it("forwards only known status and type filters", async () => {
    await ClaimsPage({ searchParams: Promise.resolve({ status: "sanctioned", claimType: "cea" }) });
    expect(claimsMock).toHaveBeenLastCalledWith({ status: "sanctioned", claimType: "cea" });
    await ClaimsPage({ searchParams: Promise.resolve({ status: "x", claimType: "y" }) });
    expect(claimsMock).toHaveBeenLastCalledWith({});
  });

  it("does not offer the rules link to a payroll officer", async () => {
    rolesMock.mockReturnValue(["payroll_officer"]);
    render(await ClaimsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByRole("link", { name: "Entitlement rules" })).not.toBeInTheDocument();
  });

  it("does not load claims for a session without a payroll role", async () => {
    rolesMock.mockReturnValue(["vendor"]);
    render(await ClaimsPage({ searchParams: Promise.resolve({}) }));
    expect(claimsMock).not.toHaveBeenCalled();
  });
});
