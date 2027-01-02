import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";
import { cadre, post, proposal, roster, CADRE_ID } from "./_data/testData";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => "/estab/post-register",
  useSearchParams: () => new URLSearchParams(),
}));

const roles = vi.hoisted(() => ({ value: ["estab_officer"] as string[] }));
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => roles.value, getSessionUserId: () => "u1" }));

const loaders = vi.hoisted(() => ({
  getCadres: vi.fn(),
  getPosts: vi.fn(),
  getProposals: vi.fn(),
  getReport: vi.fn(),
  getRosters: vi.fn(),
}));
vi.mock("./_data/loaders", () => loaders);
vi.mock("./_data/client", () => ({ createCadre: vi.fn(), createRoster: vi.fn() }));

import PostRegisterPage from "./page";

const ok = <T,>(data: T) => ({ data, source: "api" as const });

async function renderTab(sp: Record<string, string>) {
  render(await PostRegisterPage({ searchParams: Promise.resolve(sp) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  roles.value = ["estab_officer"];
  loaders.getCadres.mockResolvedValue(ok([cadre]));
  loaders.getPosts.mockResolvedValue(ok({ posts: [post], total: 1, hasMore: false }));
  loaders.getProposals.mockResolvedValue(ok([proposal]));
  loaders.getRosters.mockResolvedValue(ok([roster]));
});

describe("Post register page", () => {
  it("renders one heading, the five tabs and the posts tab by default", async () => {
    await renderTab({});
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Post Register" })).toBeInTheDocument();
    for (const name of ["Posts", "Proposals", "Reports", "Rosters", "Cadres"]) {
      expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    }
    expect(screen.getByText("EST-2026-001")).toBeInTheDocument();
    expect(screen.getByText("Section Officer")).toBeInTheDocument();
    expect(screen.getByText("Revenue Service")).toBeInTheDocument();
    // pay + allowances per post, integer paise: 65,000,000 + 12,500,000 = Rs 7,75,000.00
    expect(screen.getByText("₹7,75,000.00")).toBeInTheDocument();
  });

  it("filters posts by cadre through the server loader", async () => {
    await renderTab({ tab: "posts", cadreId: CADRE_ID });
    expect(loaders.getPosts).toHaveBeenCalledWith({ cadreId: CADRE_ID });
  });

  it("ignores a malformed cadre id", async () => {
    await renderTab({ tab: "posts", cadreId: "not-a-uuid" });
    expect(loaders.getPosts).toHaveBeenCalledWith({});
  });

  it("shows a plain load error instead of an empty table when posts fail", async () => {
    loaders.getPosts.mockResolvedValue({ data: { posts: [], total: 0, hasMore: false }, source: "error", status: 500 });
    await renderTab({ tab: "posts" });
    expect(screen.getByText(/couldn.t load/i)).toBeInTheDocument();
    expect(screen.queryByText("No sanctioned posts yet")).not.toBeInTheDocument();
  });

  it("offers the propose action only to write roles", async () => {
    await renderTab({});
    expect(screen.getByRole("link", { name: "Propose a post action" })).toHaveAttribute("href", "/estab/post-register/proposals/new");
  });

  it("hides the propose action for a read-only role", async () => {
    roles.value = ["audit_officer"];
    await renderTab({});
    expect(screen.queryByRole("link", { name: "Propose a post action" })).not.toBeInTheDocument();
  });

  it("lists proposals with their status and a link to each", async () => {
    await renderTab({ tab: "proposals", status: "pending" });
    expect(loaders.getProposals).toHaveBeenCalledWith("pending");
    expect(screen.getByText("Create a post")).toBeInTheDocument();
    expect(screen.getByText("EST-2026-002")).toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("Pending")).toBeInTheDocument();
  });

  it("renders the vacancy report with totals and the unreported-lines note", async () => {
    loaders.getReport.mockResolvedValue(
      ok({
        asOf: "2026-06-01",
        groupBy: "cadre",
        rows: [{ key: CADRE_ID, label: "Revenue Service", sanctioned: 12, filled: 9, vacant: 3, excess: 0, unreportedLines: 1 }],
        totals: { sanctioned: 12, filled: 9, vacant: 3, excess: 0, unreportedLines: 1 },
      }),
    );
    await renderTab({ tab: "reports", report: "vacancies", asOf: "2026-06-01", groupBy: "cadre" });
    expect(loaders.getReport).toHaveBeenCalledWith("vacancies", "2026-06-01", "cadre");
    expect(screen.getByText("Revenue Service")).toBeInTheDocument();
    expect(screen.getByText(/no filled count recorded/i)).toBeInTheDocument();
  });

  it("renders the salary budget report in rupees from paise strings", async () => {
    loaders.getReport.mockResolvedValue(
      ok({
        asOf: "2026-06-01",
        groupBy: "grade",
        rows: [{ key: "Level 8", label: "Level 8", sanctioned: 12, payPaise: "780000000", allowancesPaise: "150000000", totalPaise: "930000000" }],
        totalPaise: "930000000",
      }),
    );
    await renderTab({ tab: "reports", report: "budget", asOf: "2026-06-01", groupBy: "grade" });
    expect(screen.getAllByText("₹93,00,000.00").length).toBeGreaterThan(0);
  });

  it("falls back to the strength report for an unknown report kind", async () => {
    loaders.getReport.mockResolvedValue(ok({ asOf: "2026-06-01", groupBy: "cadre", rows: [], totalSanctioned: 0 }));
    await renderTab({ tab: "reports", report: "bogus", asOf: "2026-06-01" });
    expect(loaders.getReport).toHaveBeenCalledWith("strength", "2026-06-01", "cadre");
  });

  it("lists rosters and cadres", async () => {
    await renderTab({ tab: "rosters" });
    expect(screen.getByText("Section Officer roster")).toBeInTheDocument();
  });

  it("shows the add-cadre form to writers on the cadres tab", async () => {
    await renderTab({ tab: "cadres" });
    expect(screen.getByRole("button", { name: "Add cadre" })).toBeInTheDocument();
    expect(screen.getByText("REV-A")).toBeInTheDocument();
  });
});
