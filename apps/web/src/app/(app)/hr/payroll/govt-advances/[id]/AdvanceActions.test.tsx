import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const sanctionMock = vi.fn();
const rejectMock = vi.fn();
const disburseMock = vi.fn();
const forecloseMock = vi.fn();
vi.mock("../_data/client", () => ({
  sanctionAdvance: (...a: unknown[]) => sanctionMock(...a),
  rejectAdvance: (...a: unknown[]) => rejectMock(...a),
  disburseAdvance: (...a: unknown[]) => disburseMock(...a),
  forecloseAdvance: (...a: unknown[]) => forecloseMock(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import { PayrollApiError } from "../_data/http";
import type { Advance } from "../_data/types";
import { AdvanceActions } from "./AdvanceActions";

const ADV: Advance = {
  id: "a1", advanceNo: "ADV-001", employeeId: "emp-1", typeCode: "festival", status: "applied", purpose: null,
  requestedMinor: 1_000_000, sanctionedMinor: null, principalInstalments: 10, interestInstalments: null, interestRateBps: 0, payLevel: 6,
  principalOutstandingMinor: 0, interestAccruedMinor: 0, interestRecoveredMinor: 0, interestOutstandingMinor: 0, recoveryStartPeriod: null,
  appliedBy: "user-filer", sanctionedBy: null, sanctionedAt: null, disbursedAt: null, closedAt: null, closureReason: null, createdAt: "2027-01-02",
};
const props = { quoteTotalMinor: null, currentUserId: "user-officer", myEmployeeId: "emp-officer" };

describe("AdvanceActions", () => {
  beforeEach(() => { sanctionMock.mockReset(); rejectMock.mockReset(); disburseMock.mockReset(); forecloseMock.mockReset(); });

  it("disables sanction for the filer and says why", () => {
    render(<AdvanceActions advance={ADV} {...props} currentUserId="user-filer" />);
    expect(screen.getByRole("button", { name: "Sanction…" })).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent("another officer needs to sanction it");
  });

  it("disables sanction when the advance is for the viewer's own employee record", () => {
    render(<AdvanceActions advance={ADV} {...props} myEmployeeId="emp-1" />);
    expect(screen.getByRole("button", { name: "Sanction…" })).toBeDisabled();
  });

  it("validates the sanction form before calling the service", async () => {
    render(<AdvanceActions advance={ADV} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Sanction…" }));
    fireEvent.change(screen.getByLabelText(/Amount to sanction/), { target: { value: "99999" } });
    fireEvent.click(screen.getByRole("button", { name: "Sanction advance" }));
    expect(await screen.findByText("The sanctioned amount can't be more than the amount requested.")).toBeInTheDocument();
    expect(screen.getByText("Add a remark for the sanction record.")).toBeInTheDocument();
    expect(sanctionMock).not.toHaveBeenCalled();
  });

  it("sanctions with integer paise and the typed remark", async () => {
    sanctionMock.mockResolvedValue({ accepted: true });
    render(<AdvanceActions advance={ADV} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Sanction…" }));
    fireEvent.change(screen.getByLabelText(/Amount to sanction/), { target: { value: "8000.25" } });
    fireEvent.change(screen.getByLabelText(/Remarks/), { target: { value: "Within entitlement" } });
    fireEvent.click(screen.getByRole("button", { name: "Sanction advance" }));
    await waitFor(() => expect(sanctionMock).toHaveBeenCalledWith("a1", { sanctionedMinor: 800025, remarks: "Within entitlement" }));
    expect(await screen.findByText(/decision has been received/)).toBeInTheDocument();
  });

  it("turns SELF_SANCTION_FORBIDDEN into plain language", async () => {
    const res = new Response(JSON.stringify({ code: "SELF_SANCTION_FORBIDDEN", message: "an advance must be sanctioned by someone other than the applicant", correlationId: "c", retryable: false }), { status: 403 });
    sanctionMock.mockImplementation(async () => { throw new PayrollApiError(403, "SELF_SANCTION_FORBIDDEN", res); });
    render(<AdvanceActions advance={ADV} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Sanction…" }));
    fireEvent.change(screen.getByLabelText(/Remarks/), { target: { value: "ok" } });
    fireEvent.click(screen.getByRole("button", { name: "Sanction advance" }));
    expect(await screen.findByText(/You can't sanction a request you filed/)).toBeInTheDocument();
    expect(screen.queryByText(/someone other than the applicant/)).not.toBeInTheDocument();
  });

  it("rejects with a typed reason", async () => {
    rejectMock.mockResolvedValue({ accepted: true });
    render(<AdvanceActions advance={ADV} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Reject…" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText(/Reason for rejection/), { target: { value: "Exceeds entitlement" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject advance" }));
    await waitFor(() => expect(rejectMock).toHaveBeenCalledWith("a1", "Exceeds entitlement"));
  });

  it("blocks disbursal by the sanctioner", () => {
    render(<AdvanceActions advance={{ ...ADV, status: "sanctioned", sanctionedBy: "user-officer", sanctionedMinor: 900_000 }} {...props} />);
    expect(screen.getByRole("button", { name: "Disburse…" })).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent("another officer needs to disburse it");
  });

  it("disburses with an optional recovery month", async () => {
    disburseMock.mockResolvedValue({ accepted: true });
    render(<AdvanceActions advance={{ ...ADV, status: "sanctioned", sanctionedBy: "user-other", sanctionedMinor: 900_000 }} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Disburse…" }));
    fireEvent.change(screen.getByLabelText(/Recovery starts in/), { target: { value: "2027-03" } });
    fireEvent.click(screen.getByRole("button", { name: "Disburse advance" }));
    await waitFor(() => expect(disburseMock).toHaveBeenCalledWith("a1", { recoveryStartPeriod: "2027-03" }));
  });

  it("requires a receipt for a lump-sum foreclosure", async () => {
    forecloseMock.mockResolvedValue({ accepted: true });
    render(<AdvanceActions advance={{ ...ADV, status: "disbursed" }} {...props} quoteTotalMinor={450_000} />);
    expect(screen.getByRole("button", { name: "Foreclose…" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Foreclose…" }));
    expect(screen.getByText(/Total to close today/)).toHaveTextContent("₹4,500.00");
    fireEvent.change(screen.getByLabelText(/How is it being cleared/), { target: { value: "lump_sum" } });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Paid in full" } });
    fireEvent.click(screen.getByRole("button", { name: "Foreclose advance" }));
    expect(await screen.findByText("Enter the receipt number for the lump-sum payment.")).toBeInTheDocument();
    expect(forecloseMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Receipt number/), { target: { value: "RC-77" } });
    fireEvent.click(screen.getByRole("button", { name: "Foreclose advance" }));
    await waitFor(() => expect(forecloseMock).toHaveBeenCalledWith("a1", { mode: "lump_sum", receiptRef: "RC-77", reason: "Paid in full" }));
  });

  it("offers nothing on a closed advance", () => {
    render(<AdvanceActions advance={{ ...ADV, status: "closed" }} {...props} />);
    expect(screen.getByText(/No further action is possible/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /…$/ })).not.toBeInTheDocument();
  });
});
