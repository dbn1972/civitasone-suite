import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const setRuleMock = vi.fn();
vi.mock("../_data/client", () => ({ setClaimRule: (...a: unknown[]) => setRuleMock(...a) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import type { ClaimRuleRow } from "../_data/types";
import { ClaimRulesAdmin } from "./ClaimRulesAdmin";

const rules: ClaimRuleRow[] = [
  { ruleCode: "TADA_DAILY_ALLOWANCE", payLevelFrom: 1, payLevelTo: 5, value: 25000, textValue: null, provisional: true },
  { ruleCode: "TADA_DAILY_ALLOWANCE", payLevelFrom: 6, payLevelTo: 18, value: 45000, textValue: null, provisional: true },
  { ruleCode: "LTC_CLASS", payLevelFrom: 1, payLevelTo: 18, value: null, textValue: "AC 3-tier", provisional: true },
];

describe("ClaimRulesAdmin", () => {
  beforeEach(() => setRuleMock.mockReset());

  it("shows each rule's bands by pay level with money in rupees", () => {
    render(<ClaimRulesAdmin rules={rules} />);
    expect(screen.getByText("Tour daily allowance")).toBeInTheDocument();
    expect(screen.getByText("Levels 1–5")).toBeInTheDocument();
    expect(screen.getByText("₹250.00")).toBeInTheDocument();
    expect(screen.getByText("₹450.00")).toBeInTheDocument();
    expect(screen.getByText("AC 3-tier")).toBeInTheDocument();
  });

  it("refuses bands that leave pay levels uncovered and asks for a reason", async () => {
    render(<ClaimRulesAdmin rules={rules} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Tour daily allowance" }));
    fireEvent.change(screen.getAllByLabelText("To level")[1]!, { target: { value: "16" } });
    fireEvent.click(screen.getByRole("button", { name: "Save rule" }));
    expect(await screen.findByText(/Missing: 17, 18/)).toBeInTheDocument();
    expect(screen.getByText(/Explain the change in at least 10 characters/)).toBeInTheDocument();
    expect(setRuleMock).not.toHaveBeenCalled();
  });

  it("saves integer paise bands with the change reason", async () => {
    setRuleMock.mockResolvedValue({ accepted: true });
    render(<ClaimRulesAdmin rules={rules} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Tour daily allowance" }));
    fireEvent.change(screen.getAllByLabelText(/Amount/)[1]!, { target: { value: "475.50" } });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: "Revised per 2027 order" } });
    fireEvent.click(screen.getByRole("button", { name: "Save rule" }));
    await waitFor(() => expect(setRuleMock).toHaveBeenCalledTimes(1));
    expect(setRuleMock).toHaveBeenCalledWith("TADA_DAILY_ALLOWANCE", {
      rows: [
        { payLevelFrom: 1, payLevelTo: 5, value: 25000, textValue: null },
        { payLevelFrom: 6, payLevelTo: 18, value: 47550, textValue: null },
      ],
      changeReason: "Revised per 2027 order",
    });
  });

  it("edits a text rule through the text field", async () => {
    setRuleMock.mockResolvedValue({ accepted: true });
    render(<ClaimRulesAdmin rules={rules} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit LTC class of travel" }));
    fireEvent.change(screen.getByLabelText("Entitlement"), { target: { value: "AC 2-tier" } });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: "Class upgraded by circular" } });
    fireEvent.click(screen.getByRole("button", { name: "Save rule" }));
    await waitFor(() => expect(setRuleMock).toHaveBeenCalledWith("LTC_CLASS", { rows: [{ payLevelFrom: 1, payLevelTo: 18, value: null, textValue: "AC 2-tier" }], changeReason: "Class upgraded by circular" }));
  });
});
