import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const recalcMock = vi.fn();
const proposeMock = vi.fn();
const sanctionMock = vi.fn();
const revisionMock = vi.fn();
const decideRevisionMock = vi.fn();
vi.mock("../_data/client", () => ({
  recalculatePensionCase: (...a: unknown[]) => recalcMock(...a),
  proposePensionSanction: (...a: unknown[]) => proposeMock(...a),
  decidePensionSanction: (...a: unknown[]) => sanctionMock(...a),
  proposePensionRevision: (...a: unknown[]) => revisionMock(...a),
  decidePensionRevision: (...a: unknown[]) => decideRevisionMock(...a),
}));
vi.mock("@/app/_components/EmployeePicker", () => ({ EmployeePicker: () => <span>picker</span> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { PensionCaseConsole } from "./PensionCaseConsole";
import type { PensionCase, PensionCaseDetail } from "../_data/types";

const baseCase: PensionCase = {
  id: "case-1", employeeId: "emp-1", retirementType: "superannuation", pensionScheme: "OPS", retirementDate: "2027-03-31", dateOfJoining: "1995-07-01",
  lastBasicMinor: "9000000", daRatePct: 50, nonQualifyingDays: 0, elBalanceDays: 120, elEncashmentCapDays: 300, avgEmolumentsMinor: "8800000",
  qualifyingHalfYears: 64, weightageHalfYears: 0, qualifyingYears: 32, eligible: true, ineligibleReason: null, monthlyPensionMinor: "4400000",
  commutePct: 40, commutedMonthlyMinor: "1760000", commutedValueMinor: "17000000", residualPensionMinor: "2640000", commutationRestoreOn: "2042-03-31",
  dcrgMinor: "2000000", elEncashmentMinor: "1200000", familyPensionNormalMinor: "1620000", familyPensionEnhancedMinor: "2700000",
  breakdown: { pensionRule: "CCS (Pension) Rules, 2021", warnings: ["Average emoluments taken from the last 10 months"], dcrgCappedBy: "ceiling" },
  status: "computed", proposedBy: null, createdBy: "maker-1", sanctionedAt: null, decisionNote: null, ppoNumber: null,
};
const mk = (over: Partial<PensionCase> = {}, extra: Partial<PensionCaseDetail> = {}): PensionCaseDetail => ({
  case: { ...baseCase, ...over }, payable: null, ppo: null, revisions: [], ...extra,
});

function renderConsole(d: PensionCaseDetail, over: Partial<React.ComponentProps<typeof PensionCaseConsole>> = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <PensionCaseConsole detail={d} officer="Asha Rao (E001)" subjectUserId={null} currentUserId="checker-1" canMake canDecide {...over} />
    </NextIntlClientProvider>,
  );
}

describe("PensionCaseConsole", () => {
  beforeEach(() => {
    for (const m of [recalcMock, proposeMock, sanctionMock, revisionMock, decideRevisionMock]) m.mockReset();
  });

  it("renders the computation breakdown in rupees from integer paise", () => {
    renderConsole(mk());
    expect(screen.getByText("₹44,000.00")).toBeInTheDocument();
    expect(screen.getByText("₹1,70,000.00")).toBeInTheDocument();
    expect(screen.getByText(/CCS \(Pension\) Rules, 2021/)).toBeInTheDocument();
    expect(screen.getByText(/last 10 months/)).toBeInTheDocument();
  });

  it("masks the PPO number", () => {
    renderConsole(mk({ status: "sanctioned", ppoNumber: "PPO/2027/000123" }, { ppo: { ppoNumber: "PPO/2027/000123", issuedOn: "2027-04-02", revisionNo: 0 } }));
    expect(screen.queryByText("PPO/2027/000123")).not.toBeInTheDocument();
    expect(screen.getByText(/0123/)).toBeInTheDocument();
  });

  it("puts a computed case forward after confirmation", async () => {
    proposeMock.mockResolvedValue({ id: "case-1", status: "accepted", correlationId: null });
    renderConsole(mk());
    fireEvent.click(screen.getByRole("button", { name: "Put forward for sanction" }));
    fireEvent.click(screen.getByRole("button", { name: "Put forward" }));
    await waitFor(() => expect(proposeMock).toHaveBeenCalledWith("case-1"));
  });

  it("blocks putting an ineligible case forward", () => {
    renderConsole(mk({ eligible: false, ineligibleReason: "Less than 10 years of qualifying service." }));
    expect(screen.getByText(/Less than 10 years/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Put forward for sanction" })).toBeDisabled();
  });

  it("recalculates with validated inputs", async () => {
    recalcMock.mockResolvedValue({ id: "case-1", status: "accepted", correlationId: null });
    renderConsole(mk());
    fireEvent.click(screen.getByRole("button", { name: "Recalculate" }));
    fireEvent.change(screen.getByLabelText(/^Commutation/), { target: { value: "41" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Recalculate" }).at(-1)!);
    expect(await screen.findByText(/capped at 40 percent/i)).toBeInTheDocument();
    expect(recalcMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^Commutation/), { target: { value: "30" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Recalculate" }).at(-1)!);
    await waitFor(() => expect(recalcMock).toHaveBeenCalledTimes(1));
    expect(recalcMock.mock.calls[0]?.[1]).toMatchObject({ commutePct: 30, retirementType: "superannuation" });
  });

  it("disables sanction for the opener and for the pensioner's own login", () => {
    const { unmount } = renderConsole(mk({ status: "pending_sanction", proposedBy: "maker-2" }), { currentUserId: "maker-1" });
    expect(screen.getByRole("button", { name: "Sanction or return" })).toBeDisabled();
    unmount();
    renderConsole(mk({ status: "pending_sanction", proposedBy: "maker-2" }), { currentUserId: "emp-login", subjectUserId: "emp-login" });
    expect(screen.getByRole("button", { name: "Sanction or return" })).toBeDisabled();
    expect(screen.getByText(/your own record/i)).toBeInTheDocument();
  });

  it("requires a reason of 10 characters to return a case, then sanctions", async () => {
    sanctionMock.mockResolvedValue({ id: "case-1", status: "accepted", correlationId: null });
    renderConsole(mk({ status: "pending_sanction", proposedBy: "maker-2" }));
    fireEvent.click(screen.getByRole("button", { name: "Sanction or return" }));
    fireEvent.change(screen.getByLabelText(/^Decision/), { target: { value: "reject" } });
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "too short" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(await screen.findByText(/at least 10 characters when rejecting/i)).toBeInTheDocument();
    expect(sanctionMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^Decision/), { target: { value: "approve" } });
    fireEvent.change(screen.getByLabelText(/^Note/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Sanction and issue PPO" }));
    await waitFor(() => expect(sanctionMock).toHaveBeenCalledWith("case-1", "approve", null));
  });

  it("proposes a revision as basis points and lists pending revisions for decision", async () => {
    revisionMock.mockResolvedValue({ id: "r1", status: "accepted", correlationId: null });
    const rev = { id: "r1", caseId: "case-1", eventCode: "8TH_CPC", effectiveFrom: "2028-01-01", fitmentFactorBps: 25700, reason: "Pay commission", previousMonthlyMinor: "4400000", revisedMonthlyMinor: "11308000", previousResidualMinor: "2640000", revisedResidualMinor: "6784800", status: "pending", proposedBy: "maker-1", decisionNote: null };
    renderConsole(mk({ status: "sanctioned", ppoNumber: "PPO/2027/000123" }, { revisions: [rev] }), { currentUserId: "maker-1" });
    expect(screen.getByText(/factor 2\.57/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve / reject" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Propose a pension revision" }));
    fireEvent.change(screen.getByLabelText(/^Pay-commission event code/), { target: { value: "9th_cpc" } });
    fireEvent.change(screen.getByLabelText(/^Takes effect on/), { target: { value: "01-01-2030" } });
    fireEvent.change(screen.getByLabelText(/^Fitment factor/), { target: { value: "2.6" } });
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "Ninth pay commission fitment" } });
    fireEvent.click(screen.getByRole("button", { name: "Propose revision" }));
    await waitFor(() => expect(revisionMock).toHaveBeenCalledWith("case-1", { eventCode: "9TH_CPC", effectiveFrom: "2030-01-01", fitmentFactorBps: 26000, reason: "Ninth pay commission fitment" }));
  });
});
