import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const rolesMock = vi.fn();
const claimMock = vi.fn();
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => rolesMock(), getSessionUserId: () => "user-officer" }));
vi.mock("@/app/_data/loaders", () => ({ getMyProfile: async () => ({ data: { id: "emp-officer" }, source: "api" }) }));
vi.mock("../_data/loaders", () => ({ getClaim: (...a: unknown[]) => claimMock(...a) }));
vi.mock("../../govt-advances/_data/loaders", () => ({ getEmployeeLabels: async () => ({ "emp-1": "Asha Rao (E-101)" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import type { Claim } from "../_data/types";
import ClaimDetailPage from "./page";

const claim: Claim = {
  id: "c1", claimNo: "CLM-001", employeeId: "emp-1", claimType: "tada", status: "verified", payLevel: 6,
  details: { tourFrom: "2026-12-08", tourTo: "2026-12-10", purpose: "Audit visit", nights: 2, fareMinor: 300000, lodgingMinor: 500000, dailyAllowanceClaimedMinor: 150000 },
  claimedMinor: 950_000, entitlementMinor: 800_000,
  breakdown: [{ label: "Daily allowance, 3 day(s)", claimedMinor: "150000", allowedMinor: "100000", rule: "TADA_DAILY_ALLOWANCE 33300/day (level 6)" }],
  approvedMinor: null, blockYear: null, academicYear: null, childRef: null, submittedBy: "user-claimant", verifiedBy: "user-v", sanctionedBy: null, sanctionedAt: null, paymentPeriod: null, createdAt: "2027-01-02",
};

describe("claim detail page", () => {
  beforeEach(() => {
    rolesMock.mockReturnValue(["payroll_admin"]);
    claimMock.mockResolvedValue({ data: claim, source: "api" });
  });

  it("shows what was claimed, the entitlement breakdown and the next action", async () => {
    render(await ClaimDetailPage({ params: Promise.resolve({ id: "c1" }) }));
    expect(screen.getByRole("heading", { level: 1, name: "Claim CLM-001" })).toBeInTheDocument();
    expect(screen.getByText("Audit visit")).toBeInTheDocument();
    expect(screen.getByText("Daily allowance, 3 day(s)")).toBeInTheDocument();
    expect(screen.getByText("Tour daily allowance: ₹333.00/day (level 6)")).toBeInTheDocument();
    expect(screen.queryByText(/33300/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sanction…" })).toBeEnabled();
  });

  it("gives read-only roles no action panel", async () => {
    rolesMock.mockReturnValue(["hr_admin"]);
    render(await ClaimDetailPage({ params: Promise.resolve({ id: "c1" }) }));
    expect(screen.queryByRole("button", { name: "Sanction…" })).not.toBeInTheDocument();
  });

  it("says when the claim does not exist", async () => {
    claimMock.mockResolvedValue({ data: null, source: "error", status: 404 });
    render(await ClaimDetailPage({ params: Promise.resolve({ id: "nope" }) }));
    expect(screen.getByText("Claim not found")).toBeInTheDocument();
  });
});
