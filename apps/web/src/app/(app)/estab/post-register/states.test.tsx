import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import Loading from "./loading";
import ErrorBoundary from "./error";
import NewLoading from "./proposals/new/loading";
import NewError from "./proposals/new/error";
import ProposalLoading from "./proposals/[id]/loading";
import ProposalError from "./proposals/[id]/error";
import PostLoading from "./posts/[id]/loading";
import PostError from "./posts/[id]/error";
import RosterLoading from "./rosters/[id]/loading";
import RosterError from "./rosters/[id]/error";

const loadings = { register: Loading, newProposal: NewLoading, proposal: ProposalLoading, post: PostLoading, roster: RosterLoading };
const errors = { register: ErrorBoundary, newProposal: NewError, proposal: ProposalError, post: PostError, roster: RosterError };

describe("post-register route states", () => {
  for (const [name, Cmp] of Object.entries(loadings)) {
    it(`${name}: loading renders the shared skeleton region`, () => {
      render(<Cmp />);
      expect(screen.getByRole("status")).toBeInTheDocument();
    });
  }
  for (const [name, Cmp] of Object.entries(errors)) {
    it(`${name}: error boundary offers retry and never shows the raw error`, () => {
      const reset = vi.fn();
      render(<Cmp error={new Error("SELECT boom at stack line 12")} reset={reset} />);
      expect(screen.queryByText(/SELECT boom/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /try again/i }));
      expect(reset).toHaveBeenCalled();
    });
  }
});
