import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const h = vi.hoisted(() => ({ roles: ["hr_officer"] as string[], cases: vi.fn(), desigs: vi.fn() }));
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => h.roles, getSessionUserId: () => "u1" }));
vi.mock("./_data/loaders", () => ({
  getDpcCases: (...a: unknown[]) => h.cases(...a),
  getDesignationOptions: () => h.desigs(),
  nameMap: (o: Array<{ id: string; name: string }>) => Object.fromEntries(o.map((x) => [x.id, x.name])),
}));

import Page from "./page";

async function renderPage(status?: string) {
  const ui = await Page({ searchParams: Promise.resolve(status ? { status } : {}) });
  return render(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);
}

describe("DPC cases list page", () => {
  beforeEach(() => {
    h.roles = ["hr_officer"];
    h.cases.mockReset();
    h.desigs.mockReset();
    h.desigs.mockResolvedValue({ data: [{ id: "f1", name: "Section Officer", code: null }, { id: "t1", name: "Under Secretary", code: null }], source: "api" });
  });
  it("shows cases with grade names and a link to each case", async () => {
    h.cases.mockResolvedValue({ source: "api", data: [{ id: "3f2b1c1e-aaaa-4bbb-8ccc-1234567890ab", vacancyYear: "2026-27", feederDesignationId: "f1", targetDesignationId: "t1", asOf: "2026-04-01", vacancies: 2, status: "screened" }] });
    await renderPage();
    expect(screen.getByText("Section Officer")).toBeInTheDocument();
    expect(screen.getByText("Under Secretary")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /2026-27/ })[0]).toHaveAttribute("href", "/hr/dpc/cases/3f2b1c1e-aaaa-4bbb-8ccc-1234567890ab");
    expect(screen.getByRole("link", { name: "Screen a new vacancy year" })).toBeInTheDocument();
  });
  it("passes the status filter to the loader", async () => {
    h.cases.mockResolvedValue({ source: "api", data: [] });
    await renderPage("held");
    expect(h.cases).toHaveBeenCalledWith("held");
  });
  it("denies an unrelated role", async () => {
    h.roles = ["employee"];
    await renderPage();
    expect(h.cases).not.toHaveBeenCalled();
  });
});
