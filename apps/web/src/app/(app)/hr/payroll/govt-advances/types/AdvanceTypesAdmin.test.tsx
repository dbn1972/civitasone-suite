import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const setTypeMock = vi.fn();
vi.mock("../_data/client", () => ({ setAdvanceType: (...a: unknown[]) => setTypeMock(...a) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import type { AdvanceType } from "../_data/types";
import { AdvanceTypesAdmin } from "./AdvanceTypesAdmin";

const house: AdvanceType = { code: "house", name: "House building advance", interestBearing: true, interestRateBps: 700, maxPrincipalMinor: 2_500_000_00, maxBasicMultiple: 34, maxPrincipalInstalments: 180, maxInterestInstalments: 60, oneActivePerType: true, active: true, provisional: true };

describe("AdvanceTypesAdmin", () => {
  beforeEach(() => setTypeMock.mockReset());

  it("lists each type with its interest, limit and rule source", () => {
    render(<AdvanceTypesAdmin types={[house]} />);
    expect(screen.getByText("House building advance")).toBeInTheDocument();
    expect(screen.getByText("7% a year")).toBeInTheDocument();
    expect(screen.getByText("Platform default")).toBeInTheDocument();
  });

  it("prefills the edit form in rupees and percent, and demands a reason", async () => {
    render(<AdvanceTypesAdmin types={[house]} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit House building advance" }));
    expect(screen.getByLabelText(/Interest per year/)).toHaveValue("7");
    expect(screen.getByLabelText(/Maximum amount/)).toHaveValue("2500000.00");
    fireEvent.click(screen.getByRole("button", { name: "Save advance type" }));
    expect(await screen.findByText(/Explain the change in at least 10 characters/)).toBeInTheDocument();
    expect(setTypeMock).not.toHaveBeenCalled();
  });

  it("applies the cross-field rule: interest-free types cannot have interest instalments", async () => {
    render(<AdvanceTypesAdmin types={[house]} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit House building advance" }));
    fireEvent.change(screen.getByLabelText(/Interest per year/), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: "Interest waived by order" } });
    fireEvent.click(screen.getByRole("button", { name: "Save advance type" }));
    expect(await screen.findByText(/interest-free type can't have interest instalments/)).toBeInTheDocument();
    expect(setTypeMock).not.toHaveBeenCalled();
  });

  it("saves integer bps and paise with the change reason", async () => {
    setTypeMock.mockResolvedValue({ accepted: true });
    render(<AdvanceTypesAdmin types={[house]} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit House building advance" }));
    fireEvent.change(screen.getByLabelText(/Interest per year/), { target: { value: "8.5" } });
    fireEvent.change(screen.getByLabelText(/Maximum amount/), { target: { value: "30,00,000" } });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: "Rate revised per circular" } });
    fireEvent.click(screen.getByRole("button", { name: "Save advance type" }));
    expect(await screen.findByText(/Enter the limit in rupees/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Maximum amount/), { target: { value: "3000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save advance type" }));
    await waitFor(() => expect(setTypeMock).toHaveBeenCalledTimes(1));
    expect(setTypeMock).toHaveBeenCalledWith("house", expect.objectContaining({ interestRateBps: 850, maxPrincipalMinor: 300000000, maxBasicMultiple: 34, changeReason: "Rate revised per circular" }));
  });
});
