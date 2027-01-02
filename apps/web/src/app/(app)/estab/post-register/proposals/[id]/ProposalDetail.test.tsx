import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { cadre, post, proposal, MAKER, CHECKER, POST_ID } from "../../_data/testData";

const approve = vi.fn();
const reject = vi.fn();
const fetchProposal = vi.fn();
vi.mock("../../_data/client", () => ({
  approveProposal: (...a: unknown[]) => approve(...a),
  rejectProposal: (...a: unknown[]) => reject(...a),
  fetchProposal: (...a: unknown[]) => fetchProposal(...a),
}));

import { ProposalDetail } from "./ProposalDetail";

beforeEach(() => vi.clearAllMocks());

const props = { proposal, targetPost: null, cadres: [cadre], canWrite: true, currentUserId: CHECKER };

describe("ProposalDetail", () => {
  it("shows the proposed line and the money as rupees", () => {
    render(<ProposalDetail {...props} proposal={{ ...proposal, payload: { ...proposal.payload, annualPayPaise: 65000000 } }} />);
    expect(screen.getByText("EST-2026-002")).toBeInTheDocument();
    expect(screen.getByText("Revenue Service (REV-A)")).toBeInTheDocument();
    expect(screen.getByText("₹6,50,000.00")).toBeInTheDocument();
  });

  it("disables approve and reject when the viewer is the proposer (maker-checker)", () => {
    render(<ProposalDetail {...props} currentUserId={MAKER} />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
    expect(screen.getByText(/different officer must approve or reject/i)).toBeInTheDocument();
  });

  it("disables the decision for a read-only role", () => {
    render(<ProposalDetail {...props} canWrite={false} />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  });

  it("hides the decision card once the proposal is decided", () => {
    render(<ProposalDetail {...props} proposal={{ ...proposal, status: "approved", decidedBy: CHECKER, decidedAt: "2026-03-02T05:30:00.000Z" }} />);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.getByText("Decided by")).toBeInTheDocument();
  });

  it("approves through a confirm dialog", async () => {
    approve.mockResolvedValue({ accepted: true });
    fetchProposal.mockResolvedValue({ ...proposal, status: "approved" });
    render(<ProposalDetail {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith(proposal.id));
    expect(await screen.findByText(/decision was received/i)).toBeInTheDocument();
  });

  it("rejects only with remarks of at least 3 characters", async () => {
    reject.mockResolvedValue({ accepted: true });
    render(<ProposalDetail {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Reject" });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Remarks/), { target: { value: "No budget for this year" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(reject).toHaveBeenCalledWith(proposal.id, "No budget for this year"));
  });

  it("explains a server-side maker-checker refusal in plain language", async () => {
    approve.mockRejectedValue(new Error("You proposed this change, so you cannot approve or reject it yourself. Ask a different officer to decide it."));
    render(<ProposalDetail {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect((await screen.findAllByText(/you proposed this change/i)).length).toBeGreaterThan(0);
  });

  it("names the existing post for a target-based action", () => {
    render(<ProposalDetail {...props} proposal={{ ...proposal, actionType: "abolish", targetPostId: POST_ID, payload: {} }} targetPost={post} />);
    expect(screen.getByText("EST-2026-001 - Section Officer (Level 8)")).toBeInTheDocument();
  });
});
