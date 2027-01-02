import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const proposeMock = vi.fn();
const decideMock = vi.fn();
vi.mock("../_data/client", () => ({ proposeFamilyAward: (...a: unknown[]) => proposeMock(...a), decideFamilyAward: (...a: unknown[]) => decideMock(...a) }));
vi.mock("@/app/_components/EmployeePicker", () => ({
  EmployeePicker: ({ onChange }: { onChange: (id: string | null, o: null) => void }) => (
    <button type="button" onClick={() => onChange("11111111-1111-4111-8111-111111111111", null)}>pick employee</button>
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { FamilyAwardsConsole } from "./FamilyAwardsConsole";
import type { FamilyAward } from "../_data/types";

const award: FamilyAward = {
  id: "a1", employeeId: "emp-1", caseId: null, beneficiaryName: "Meena Rao", relationship: "spouse", deathDate: "2026-01-10", lastBasicMinor: "9000000",
  enhancedMonthlyMinor: "4500000", normalMonthlyMinor: "2700000", enhancedUntil: "2033-01-10", status: "pending", proposedBy: "maker-1", decisionNote: null,
  currentPhase: "enhanced", currentMonthlyMinor: "4500000",
};

function renderConsole(over: Partial<React.ComponentProps<typeof FamilyAwardsConsole>> = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <FamilyAwardsConsole awards={[award]} labels={{ "emp-1": "Suresh Rao (E044)" }} subjectLogins={{}} currentUserId="checker-1" canMake canDecide {...over} />
    </NextIntlClientProvider>,
  );
}

describe("FamilyAwardsConsole", () => {
  beforeEach(() => {
    proposeMock.mockReset();
    decideMock.mockReset();
  });

  it("lists the award with money from integer paise", () => {
    renderConsole();
    expect(screen.getByText("Suresh Rao (E044)")).toBeInTheDocument();
    expect(screen.getByText("₹45,000.00")).toBeInTheDocument();
  });

  it("disables the decision for the maker and for the deceased's own login", () => {
    const { unmount } = renderConsole({ currentUserId: "maker-1" });
    expect(screen.getByRole("button", { name: "Approve / reject" })).toBeDisabled();
    unmount();
    renderConsole({ currentUserId: "dead-login", subjectLogins: { "emp-1": "dead-login" } });
    expect(screen.getByRole("button", { name: "Approve / reject" })).toBeDisabled();
  });

  it("records a new award through the form", async () => {
    proposeMock.mockResolvedValue({ id: "a2", status: "accepted", correlationId: null });
    renderConsole();
    fireEvent.click(screen.getByRole("button", { name: "Record a family pension award" }));
    fireEvent.click(screen.getByRole("button", { name: "Record award" }));
    expect(await screen.findByText("Pick the deceased employee.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "pick employee" }));
    fireEvent.change(screen.getByLabelText(/^Beneficiary name/), { target: { value: "Meena Rao" } });
    fireEvent.change(screen.getByLabelText(/^Date of death/), { target: { value: "10-01-2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Record award" }));
    await waitFor(() => expect(proposeMock).toHaveBeenCalledWith({ employeeId: "11111111-1111-4111-8111-111111111111", beneficiaryName: "Meena Rao", relationship: "spouse", deathDate: "2026-01-10" }));
  });

  it("sanctions an award as a different officer", async () => {
    decideMock.mockResolvedValue({ id: "a1", status: "accepted", correlationId: null });
    renderConsole();
    fireEvent.click(screen.getByRole("button", { name: "Approve / reject" }));
    fireEvent.click(screen.getByRole("button", { name: "Sanction award" }));
    await waitFor(() => expect(decideMock).toHaveBeenCalledWith("a1", "approve", null));
  });
});
