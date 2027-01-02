import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const screenMock = vi.fn();
vi.mock("./_data/client", () => ({ screenDpcCase: (...a: unknown[]) => screenMock(...a) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { NewDpcCaseForm } from "./NewDpcCaseForm";

const grades = [{ id: "11111111-1111-4111-8111-111111111111", name: "Section Officer", code: "SO" }, { id: "22222222-2222-4222-8222-222222222222", name: "Under Secretary", code: "US" }];

function renderForm() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <NewDpcCaseForm designations={grades} departments={[]} />
    </NextIntlClientProvider>,
  );
}

describe("NewDpcCaseForm", () => {
  beforeEach(() => screenMock.mockReset());

  it("blocks an empty submit and a same-grade promotion", async () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Screen eligibility" }));
    expect(await screen.findByText("Use the form 2026-27.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Vacancy year/), { target: { value: "2026-27" } });
    fireEvent.change(screen.getByLabelText(/^Feeder grade/), { target: { value: grades[0]!.id } });
    fireEvent.change(screen.getByLabelText(/^Promotion to/), { target: { value: grades[0]!.id } });
    fireEvent.click(screen.getByRole("button", { name: "Screen eligibility" }));
    expect(await screen.findByText(/feeder and the target grade must differ/i)).toBeInTheDocument();
    expect(screenMock).not.toHaveBeenCalled();
  });

  it("posts a valid screening request", async () => {
    screenMock.mockResolvedValue({ id: "c1", status: "accepted", correlationId: null });
    renderForm();
    fireEvent.change(screen.getByLabelText(/^Vacancy year/), { target: { value: "2026-27" } });
    fireEvent.change(screen.getByLabelText(/^Feeder grade/), { target: { value: grades[0]!.id } });
    fireEvent.change(screen.getByLabelText(/^Promotion to/), { target: { value: grades[1]!.id } });
    fireEvent.click(screen.getByRole("button", { name: "Screen eligibility" }));
    await waitFor(() => expect(screenMock).toHaveBeenCalledTimes(1));
    expect(screenMock.mock.calls[0]?.[0]).toMatchObject({ vacancyYear: "2026-27", feederDesignationId: grades[0]!.id, targetDesignationId: grades[1]!.id, vacancies: 1, minQualifyingYears: 3, aparBenchmarkGrade: 7, aparYears: 5 });
  });
});
