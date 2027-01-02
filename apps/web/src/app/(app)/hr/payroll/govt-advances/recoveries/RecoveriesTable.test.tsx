import { describe, it, expect } from "vitest";
import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";
import { RecoveriesTable, type RecoveryRow } from "./RecoveriesTable";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const row: RecoveryRow = { key: "a-principal-1", advanceId: "adv-1", advanceNo: "ADV-001", employeeLabel: "Asha Rao (E-101)", kind: "principal", duePeriod: "2027-02", remainingMinor: 250000 };

describe("RecoveriesTable", () => {
  it("shows what is due, who it is for and links to the advance", () => {
    render(<RecoveriesTable rows={[row]} />);
    expect(screen.getByText("Asha Rao (E-101)")).toBeInTheDocument();
    expect(screen.getByText("Principal")).toBeInTheDocument();
    expect(screen.getByText("₹2,500.00")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ADV-001" })).toHaveAttribute("href", "/hr/payroll/govt-advances/adv-1");
  });

  it("shows a guided empty state", () => {
    render(<RecoveriesTable rows={[]} />);
    expect(screen.getByText("Nothing due")).toBeInTheDocument();
  });
});
