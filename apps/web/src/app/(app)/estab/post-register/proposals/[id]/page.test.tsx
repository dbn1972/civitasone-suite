import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const roles = vi.hoisted(() => ({ value: ["estab_officer"] as string[] }));
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => roles.value, getSessionUserId: () => "viewer-1" }));
const ok = <T,>(data: T) => ({ data, source: "api" as const });
const fail = <T,>(data: T) => ({ data, source: "error" as const, status: 500 });

import { cadre, post, proposal, PROPOSAL_ID } from "../../_data/testData";

const loaders = vi.hoisted(() => ({ getCadres: vi.fn(), getPost: vi.fn(), getProposal: vi.fn() }));
vi.mock("../../_data/loaders", () => loaders);
vi.mock("../../_data/client", () => ({ approveProposal: vi.fn(), rejectProposal: vi.fn(), fetchProposal: vi.fn() }));

import ProposalPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  loaders.getCadres.mockResolvedValue(ok([cadre]));
  loaders.getPost.mockResolvedValue(ok(post));
  loaders.getProposal.mockResolvedValue(ok(proposal));
});
const run = async () => render(await ProposalPage({ params: Promise.resolve({ id: PROPOSAL_ID }) }));

describe("Proposal page", () => {
  it("renders the proposal and the decision buttons (viewer is not the proposer)", async () => {
    await run();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("shows not-found for a missing proposal", async () => {
    loaders.getProposal.mockResolvedValue(ok(null));
    await run();
    expect(screen.getByText("Proposal not found")).toBeInTheDocument();
  });

  it("shows a load error, not not-found, when the read fails", async () => {
    loaders.getProposal.mockResolvedValue(fail(null));
    await run();
    expect(screen.queryByText("Proposal not found")).not.toBeInTheDocument();
    expect(screen.getByText(/couldn.t load/i)).toBeInTheDocument();
  });
});
