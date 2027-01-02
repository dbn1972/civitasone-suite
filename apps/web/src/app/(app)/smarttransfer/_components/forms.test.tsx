import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const m = {
  createCycle: vi.fn(),
  openCycle: vi.fn(),
  createRequest: vi.fn(),
  submitRequest: vi.fn(),
  validateRequest: vi.fn(),
  submitPreference: vi.fn(),
  counselPreference: vi.fn(),
  executeDraw: vi.fn(),
  createScenario: vi.fn(),
  startRun: vi.fn(),
  acceptAssignment: vi.fn(),
  overrideAssignment: vi.fn(),
  lockAssignment: vi.fn(),
  generateOrder: vi.fn(),
  recordRelieving: vi.fn(),
  recordJoining: vi.fn(),
  submitAppeal: vi.fn(),
  decideAppeal: vi.fn(),
  fetchCommandStatus: vi.fn(),
  fetchPosts: vi.fn(),
};
vi.mock("../_data/client", () => ({
  createCycle: (...a: unknown[]) => m.createCycle(...a),
  openCycle: (...a: unknown[]) => m.openCycle(...a),
  createRequest: (...a: unknown[]) => m.createRequest(...a),
  submitRequest: (...a: unknown[]) => m.submitRequest(...a),
  validateRequest: (...a: unknown[]) => m.validateRequest(...a),
  submitPreference: (...a: unknown[]) => m.submitPreference(...a),
  counselPreference: (...a: unknown[]) => m.counselPreference(...a),
  executeDraw: (...a: unknown[]) => m.executeDraw(...a),
  createScenario: (...a: unknown[]) => m.createScenario(...a),
  startRun: (...a: unknown[]) => m.startRun(...a),
  acceptAssignment: (...a: unknown[]) => m.acceptAssignment(...a),
  overrideAssignment: (...a: unknown[]) => m.overrideAssignment(...a),
  lockAssignment: (...a: unknown[]) => m.lockAssignment(...a),
  generateOrder: (...a: unknown[]) => m.generateOrder(...a),
  recordRelieving: (...a: unknown[]) => m.recordRelieving(...a),
  recordJoining: (...a: unknown[]) => m.recordJoining(...a),
  submitAppeal: (...a: unknown[]) => m.submitAppeal(...a),
  decideAppeal: (...a: unknown[]) => m.decideAppeal(...a),
  fetchCommandStatus: (...a: unknown[]) => m.fetchCommandStatus(...a),
  fetchPosts: (...a: unknown[]) => m.fetchPosts(...a),
}));
vi.mock("@/app/_components/EmployeePicker", () => ({
  EmployeePicker: ({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) => (
    <input aria-label="Employee picker" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} />
  ),
}));

import { NewCycleButton, OpenCycleButton } from "./CycleForms";
import { RequestActions } from "./RequestActions";
import { RequestForm } from "./RequestForm";
import { PreferenceForm, CounselForm, NewDrawButton } from "./PreferenceForms";
import { AssignmentsTable, NewRunButton, NewScenarioButton } from "./RunForms";
import { GenerateOrderButton, NewAppealButton, RecordJoiningButton, RecordRelievingButton } from "./RecordForms";
import { AppealDecide } from "./AppealDecide";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset());
  m.fetchPosts.mockResolvedValue([]);
  m.fetchCommandStatus.mockResolvedValue({ status: "succeeded" });
  for (const k of ["createCycle", "openCycle", "createRequest", "submitRequest", "validateRequest", "submitPreference", "counselPreference", "executeDraw", "createScenario", "startRun", "acceptAssignment", "overrideAssignment", "lockAssignment", "generateOrder", "recordRelieving", "recordJoining", "submitAppeal", "decideAppeal"] as const) {
    m[k].mockResolvedValue({ commandId: "cmd-1" });
  }
});

