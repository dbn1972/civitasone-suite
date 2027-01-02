import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { cadre, post, CADRE_ID, POST_ID } from "../../_data/testData";

const propose = vi.fn();
vi.mock("../../_data/client", () => ({ proposePostAction: (...a: unknown[]) => propose(...a) }));

import { ProposalForm } from "./ProposalForm";

beforeEach(() => vi.clearAllMocks());

function fillCommon() {
  fireEvent.change(screen.getByLabelText(/Sanction order reference/), { target: { value: "GO/EST/2026/40" } });
  fireEvent.change(screen.getByLabelText(/^Effective date/), { target: { value: "01-08-2026" } });
}

describe("ProposalForm", () => {
  it("shows create fields by default and no target picker", () => {
    render(<ProposalForm cadres={[cadre]} posts={[post]} />);
    expect(screen.getByLabelText(/Post number/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Number of posts sanctioned/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Existing post/)).not.toBeInTheDocument();
  });

  it("switches the form to the chosen action type", () => {
    render(<ProposalForm cadres={[cadre]} posts={[post]} />);
    fireEvent.change(screen.getByLabelText(/^Action/), { target: { value: "abolish" } });
    expect(screen.getByLabelText(/Existing post/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Number of posts sanctioned/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Action/), { target: { value: "temporary" } });
    expect(screen.getByLabelText(/End date/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Action/), { target: { value: "upgrade" } });
    expect(screen.getByLabelText(/New pay level/)).toBeInTheDocument();
  });

  it("only offers active posts as targets and preselects the linked one", () => {
    render(<ProposalForm cadres={[cadre]} posts={[post, { ...post, id: "x", postNumber: "OLD-1", status: "abolished" }]} initialActionType="abolish" initialTargetPostId={POST_ID} />);
    const select = screen.getByLabelText(/Existing post/) as HTMLSelectElement;
    expect(select.value).toBe(POST_ID);
    expect(within(select).queryByText(/OLD-1/)).not.toBeInTheDocument();
  });

  it("does not submit an invalid form and lists the problems", () => {
    render(<ProposalForm cadres={[cadre]} posts={[post]} />);
    fireEvent.click(screen.getByRole("button", { name: "Submit proposal" }));
    expect(propose).not.toHaveBeenCalled();
    expect(screen.getByText(/correct the highlighted fields/i)).toBeInTheDocument();
  });

  it("submits an abolish proposal as a 202-accepted write", async () => {
    propose.mockResolvedValue({ accepted: true });
    render(<ProposalForm cadres={[cadre]} posts={[post]} initialActionType="abolish" initialTargetPostId={POST_ID} />);
    fillCommon();
    fireEvent.click(screen.getByRole("button", { name: "Submit proposal" }));
    await waitFor(() => expect(propose).toHaveBeenCalledWith({
      actionType: "abolish", sanctionOrderRef: "GO/EST/2026/40", effectiveDate: "2026-08-01", targetPostId: POST_ID,
    }));
    expect(await screen.findByText(/different officer must approve/i)).toBeInTheDocument();
  });

  it("shows a plain failure message when the service rejects", async () => {
    propose.mockRejectedValue(new Error("This post number is already registered. Use a different post number."));
    render(<ProposalForm cadres={[cadre]} posts={[post]} initialActionType="abolish" initialTargetPostId={POST_ID} />);
    fillCommon();
    fireEvent.click(screen.getByRole("button", { name: "Submit proposal" }));
    expect(await screen.findByText(/already registered/i)).toBeInTheDocument();
  });

  it("builds the cadre picker from the cadre list", () => {
    render(<ProposalForm cadres={[cadre]} posts={[]} />);
    expect((screen.getByLabelText(/^Cadre/) as HTMLSelectElement).querySelector(`option[value="${CADRE_ID}"]`)).not.toBeNull();
  });
});
