import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const decideVersionMock = vi.fn();
const resolvePolicyMock = vi.fn();
vi.mock("./_data/client", () => ({
  decideVersion: (...a: unknown[]) => decideVersionMock(...a),
  resolvePolicy: (...a: unknown[]) => resolvePolicyMock(...a),
  proposeVersion: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { VersionsConsole } from "./VersionsConsole";
import type { PolicyVersion } from "./_data/types";

const base: PolicyVersion = {
  id: null, leaveTypeCode: "EL", effectiveFrom: "2000-01-01", status: "approved", source: "system_default",
  accrualFrequency: "half_yearly", accrualPerPeriod: 15, accrualPerCompletedMonth: 2.5, maxDaysPerYear: 30, maxAccumulation: 300,
  carryForward: true, carryForwardCap: null, encashmentRule: "on_retirement", encashmentMaxDays: 300, minServiceMonths: 0,
  countMethod: "calendar", maxContinuousDays: 180, sandwichRule: false, prefixSuffixRule: false, halfPayConversionRatio: null,
  requestedBy: null, decidedBy: null, decidedAt: null, decisionNote: null, reason: "built-in statutory default",
};
const pending: PolicyVersion = { ...base, id: "v-1", effectiveFrom: "2099-04-01", status: "pending", source: "configured", maxDaysPerYear: 36, requestedBy: "maker-1", reason: "Revised rules" };
const versions = [base, pending, { ...base, leaveTypeCode: "CL", maxDaysPerYear: 8 }];

function renderConsole(over: Partial<React.ComponentProps<typeof VersionsConsole>> = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <VersionsConsole initialVersions={versions} canDecide canPropose currentUserId="checker-1" {...over} />
    </NextIntlClientProvider>,
  );
}

describe("VersionsConsole", () => {
  beforeEach(() => {
    decideVersionMock.mockReset();
    resolvePolicyMock.mockReset();
  });

  it("groups versions per leave type and links to the propose screen", () => {
    renderConsole();
    expect(screen.getByRole("heading", { name: "EL (2)" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "CL (1)" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Propose a new version" })).toHaveAttribute("href", "/hr/leave-policies/versions/new");
  });

  it("filters to one leave type", () => {
    renderConsole();
    fireEvent.change(screen.getAllByLabelText("Leave type")[0]!, { target: { value: "CL" } });
    expect(screen.queryByRole("heading", { name: "EL (2)" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "CL (1)" })).toBeInTheDocument();
  });

  it("disables decide for the proposer and explains why (maker-checker)", () => {
    renderConsole({ currentUserId: "maker-1" });
    expect(screen.getByRole("button", { name: "Approve / reject" })).toBeDisabled();
    expect(screen.getByText(/You proposed this, so a different officer has to decide it/i)).toBeInTheDocument();
  });

  it("disables decide for a role that cannot decide", () => {
    renderConsole({ canDecide: false });
    expect(screen.getByRole("button", { name: "Approve / reject" })).toBeDisabled();
  });

  it("approves a pending version and shows the accepted notice", async () => {
    decideVersionMock.mockResolvedValue({ id: "v-1", status: "accepted", correlationId: null });
    renderConsole();
    fireEvent.click(screen.getByRole("button", { name: "Approve / reject" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve version" }));
    await waitFor(() => expect(decideVersionMock).toHaveBeenCalledWith("v-1", "approve", null));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("surfaces a 409 ALREADY_DECIDED / 422 EFFECTIVE_DATE_PASSED message inside the dialog", async () => {
    decideVersionMock.mockRejectedValue(new Error("This version's effective date has already passed, so it can no longer be approved."));
    renderConsole();
    fireEvent.click(screen.getByRole("button", { name: "Approve / reject" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve version" }));
    expect(await screen.findByText(/can no longer be approved/i)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("resolves the policy in force on a date", async () => {
    resolvePolicyMock.mockResolvedValue({ leaveTypeCode: "EL", asOf: "2026-06-01", version: base });
    renderConsole();
    fireEvent.click(screen.getByRole("button", { name: "Show policy" }));
    await waitFor(() => expect(resolvePolicyMock).toHaveBeenCalled());
    expect(resolvePolicyMock.mock.calls[0]?.[0]).toBe("CL");
    expect(await screen.findByLabelText("Policy in force")).toBeInTheDocument();
  });
});
