import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const verifyMock = vi.fn();
const sanctionMock = vi.fn();
const rejectMock = vi.fn();
const paymentMock = vi.fn();
vi.mock("../_data/client", () => ({
  verifyClaim: (...a: unknown[]) => verifyMock(...a),
  sanctionClaim: (...a: unknown[]) => sanctionMock(...a),
  rejectClaim: (...a: unknown[]) => rejectMock(...a),
  recordClaimPayment: (...a: unknown[]) => paymentMock(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import { PayrollApiError } from "../../govt-advances/_data/http";
import type { Claim } from "../_data/types";
import { ClaimActions } from "./ClaimActions";

const CLAIM: Claim = {
  id: "c1", claimNo: "CLM-001", employeeId: "emp-1", claimType: "ltc", status: "submitted", payLevel: 6, details: {}, claimedMinor: 1_200_000, entitlementMinor: 900_000, breakdown: [],
  approvedMinor: null, blockYear: "2026-29", academicYear: null, childRef: null, submittedBy: "user-claimant", verifiedBy: null, sanctionedBy: null, sanctionedAt: null, paymentPeriod: null, createdAt: "2027-01-02",
};
const props = { currentUserId: "user-officer", myEmployeeId: "emp-officer" };

describe("ClaimActions", () => {
  beforeEach(() => { verifyMock.mockReset(); sanctionMock.mockReset(); rejectMock.mockReset(); paymentMock.mockReset(); });

  it("disables verify for the submitter and explains", () => {
    render(<ClaimActions claim={CLAIM} {...props} currentUserId="user-claimant" />);
    expect(screen.getByRole("button", { name: "Verify…" })).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent("another officer needs to verify it");
  });

  it("verifies with an optional note", async () => {
    verifyMock.mockResolvedValue({ accepted: true });
    render(<ClaimActions claim={CLAIM} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Verify…" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText(/Note/), { target: { value: "Bills checked" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verify claim" }));
    await waitFor(() => expect(verifyMock).toHaveBeenCalledWith("c1", "Bills checked"));
  });

  it("maps SELF_VERIFY_FORBIDDEN to plain language", async () => {
    const res = new Response(JSON.stringify({ code: "SELF_VERIFY_FORBIDDEN", message: "a claim must be verified by someone other than the officer who submitted it", correlationId: "c", retryable: false }), { status: 403 });
    verifyMock.mockImplementation(async () => { throw new PayrollApiError(403, "SELF_VERIFY_FORBIDDEN", res); });
    render(<ClaimActions claim={CLAIM} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Verify…" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Verify claim" }));
    expect(await screen.findByText(/You can't verify a claim you submitted/)).toBeInTheDocument();
  });

  it("sanctions only up to the entitlement", async () => {
    sanctionMock.mockResolvedValue({ accepted: true });
    render(<ClaimActions claim={{ ...CLAIM, status: "verified" }} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Sanction…" }));
    fireEvent.change(screen.getByLabelText(/Amount to approve/), { target: { value: "9500" } });
    fireEvent.change(screen.getByLabelText(/Remarks/), { target: { value: "Fare capped" } });
    fireEvent.click(screen.getByRole("button", { name: "Sanction claim" }));
    expect(await screen.findByText(/can't be more than the entitlement/)).toBeInTheDocument();
    expect(sanctionMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Amount to approve/), { target: { value: "8500.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Sanction claim" }));
    await waitFor(() => expect(sanctionMock).toHaveBeenCalledWith("c1", { approvedMinor: 850050, remarks: "Fare capped" }));
  });

  it("blocks the claimant from sanctioning their own claim", () => {
    render(<ClaimActions claim={{ ...CLAIM, status: "verified" }} {...props} myEmployeeId="emp-1" />);
    expect(screen.getByRole("button", { name: "Sanction…" })).toBeDisabled();
  });

  it("records payment for the chosen month", async () => {
    paymentMock.mockResolvedValue({ accepted: true });
    render(<ClaimActions claim={{ ...CLAIM, status: "sanctioned", approvedMinor: 850_050 }} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Record payment…" }));
    fireEvent.change(screen.getByLabelText(/Pay in/), { target: { value: "2027-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(paymentMock).toHaveBeenCalledWith("c1", "2027-02"));
  });

  it("rejects with a reason of at least 3 characters", async () => {
    rejectMock.mockResolvedValue({ accepted: true });
    render(<ClaimActions claim={CLAIM} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Reject…" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText(/Reason for rejection/), { target: { value: "No bills attached" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject claim" }));
    await waitFor(() => expect(rejectMock).toHaveBeenCalledWith("c1", "No bills attached"));
  });
});
