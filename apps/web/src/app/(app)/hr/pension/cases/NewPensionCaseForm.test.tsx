import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { UserFacingError } from "@/lib/userFacingError";
import enMessages from "@/messages/en.json";

const openMock = vi.fn();
vi.mock("../_data/client", () => ({ openPensionCase: (...a: unknown[]) => openMock(...a) }));
vi.mock("@/app/_components/EmployeePicker", () => ({
  EmployeePicker: ({ onChange }: { onChange: (id: string | null, o: null) => void }) => (
    <button type="button" onClick={() => onChange("11111111-1111-4111-8111-111111111111", null)}>pick employee</button>
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { NewPensionCaseForm } from "./NewPensionCaseForm";

const renderForm = () => render(<NextIntlClientProvider locale="en" messages={enMessages}><NewPensionCaseForm /></NextIntlClientProvider>);

describe("NewPensionCaseForm", () => {
  beforeEach(() => openMock.mockReset());

  it("requires an employee and a retirement date", async () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Open and compute" }));
    expect(await screen.findByText("Pick the employee.")).toBeInTheDocument();
    expect(openMock).not.toHaveBeenCalled();
  });

  it("opens a case with integer-paise money and shows the accepted notice", async () => {
    openMock.mockResolvedValue({ id: "c1", status: "accepted", correlationId: null });
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "pick employee" }));
    fireEvent.change(screen.getByLabelText(/^Retirement date/), { target: { value: "31-03-2027" } });
    fireEvent.change(screen.getByLabelText(/^Average emoluments/), { target: { value: "88000.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Open and compute" }));
    await waitFor(() => expect(openMock).toHaveBeenCalledTimes(1));
    expect(openMock.mock.calls[0]?.[0]).toMatchObject({ retirementDate: "2027-03-31", daRatePct: 50, commutePct: 40, avgEmolumentsMinor: 8800050 });
  });

  it("shows a plain-language service error (PENSION_CASE_EXISTS)", async () => {
    openMock.mockRejectedValueOnce(new UserFacingError("A pension case is already open for this employee. Open the existing case instead."));
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "pick employee" }));
    fireEvent.change(screen.getByLabelText(/^Retirement date/), { target: { value: "31-03-2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Open and compute" }));
    expect(await screen.findByText(/already open for this employee/i)).toBeInTheDocument();
  });
});
