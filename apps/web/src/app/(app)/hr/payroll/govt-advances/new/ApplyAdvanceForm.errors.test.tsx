import { describe, it, expect, vi } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

// Exercise the REAL client + transport: only the network edge (browserFetch) is faked.
const fetchMock = vi.fn();
vi.mock("@/lib/api/browserClient", () => ({ browserFetch: (...a: unknown[]) => fetchMock(...a) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import { ApplyAdvanceForm } from "./ApplyAdvanceForm";

const self = { id: "11111111-1111-4111-8111-111111111111", label: "Asha Rao (E-101)" };
const types = [{ code: "festival", name: "Festival advance", interestBearing: false, interestRateBps: 0, maxPrincipalMinor: null, maxBasicMultiple: null, maxPrincipalInstalments: 10, maxInterestInstalments: 0, oneActivePerType: false, active: true, provisional: false }];

function fill() {
  fireEvent.change(screen.getByLabelText(/Amount requested/), { target: { value: "1000" } });
  fireEvent.change(screen.getByLabelText(/Number of monthly instalments/), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
}

describe("ApplyAdvanceForm failures (real transport)", () => {
  it("posts to the payroll advances path with integer paise", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ accepted: true }), { status: 202 }));
    render(<ApplyAdvanceForm types={types} selfEmployee={self} />);
    fill();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [path, init] = fetchMock.mock.calls[0] as [string, { method: string; body: string }];
    expect(path).toBe("v1/payroll/advances");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ employeeId: self.id, typeCode: "festival", requestedMinor: 100000, principalInstalments: 2 });
  });

  it("explains an employee who is not in payroll in plain language", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ code: "EMPLOYEE_NOT_IN_PAYROLL", message: "raw backend text", correlationId: "c1", retryable: false }), { status: 422 }));
    render(<ApplyAdvanceForm types={types} selfEmployee={self} />);
    fill();
    expect(await screen.findByText(/not in the current payroll/)).toBeInTheDocument();
    expect(screen.queryByText(/raw backend text/)).not.toBeInTheDocument();
  });

  it("maps a field-level validation failure onto the field", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ code: "VALIDATION_FAILED", message: "invalid request", correlationId: "c2", retryable: false, fieldErrors: [{ field: "purpose", message: "Purpose is too long" }] }), { status: 400 }));
    render(<ApplyAdvanceForm types={types} selfEmployee={self} />);
    fill();
    expect(await screen.findByText("Purpose is too long")).toBeInTheDocument();
  });
});