const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("cycles", () => {
  it("validates before sending, with field messages", () => {
    render(<NewCycleButton />);
    fireEvent.click(screen.getByRole("button", { name: "New cycle" }));
    fireEvent.click(screen.getByRole("button", { name: "Create cycle" }));
    expect(screen.getByText("Enter a cycle name.")).toBeInTheDocument();
    expect(m.createCycle).not.toHaveBeenCalled();
  });

  it("sends ISO instants with Z and shows the command through to done", async () => {
    render(<NewCycleButton />);
    fireEvent.click(screen.getByRole("button", { name: "New cycle" }));
    type(/Cycle name/, "General transfers 2027");
    type(/Movement type id/, U1);
    type(/^Opens/, "2027-02-01T09:00");
    type(/^Freezes/, "2027-02-10T09:00");
    type(/^Closes/, "2027-02-20T09:00");
    fireEvent.click(screen.getByRole("button", { name: "Create cycle" }));
    await waitFor(() => expect(m.createCycle).toHaveBeenCalled());
    const body = m.createCycle.mock.calls[0]?.[0] as { calendar: Record<string, string> };
    expect(body.calendar.opensAt).toMatch(/Z$/);
    await waitFor(() => expect(screen.getByText(/Done\. The change/)).toBeInTheDocument(), { timeout: 4000 });
  });

  it("rejects a calendar that runs out of order", () => {
    render(<NewCycleButton />);
    fireEvent.click(screen.getByRole("button", { name: "New cycle" }));
    type(/Cycle name/, "X");
    type(/Movement type id/, U1);
    type(/^Opens/, "2027-03-01T09:00");
    type(/^Freezes/, "2027-02-10T09:00");
    type(/^Closes/, "2027-02-20T09:00");
    fireEvent.click(screen.getByRole("button", { name: "Create cycle" }));
    expect(screen.getByText(/Dates must run in order/)).toBeInTheDocument();
    expect(m.createCycle).not.toHaveBeenCalled();
  });

  it("only a draft cycle can be opened", () => {
    const { unmount } = render(<OpenCycleButton cycleId={U1} status="open" />);
    expect(screen.getByRole("button", { name: "Open cycle" })).toBeDisabled();
    unmount();
    render(<OpenCycleButton cycleId={U1} status="draft" />);
    expect(screen.getByRole("button", { name: "Open cycle" })).toBeEnabled();
  });
});

