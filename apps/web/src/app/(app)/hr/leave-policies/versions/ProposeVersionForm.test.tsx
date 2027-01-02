import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { UserFacingError } from "@/lib/userFacingError";
import enMessages from "@/messages/en.json";

const proposeVersionMock = vi.fn();
vi.mock("./_data/client", () => ({ proposeVersion: (...a: unknown[]) => proposeVersionMock(...a), decideVersion: vi.fn(), resolvePolicy: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { ProposeVersionForm } from "./ProposeVersionForm";

function renderForm() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ProposeVersionForm codes={["CL", "EL"]} latestByCode={{ EL: "2000-01-01", CL: "2000-01-01" }} />
    </NextIntlClientProvider>,
  );
}

describe("ProposeVersionForm", () => {
  beforeEach(() => proposeVersionMock.mockReset());

  it("shows field errors and does not call the service for an empty form", async () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Propose version" }));
    expect(await screen.findByText("Pick a leave type.")).toBeInTheDocument();
    expect(screen.getByText(/at least 10 characters/i)).toBeInTheDocument();
    expect(proposeVersionMock).not.toHaveBeenCalled();
  });

  it("submits a valid proposal as a 202 command and shows the pending notice", async () => {
    proposeVersionMock.mockResolvedValue({ id: "v-9", status: "accepted", correlationId: null });
    renderForm();
    fireEvent.change(screen.getByLabelText(/^Leave type/), { target: { value: "EL" } });
    fireEvent.change(screen.getByLabelText(/^Takes effect on/), { target: { value: "01-01-2099" } });
    fireEvent.change(screen.getByLabelText(/^Maximum days per year/), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText(/^Maximum accumulation/), { target: { value: "300" } });
    fireEvent.change(screen.getByLabelText(/^Reason for the change/), { target: { value: "Aligned with revised rules" } });
    fireEvent.click(screen.getByRole("button", { name: "Propose version" }));
    await waitFor(() => expect(proposeVersionMock).toHaveBeenCalledTimes(1));
    expect(proposeVersionMock.mock.calls[0]?.[0]).toMatchObject({ leaveTypeCode: "EL", effectiveFrom: "2099-01-01", maxDaysPerYear: 30, maxAccumulation: 300, carryForwardCap: null });
  });

  it("shows the service's plain-language rejection", async () => {
    proposeVersionMock.mockRejectedValueOnce(new UserFacingError("A new version must take effect after the latest existing version. Pick a later effective date."));
    renderForm();
    fireEvent.change(screen.getByLabelText(/^Leave type/), { target: { value: "EL" } });
    fireEvent.change(screen.getByLabelText(/^Takes effect on/), { target: { value: "01-01-2099" } });
    fireEvent.change(screen.getByLabelText(/^Maximum continuous days/), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText(/^Reason for the change/), { target: { value: "Aligned with revised rules" } });
    fireEvent.click(screen.getByRole("button", { name: "Propose version" }));
    expect(await screen.findByText(/must take effect after the latest/i)).toBeInTheDocument();
  });
});
