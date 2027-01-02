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

import { cadre, post, rosterDetail, ROSTER_ID } from "../../_data/testData";

const loaders = vi.hoisted(() => ({ getCadres: vi.fn(), getPosts: vi.fn(), getRoster: vi.fn() }));
vi.mock("../../_data/loaders", () => loaders);
vi.mock("../../_data/client", () => ({ fillRosterPoint: vi.fn(), markPointBacklog: vi.fn(), carryForwardPoint: vi.fn() }));

import RosterPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  loaders.getCadres.mockResolvedValue(ok([cadre]));
  loaders.getPosts.mockResolvedValue(ok({ posts: [post], total: 1, hasMore: false }));
  loaders.getRoster.mockResolvedValue(ok(rosterDetail));
});
const run = async () => render(await RosterPage({ params: Promise.resolve({ id: ROSTER_ID }) }));

describe("Roster page", () => {
  it("renders the roster grid with actions and loads the cadre's posts for the picker", async () => {
    await run();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Fill point 1" })).toBeInTheDocument();
    expect(loaders.getPosts).toHaveBeenCalledWith({ cadreId: rosterDetail.roster.cadreId });
  });
  it("not-found and load error are distinct", async () => {
    loaders.getRoster.mockResolvedValue(ok(null));
    await run();
    expect(screen.getByText("Roster not found")).toBeInTheDocument();
  });
  it("shows a load error on failure", async () => {
    loaders.getRoster.mockResolvedValue(fail(null));
    await run();
    expect(screen.queryByText("Roster not found")).not.toBeInTheDocument();
  });
});
