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

import { cadre, post } from "../../_data/testData";

const loaders = vi.hoisted(() => ({ getCadres: vi.fn(), getPosts: vi.fn() }));
vi.mock("../../_data/loaders", () => loaders);
vi.mock("../../_data/client", () => ({ proposePostAction: vi.fn() }));

import NewProposalPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  roles.value = ["estab_officer"];
  loaders.getCadres.mockResolvedValue(ok([cadre]));
  loaders.getPosts.mockResolvedValue(ok({ posts: [post], total: 1, hasMore: false }));
});

describe("New proposal page", () => {
  it("renders the form under one heading", async () => {
    render(await NewProposalPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Submit proposal" })).toBeInTheDocument();
  });

  it("preselects the action and target from the query", async () => {
    render(await NewProposalPage({ searchParams: Promise.resolve({ actionType: "abolish", targetPostId: post.id }) }));
    expect((screen.getByLabelText(/Existing post/) as HTMLSelectElement).value).toBe(post.id);
  });

  it("denies a read-only role in plain language", async () => {
    roles.value = ["finance_officer"];
    render(await NewProposalPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByRole("button", { name: "Submit proposal" })).not.toBeInTheDocument();
  });

  it("shows a load error instead of a half-empty form", async () => {
    loaders.getCadres.mockResolvedValue(fail([]));
    render(await NewProposalPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByRole("button", { name: "Submit proposal" })).not.toBeInTheDocument();
  });
});
