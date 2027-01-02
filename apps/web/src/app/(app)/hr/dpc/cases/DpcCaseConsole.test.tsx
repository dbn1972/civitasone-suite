import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const submitPanelMock = vi.fn();
const recordMeetingMock = vi.fn();
const proposeOrderMock = vi.fn();
const decideOrderMock = vi.fn();
vi.mock("./_data/client", () => ({
  submitPanel: (...a: unknown[]) => submitPanelMock(...a),
  recordMeeting: (...a: unknown[]) => recordMeetingMock(...a),
  proposePromotionOrder: (...a: unknown[]) => proposeOrderMock(...a),
  decidePromotionOrder: (...a: unknown[]) => decideOrderMock(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { DpcCaseConsole, stepIndex } from "./DpcCaseConsole";
import type { DpcCaseDetail, DpcOrder } from "./_data/types";

const E1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const E2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const labels = { [E1]: "Asha Rao (E001)", [E2]: "Vikram Shah (E002)" };
const gradeNames = { f1: "Section Officer", t1: "Under Secretary" };

function detail(status: string, orders: DpcOrder[] = []): DpcCaseDetail {
  return {
    case: {
      id: "case-1", vacancyYear: "2026-27", departmentId: null, feederDesignationId: "f1", targetDesignationId: "t1", asOf: "2026-04-01",
      vacancies: 2, minQualifyingYears: 3, aparBenchmarkGrade: 7, aparYears: 5, seniorityListId: null, status, meetingDate: null, venue: null,
      chairperson: null, members: [], minutes: null, remarks: null, createdAt: null, createdBy: "maker-1",
    },
    candidates: [
      { id: "c1", employeeId: E1, seniorityRank: 1, dateInGrade: "2018-01-01", qualifyingYears: 8, aparCount: 5, aparMinGrade: 7.5, aparAvgGrade: 8, eligible: true, ineligibleReasons: [], recommendation: "pending", recommendationRemarks: null, panelPosition: null, empanelled: false },
      { id: "c2", employeeId: E2, seniorityRank: 2, dateInGrade: "2025-01-01", qualifyingYears: 1, aparCount: 1, aparMinGrade: 6, aparAvgGrade: 6, eligible: false, ineligibleReasons: ["Less than 3 years in grade"], recommendation: "pending", recommendationRemarks: null, panelPosition: null, empanelled: false },
    ],
    orders,
  };
}
const order: DpcOrder = { id: "o1", employeeId: E1, fromDesigId: "f1", toDesigId: "t1", panelPosition: 1, orderRef: "PROM/2026/01", effectiveDate: "2026-07-01", newBasicMinor: null, status: "proposed", proposedBy: "maker-1", decidedBy: null, decisionNote: null };

function renderConsole(d: DpcCaseDetail, over: Partial<React.ComponentProps<typeof DpcCaseConsole>> = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <DpcCaseConsole detail={d} labels={labels} gradeNames={gradeNames} deptNames={{}} subjectLogins={{}} currentUserId="checker-1" canMake canDecide {...over} />
    </NextIntlClientProvider>,
  );
}

describe("stepIndex", () => {
  it("maps status and orders to the stepper position", () => {
    expect(stepIndex("screened", [])).toBe(0);
    expect(stepIndex("panel_prepared", [])).toBe(1);
    expect(stepIndex("held", [])).toBe(2);
    expect(stepIndex("held", [{ status: "proposed" }])).toBe(3);
    expect(stepIndex("held", [{ status: "approved" }])).toBe(4);
    expect(stepIndex("something_new", [])).toBe(0);
  });
});

describe("DpcCaseConsole", () => {
  beforeEach(() => {
    for (const m of [submitPanelMock, recordMeetingMock, proposeOrderMock, decideOrderMock]) m.mockReset();
  });

  it("shows candidates with names and screening reasons", () => {
    renderConsole(detail("screened"));
    expect(screen.getByRole("list", { name: "DPC progress" })).toBeInTheDocument();
    expect(screen.getByText("Less than 3 years in grade")).toBeInTheDocument();
    expect(screen.getAllByText(/Asha Rao/).length).toBeGreaterThan(0);
  });

  it("requires at least one recommendation, then posts the panel", async () => {
    submitPanelMock.mockResolvedValue({ id: "case-1", status: "accepted", correlationId: null });
    renderConsole(detail("screened"));
    fireEvent.click(screen.getByRole("button", { name: "Save panel" }));
    expect(await screen.findByText(/at least one eligible officer/i)).toBeInTheDocument();
    expect(submitPanelMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Rank 1: Asha Rao/), { target: { value: "fit" } });
    fireEvent.click(screen.getByRole("button", { name: "Save panel" }));
    await waitFor(() => expect(submitPanelMock).toHaveBeenCalledWith("case-1", [{ employeeId: E1, recommendation: "fit" }]));
  });

  it("records the meeting once the panel is prepared", async () => {
    recordMeetingMock.mockResolvedValue({ id: "case-1", status: "accepted", correlationId: null });
    renderConsole(detail("panel_prepared"));
    fireEvent.change(screen.getByLabelText(/^Meeting date/), { target: { value: "01-05-2026" } });
    fireEvent.change(screen.getByLabelText(/^Chairperson/), { target: { value: "Joint Secretary" } });
    fireEvent.change(screen.getByLabelText(/^Members/), { target: { value: "A Kumar\nB Rao" } });
    fireEvent.change(screen.getByLabelText(/^Minutes/), { target: { value: "Reviewed all eligible officers and recommended." } });
    fireEvent.click(screen.getByRole("button", { name: "Record meeting" }));
    await waitFor(() => expect(recordMeetingMock).toHaveBeenCalledTimes(1));
    expect(recordMeetingMock.mock.calls[0]?.[1]).toMatchObject({ meetingDate: "2026-05-01", chairperson: "Joint Secretary", members: ["A Kumar", "B Rao"] });
  });

  it("proposes the promotion order after the meeting", async () => {
    proposeOrderMock.mockResolvedValue({ id: "case-1", status: "accepted", correlationId: null });
    renderConsole(detail("held"));
    fireEvent.change(screen.getByLabelText(/^Order reference/), { target: { value: "PROM/2026/01" } });
    fireEvent.change(screen.getByLabelText(/^Effective date/), { target: { value: "01-07-2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Propose promotion orders" }));
    await waitFor(() => expect(proposeOrderMock).toHaveBeenCalledWith("case-1", { orderRef: "PROM/2026/01", effectiveDate: "2026-07-01" }));
  });

  it("disables the order decision for the proposer and for the promoted officer's own login", () => {
    const { unmount } = renderConsole(detail("held", [order]), { currentUserId: "maker-1" });
    expect(screen.getByRole("button", { name: "Approve / reject" })).toBeDisabled();
    expect(screen.getByText(/You proposed this/i)).toBeInTheDocument();
    unmount();
    renderConsole(detail("held", [order]), { currentUserId: "asha-login", subjectLogins: { [E1]: "asha-login" } });
    expect(screen.getByRole("button", { name: "Approve / reject" })).toBeDisabled();
    expect(screen.getByText(/your own record/i)).toBeInTheDocument();
  });

  it("decides an order as a different officer and surfaces a 403 in plain language", async () => {
    decideOrderMock.mockRejectedValueOnce(new Error("This decision is about your own record, so another officer has to take it."));
    renderConsole(detail("held", [order]));
    fireEvent.click(screen.getByRole("button", { name: "Approve / reject" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve order" }));
    expect(await screen.findByText(/another officer has to take it/i)).toBeInTheDocument();
    decideOrderMock.mockResolvedValueOnce({ id: "o1", status: "accepted", correlationId: null });
    fireEvent.click(screen.getByRole("button", { name: "Approve order" }));
    await waitFor(() => expect(decideOrderMock).toHaveBeenLastCalledWith("o1", "approve", null));
  });
});
