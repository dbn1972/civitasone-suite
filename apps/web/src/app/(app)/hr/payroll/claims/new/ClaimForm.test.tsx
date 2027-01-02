import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const previewMock = vi.fn();
const submitMock = vi.fn();
vi.mock("../_data/client", () => ({
  previewEntitlement: (...a: unknown[]) => previewMock(...a),
  submitClaim: (...a: unknown[]) => submitMock(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/_components/EmployeePicker", () => ({
  EmployeePicker: ({ onChange }: { onChange: (id: string | null, o: null) => void }) => (
    <button type="button" onClick={() => onChange("11111111-1111-4111-8111-111111111111", null)}>Pick Asha</button>
  ),
}));

import { PayrollApiError } from "../../govt-advances/_data/http";
import type { Entitlement } from "../_data/types";
import { ClaimForm } from "./ClaimForm";

const ENT: Entitlement = {
  payLevel: 6, provisional: true, claimedMinor: 1_200_000, entitlementMinor: 900_000, blockYear: "2026-29", academicYear: null, entitledClass: "AC 3-tier / AC chair car", issues: [],
  lines: [{ label: "LTC home-town fare, 2 traveller(s)", claimedMinor: "1200000", allowedMinor: "900000", rule: "LTC_FARE_CAP_HOMETOWN 750000/person (level 6)" }],
};

function fillLtc() {
  fireEvent.click(screen.getByText("Pick Asha"));
  fireEvent.change(screen.getByLabelText(/Date of journey/), { target: { value: "02-11-2026" } });
  fireEvent.change(screen.getByLabelText(/Number of travellers/), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText(/Actual fare paid/), { target: { value: "12000" } });
}

describe("ClaimForm", () => {
  beforeEach(() => { previewMock.mockReset(); submitMock.mockReset(); });

  it("does not call the preview until the form is valid, then shows the breakdown", async () => {
    previewMock.mockResolvedValue(ENT);
    render(<ClaimForm selfEmployee={null} />);
    expect(screen.getByText(/Choose an employee and complete the details/)).toBeInTheDocument();
    expect(previewMock).not.toHaveBeenCalled();
    fillLtc();
    await waitFor(() => expect(previewMock).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(previewMock).toHaveBeenCalledWith({
      employeeId: "11111111-1111-4111-8111-111111111111",
      claimType: "ltc",
      details: { journeyType: "hometown", journeyDate: "2026-11-02", travellers: 2, actualFareMinor: 1200000 },
    });
    expect(await screen.findByText("LTC home-town fare, 2 traveller(s)")).toBeInTheDocument();
    expect(screen.getByText(/Entitled class: AC 3-tier/)).toBeInTheDocument();
    expect(screen.getByText(/platform default rules/)).toBeInTheDocument();
    expect(screen.getByText("LTC fare cap — home town: ₹7,500.00/person (level 6)")).toBeInTheDocument();
    expect(screen.queryByText(/750000/)).not.toBeInTheDocument();
  });

  it("switches claim type with tabs and previews that type's body", async () => {
    previewMock.mockResolvedValue(ENT);
    render(<ClaimForm selfEmployee={{ id: "11111111-1111-4111-8111-111111111111", label: "Asha Rao (E-101)" }} />);
    fireEvent.click(screen.getByRole("tab", { name: "Medical" }));
    fireEvent.change(screen.getByLabelText(/Treatment from/), { target: { value: "01-10-2026" } });
    fireEvent.change(screen.getByLabelText(/Treatment to/), { target: { value: "05-10-2026" } });
    fireEvent.change(screen.getByLabelText(/Hospital or clinic/), { target: { value: "Civil Hospital" } });
    fireEvent.change(screen.getByLabelText(/Amount billed/), { target: { value: "42000" } });
    await waitFor(() => expect(previewMock).toHaveBeenCalled(), { timeout: 3000 });
    expect(previewMock.mock.calls[0]?.[0]).toMatchObject({ claimType: "medical", details: { patientRelation: "self", billedMinor: 4200000, hospital: "Civil Hospital" } });
  });

  it("blocks submit and lists the reasons when the preview reports issues", async () => {
    previewMock.mockResolvedValue({ ...ENT, issues: [{ code: "LTC_BLOCK_LIMIT_REACHED", message: "2 of 2 hometown journeys already claimed in block 2026-29" }] });
    render(<ClaimForm selfEmployee={null} />);
    fillLtc();
    expect(await screen.findByText(/2 of 2 hometown journeys already claimed/, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit claim" })).toBeDisabled();
  });

  it("shows a plain message when the employee has no pay level recorded", async () => {
    const res = new Response(JSON.stringify({ code: "PAY_LEVEL_UNAVAILABLE", message: "raw", correlationId: "c", retryable: false }), { status: 422 });
    previewMock.mockImplementation(async () => { throw new PayrollApiError(422, "PAY_LEVEL_UNAVAILABLE", res); });
    render(<ClaimForm selfEmployee={null} />);
    fillLtc();
    expect(await screen.findByText(/pay level is not recorded/, undefined, { timeout: 3000 })).toBeInTheDocument();
  });

  it("refuses to submit an incomplete form and shows field errors", async () => {
    render(<ClaimForm selfEmployee={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Submit claim" }));
    expect(await screen.findByText("Choose the employee this claim is for.")).toBeInTheDocument();
    expect(submitMock).not.toHaveBeenCalled();
  });

  it("submits the validated body and confirms receipt", async () => {
    previewMock.mockResolvedValue(ENT);
    submitMock.mockResolvedValue({ accepted: true });
    render(<ClaimForm selfEmployee={null} />);
    fillLtc();
    await screen.findByText("LTC home-town fare, 2 traveller(s)", undefined, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: "Submit claim" }));
    await waitFor(() => expect(submitMock).toHaveBeenCalledTimes(1));
    expect(submitMock.mock.calls[0]?.[0]).toMatchObject({ claimType: "ltc", details: { actualFareMinor: 1200000 } });
    expect(await screen.findByText(/claim has been received/)).toBeInTheDocument();
  });
});
