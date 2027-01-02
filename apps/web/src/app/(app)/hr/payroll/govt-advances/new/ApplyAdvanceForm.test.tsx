import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const applyAdvanceMock = vi.fn();
vi.mock("../_data/client", () => ({ applyAdvance: (...a: unknown[]) => applyAdvanceMock(...a) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/_components/EmployeePicker", () => ({
  EmployeePicker: ({ onChange }: { onChange: (id: string | null, o: null) => void }) => (
    <button type="button" onClick={() => onChange("11111111-1111-4111-8111-111111111111", null)}>Pick Asha</button>
  ),
}));

import type { AdvanceType } from "../_data/types";
import { ApplyAdvanceForm } from "./ApplyAdvanceForm";

const types: AdvanceType[] = [
  { code: "festival", name: "Festival advance", interestBearing: false, interestRateBps: 0, maxPrincipalMinor: 1_000_000, maxBasicMultiple: null, maxPrincipalInstalments: 10, maxInterestInstalments: 0, oneActivePerType: true, active: true, provisional: true },
  { code: "house", name: "House building advance", interestBearing: true, interestRateBps: 700, maxPrincipalMinor: null, maxBasicMultiple: 34, maxPrincipalInstalments: 180, maxInterestInstalments: 60, oneActivePerType: true, active: true, provisional: false },
];

describe("ApplyAdvanceForm", () => {
  beforeEach(() => applyAdvanceMock.mockReset());

  it("blocks an incomplete form with plain messages and makes no request", async () => {
    render(<ApplyAdvanceForm types={types} selfEmployee={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    expect(await screen.findByText("Choose the employee this advance is for.")).toBeInTheDocument();
    expect(screen.getByText(/Enter the amount in rupees/)).toBeInTheDocument();
    expect(applyAdvanceMock).not.toHaveBeenCalled();
  });

  it("rejects an amount above the type limit and too many instalments", async () => {
    render(<ApplyAdvanceForm types={types} selfEmployee={{ id: "11111111-1111-4111-8111-111111111111", label: "Asha Rao (E-101)" }} />);
    fireEvent.change(screen.getByLabelText(/Amount requested/), { target: { value: "20000" } });
    fireEvent.change(screen.getByLabelText(/Number of monthly instalments/), { target: { value: "11" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    expect(await screen.findByText("That is above the limit for this advance type.")).toBeInTheDocument();
    expect(screen.getByText("This advance type allows at most 10 instalments.")).toBeInTheDocument();
    expect(applyAdvanceMock).not.toHaveBeenCalled();
  });

  it("submits integer paise and shows the accepted notice", async () => {
    applyAdvanceMock.mockResolvedValue({ accepted: true });
    render(<ApplyAdvanceForm types={types} selfEmployee={null} />);
    fireEvent.click(screen.getByText("Pick Asha"));
    fireEvent.change(screen.getByLabelText(/Amount requested/), { target: { value: "5000.50" } });
    fireEvent.change(screen.getByLabelText(/Number of monthly instalments/), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: " Diwali " } });
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    await waitFor(() => expect(applyAdvanceMock).toHaveBeenCalledTimes(1));
    expect(applyAdvanceMock).toHaveBeenCalledWith({
      employeeId: "11111111-1111-4111-8111-111111111111",
      typeCode: "festival",
      requestedMinor: 500050,
      principalInstalments: 5,
      purpose: "Diwali",
    });
    expect(await screen.findByText(/has been received/)).toBeInTheDocument();
  });

  it("explains the type's interest and limits", () => {
    render(<ApplyAdvanceForm types={types} selfEmployee={{ id: "11111111-1111-4111-8111-111111111111", label: "Asha Rao" }} />);
    fireEvent.change(screen.getByLabelText(/Advance type/), { target: { value: "house" } });
    expect(screen.getByText(/Interest 7% a year/)).toBeInTheDocument();
    expect(screen.getByText(/34 months of basic pay/)).toBeInTheDocument();
  });
});