describe("requests", () => {
  it("submit applies to a draft, eligibility to a submitted request", () => {
    const { unmount } = render(<RequestActions requestId={U1} status="draft" />);
    expect(screen.getByRole("button", { name: "Submit request" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Check eligibility" })).toBeDisabled();
    unmount();
    render(<RequestActions requestId={U1} status="submitted" />);
    expect(screen.getByRole("button", { name: "Submit request" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Check eligibility" })).toBeEnabled();
  });

  it("submitting a draft sends the command", async () => {
    render(<RequestActions requestId={U1} status="draft" />);
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    await waitFor(() => expect(m.submitRequest).toHaveBeenCalledWith(U1));
  });

  it("the new-request form lists the cycles, flags missing fields, and posts a valid request", async () => {
    render(<RequestForm cycles={[{ id: U1, label: "General 2027 (Open)" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Create request" }));
    expect(screen.getByText("Enter the current cadre.")).toBeInTheDocument();
    expect(m.createRequest).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Transfer cycle/), { target: { value: U1 } });
    fireEvent.change(screen.getByLabelText("Employee picker"), { target: { value: U2 } });
    type(/^Reason/, "administrative");
    type(/^Cadre/, "Revenue");
    type(/^District/, "Pune");
    fireEvent.change(screen.getByPlaceholderText(/DD/i), { target: { value: "01-01-2020" } });
    fireEvent.blur(screen.getByPlaceholderText(/DD/i));
    fireEvent.click(screen.getByRole("button", { name: "Create request" }));
    await waitFor(() => expect(m.createRequest).toHaveBeenCalled());
    const body = m.createRequest.mock.calls[0]?.[0] as { cycleId: string; profile: { currentPostSince: string } };
    expect(body.cycleId).toBe(U1);
    expect(body.profile.currentPostSince).toMatch(/Z$/);
  });

  it("deputation shows its terms", () => {
    render(<RequestForm cycles={[]} />);
    fireEvent.change(screen.getByLabelText(/Kind of movement/), { target: { value: "deputation" } });
    expect(screen.getByText("Deputation terms")).toBeInTheDocument();
    expect(screen.getByLabelText(/Borrowing organisation/)).toBeInTheDocument();
  });
});

describe("preferences and draws", () => {
  it("builds a gapless ranking from the order of the list", async () => {
    render(<PreferenceForm requests={[{ id: U1, label: "Request one" }]} />);
    fireEvent.change(screen.getByLabelText(/Request these preferences/), { target: { value: U1 } });
    for (const id of [U2, U3]) {
      fireEvent.change(screen.getByPlaceholderText("Post id (UUID)"), { target: { value: id } });
      fireEvent.click(screen.getByRole("button", { name: "Add to list" }));
    }
    fireEvent.click(screen.getByRole("button", { name: "Move choice 2 up" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit preferences" }));
    await waitFor(() => expect(m.submitPreference).toHaveBeenCalled());
    expect(m.submitPreference.mock.calls[0]?.[0]).toEqual({
      requestId: U1,
      items: [
        { postId: U3, rank: 1 },
        { postId: U2, rank: 2 },
      ],
    });
  });

  it("caps the ranking at 10 posts, matching the service", () => {
    render(<PreferenceForm requests={[]} />);
    for (let i = 1; i <= 10; i++) {
      const id = `aaaaaaaa-1111-4111-8111-${String(i).padStart(12, "0")}`;
      fireEvent.change(screen.getByPlaceholderText("Post id (UUID)"), { target: { value: id } });
      fireEvent.click(screen.getByRole("button", { name: "Add to list" }));
    }
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    fireEvent.change(screen.getByPlaceholderText("Post id (UUID)"), { target: { value: "aaaaaaaa-1111-4111-8111-000000000011" } });
    expect(screen.getByRole("button", { name: "Add to list" })).toBeDisabled();
    expect(screen.getByText(/at most 10 posts/i)).toBeInTheDocument();
  });

  it("refuses an empty list", () => {
    render(<PreferenceForm requests={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Submit preferences" }));
    expect(m.submitPreference).not.toHaveBeenCalled();
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
  });

  it("a revised counselling outcome needs the revised list", () => {
    render(<CounselForm preferenceId={U1} status="submitted" />);
    fireEvent.click(screen.getByRole("button", { name: "Record counselling" }));
    type(/Session held on/, "2027-01-10T10:00");
    fireEvent.change(screen.getByLabelText(/Outcome/), { target: { value: "revised" } });
    fireEvent.click(screen.getByRole("button", { name: "Record session" }));
    expect(m.counselPreference).not.toHaveBeenCalled();
  });

  it("counselling is unavailable once the list is not submitted", () => {
    render(<CounselForm preferenceId={U1} status="completed" />);
    expect(screen.getByRole("button", { name: "Record counselling" })).toBeDisabled();
  });

  it("a draw needs vacancies", () => {
    render(<NewDrawButton cycles={[{ id: U1, label: "Cycle" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Run a draw" }));
    fireEvent.click(screen.getByRole("button", { name: "Run draw" }));
    expect(screen.getByText("Enter the vacancies.")).toBeInTheDocument();
    expect(m.executeDraw).not.toHaveBeenCalled();
  });
});

describe("runs and assignments", () => {
  it("a scenario needs at least one post", () => {
    render(<NewScenarioButton cycles={[{ id: U1, label: "Cycle" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "New scenario" }));
    fireEvent.change(screen.getByLabelText(/Transfer cycle/), { target: { value: U1 } });
    type(/Scenario name/, "Base");
    fireEvent.click(screen.getByRole("button", { name: "Create scenario" }));
    expect(m.createScenario).not.toHaveBeenCalled();
  });

  it("starts a run for a chosen scenario", async () => {
    render(<NewRunButton scenarios={[{ id: U1, label: "Base" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Start a run" }));
    fireEvent.change(screen.getByLabelText(/^Scenario/), { target: { value: U1 } });
    fireEvent.click(screen.getByRole("button", { name: "Start run" }));
    await waitFor(() => expect(m.startRun).toHaveBeenCalledWith({ scenarioId: U1 }));
  });

  const asg = (status: string) => ({ id: U1, runId: U2, employeeId: U3, postId: U2, requestId: null, rank: 1, source: "solver", overridden: false, overrideReason: null, status });

  it("accept applies to a proposed assignment, lock to an accepted one", async () => {
    const { unmount } = render(<AssignmentsTable assignments={[asg("proposed")]} />);
    expect(screen.getByRole("button", { name: "Lock" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(m.acceptAssignment).toHaveBeenCalledWith(U1));
    unmount();
    render(<AssignmentsTable assignments={[asg("accepted")]} />);
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Lock" })).toBeEnabled();
  });

  it("override needs a post and a reason", async () => {
    render(<AssignmentsTable assignments={[asg("proposed")]} />);
    fireEvent.click(screen.getByRole("button", { name: "Override" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Override" }).pop() as HTMLElement);
    expect(m.overrideAssignment).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText("Post id (UUID)"), { target: { value: U3 } });
    type(/^Reason/, "vacancy changed");
    fireEvent.click(screen.getAllByRole("button", { name: "Override" }).pop() as HTMLElement);
    await waitFor(() => expect(m.overrideAssignment).toHaveBeenCalledWith(U1, { postId: U3, reasonCode: "vacancy changed" }));
  });
});

describe("order records and appeals", () => {
  it("generates an order for an assignment and effective date", async () => {
    render(<GenerateOrderButton assignmentId={U1} />);
    fireEvent.click(screen.getByRole("button", { name: "Generate order" }));
    fireEvent.change(screen.getByPlaceholderText(/DD/i), { target: { value: "05-01-2027" } });
    fireEvent.blur(screen.getByPlaceholderText(/DD/i));
    fireEvent.click(screen.getAllByRole("button", { name: "Generate order" }).pop() as HTMLElement);
    await waitFor(() => expect(m.generateOrder).toHaveBeenCalledWith({ assignmentId: U1, effectiveDate: "2027-01-05" }));
  });

  it("relieving and joining demand their references", () => {
    const { unmount } = render(<RecordRelievingButton orders={[{ id: U1, label: "TRF-1" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Record relieving" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Record relieving" }).pop() as HTMLElement);
    expect(screen.getByText("Enter the charge report reference.")).toBeInTheDocument();
    expect(m.recordRelieving).not.toHaveBeenCalled();
    unmount();
    render(<RecordJoiningButton orders={[{ id: U1, label: "TRF-1" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Record joining" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Record joining" }).pop() as HTMLElement);
    expect(screen.getByText("Enter the joining report reference.")).toBeInTheDocument();
    expect(m.recordJoining).not.toHaveBeenCalled();
  });

  it("an appeal statement is required", () => {
    render(<NewAppealButton orders={[{ id: U1, label: "TRF-1" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "File an appeal" }));
    fireEvent.click(screen.getByRole("button", { name: "File appeal" }));
    expect(screen.getByText("Write the statement of appeal.")).toBeInTheDocument();
    expect(m.submitAppeal).not.toHaveBeenCalled();
  });

  it("deciding needs a rung above the approving authority and not being the maker", () => {
    const { unmount } = render(<AppealDecide appealId={U1} status="submitted" requiredAuthority="appointing_authority" roles={["smarttransfer_approver"]} isSelf={false} />);
    expect(screen.getByRole("button", { name: "Decide appeal" })).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent(/above Appointing authority/);
    unmount();
    const r2 = render(<AppealDecide appealId={U1} status="submitted" requiredAuthority="appointing_authority" roles={["dept_head"]} isSelf />);
    expect(screen.getByRole("button", { name: "Decide appeal" })).toBeDisabled();
    r2.unmount();
    render(<AppealDecide appealId={U1} status="submitted" requiredAuthority="appointing_authority" roles={["dept_head"]} isSelf={false} />);
    expect(screen.getByRole("button", { name: "Decide appeal" })).toBeEnabled();
  });

  it("a modified decision needs a replacement post and date", () => {
    render(<AppealDecide appealId={U1} status="submitted" requiredAuthority="appointing_authority" roles={["dept_head"]} isSelf={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Decide appeal" }));
    fireEvent.change(screen.getByLabelText(/^Decision/), { target: { value: "modified" } });
    type(/^Reason/, "better fit");
    fireEvent.click(screen.getByRole("button", { name: "Record decision" }));
    expect(screen.getByText("A modified outcome needs a replacement post.")).toBeInTheDocument();
    expect(m.decideAppeal).not.toHaveBeenCalled();
  });
});
