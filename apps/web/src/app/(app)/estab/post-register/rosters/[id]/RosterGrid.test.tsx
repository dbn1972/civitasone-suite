import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { cadre, post, rosterDetail, ROSTER_ID } from "../../_data/testData";

const fill = vi.fn();
const backlog = vi.fn();
const carry = vi.fn();
vi.mock("../../_data/client", () => ({
  fillRosterPoint: (...a: unknown[]) => fill(...a),
  markPointBacklog: (...a: unknown[]) => backlog(...a),
  carryForwardPoint: (...a: unknown[]) => carry(...a),
}));

import { RosterGrid, validateFill, validateFromYear } from "./RosterGrid";

beforeEach(() => vi.clearAllMocks());
const props = { detail: rosterDetail, cadre, posts: [post], canWrite: true };

describe("RosterGrid", () => {
  it("summarises the roster and lists every point", () => {
    render(<RosterGrid {...props} />);
    expect(screen.getByText("Section Officer roster")).toBeInTheDocument();
    expect(screen.getByText("EMP-104")).toBeInTheDocument();
    expect(screen.getByText("next point to fill")).toBeInTheDocument();
  });

  it("offers only the transitions the service allows", () => {
    render(<RosterGrid {...props} />);
    // point 1: UR vacant -> fill only (UR can never be backlog)
    expect(screen.getByRole("button", { name: "Fill point 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark point 1 as backlog" })).not.toBeInTheDocument();
    // point 2: SC vacant -> fill + backlog
    expect(screen.getByRole("button", { name: "Mark point 2 as backlog" })).toBeInTheDocument();
    // point 3: OBC backlog -> fill + carry forward
    expect(screen.getByRole("button", { name: "Carry point 3 forward" })).toBeInTheDocument();
    // point 4: filled -> nothing
    expect(screen.queryByRole("button", { name: "Fill point 4" })).not.toBeInTheDocument();
  });

  it("shows no actions to read-only roles", () => {
    render(<RosterGrid {...props} canWrite={false} />);
    expect(screen.queryByRole("button", { name: /Fill point/ })).not.toBeInTheDocument();
  });

  it("validates fill and carry-forward inputs", () => {
    expect(validateFill("a", "")).toEqual({ incumbentRef: expect.any(String), filledOn: expect.any(String) });
    expect(validateFill("EMP-9", "2026-05-01")).toEqual({});
    expect(validateFromYear("1899")).not.toBeNull();
    expect(validateFromYear("2024")).toBeNull();
  });

  it("fills a point", async () => {
    fill.mockResolvedValue({ accepted: true });
    render(<RosterGrid {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Fill point 1" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Filled by/), { target: { value: "EMP-221" } });
    fireEvent.change(within(dialog).getByLabelText(/Against post/), { target: { value: post.id } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Fill point" }));
    await waitFor(() => expect(fill).toHaveBeenCalledWith(ROSTER_ID, 1, expect.objectContaining({ incumbentRef: "EMP-221", postId: post.id })));
    expect(await screen.findByText(/change was received/i)).toBeInTheDocument();
  });

  it("marks a reserved vacancy as backlog through a confirm dialog", async () => {
    backlog.mockResolvedValue({ accepted: true });
    render(<RosterGrid {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark point 2 as backlog" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark as backlog" }));
    await waitFor(() => expect(backlog).toHaveBeenCalledWith(ROSTER_ID, 2));
  });

  it("carries a backlog forward with the year it arose", async () => {
    carry.mockResolvedValue({ accepted: true });
    render(<RosterGrid {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Carry point 3 forward" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Backlog arose in year/), { target: { value: "2024" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Carry forward" }));
    await waitFor(() => expect(carry).toHaveBeenCalledWith(ROSTER_ID, 3, 2024));
  });

  it("keeps the dialog open with a plain message when the service refuses", async () => {
    backlog.mockRejectedValue(new Error("This roster point is not in a state that allows that action. Refresh the page and try again."));
    render(<RosterGrid {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark point 2 as backlog" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark as backlog" }));
    expect((await screen.findAllByText(/not in a state that allows/i)).length).toBeGreaterThan(0);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });
});
