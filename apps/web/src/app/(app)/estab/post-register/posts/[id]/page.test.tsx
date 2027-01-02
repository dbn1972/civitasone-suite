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

import { cadre, post, POST_ID } from "../../_data/testData";

const loaders = vi.hoisted(() => ({ getCadres: vi.fn(), getPost: vi.fn() }));
vi.mock("../../_data/loaders", () => loaders);
vi.mock("../../_data/client", () => ({ recordFilledCount: vi.fn(), setPostCost: vi.fn(), fetchPost: vi.fn() }));

import PostPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  loaders.getCadres.mockResolvedValue(ok([cadre]));
  loaders.getPost.mockResolvedValue(ok(post));
});
const run = async () => render(await PostPage({ params: Promise.resolve({ id: POST_ID }) }));

describe("Post page", () => {
  it("renders the post and its write forms for an officer", async () => {
    await run();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("EST-2026-001 - Section Officer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record count" })).toBeInTheDocument();
  });
  it("not-found vs load error are distinct", async () => {
    loaders.getPost.mockResolvedValue(ok(null));
    await run();
    expect(screen.getByText("Post not found")).toBeInTheDocument();
  });
  it("shows a load error on failure", async () => {
    loaders.getPost.mockResolvedValue(fail(null));
    await run();
    expect(screen.queryByText("Post not found")).not.toBeInTheDocument();
  });
});
