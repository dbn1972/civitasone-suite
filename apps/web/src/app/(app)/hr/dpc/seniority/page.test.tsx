import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const h = vi.hoisted(() => ({ roles: ["hr_admin"] as string[] }));
vi.mock("@/lib/auth/roleGuard", () => ({ getSessionRoles: () => h.roles, getSessionUserId: () => "u1" }));
vi.mock("../cases/_data/loaders", () => ({
  getSeniorityLists: async () => ({ source: "api", data: [{ id: "l1", designationId: "d1", departmentId: null, asOf: "2026-04-01", versionNo: 2, status: "current", entryCount: 14, tieBreakRule: "Older in age ranks first" }] }),
  getDesignationOptions: async () => ({ source: "api", data: [{ id: "d1", name: "Section Officer", code: "SO" }] }),
  getDepartmentOptions: async () => ({ source: "api", data: [] }),
  nameMap: (o: Array<{ id: string; name: string }>) => Object.fromEntries(o.map((x) => [x.id, x.name])),
}));
vi.mock("../cases/_data/client", () => ({ generateCadreList: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import Page from "./page";

describe("seniority lists page", () => {
  beforeEach(() => {
    h.roles = ["hr_admin"];
  });
  it("lists versions by grade and offers generation to makers", async () => {
    const ui = await Page();
    render(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);
    expect(screen.getAllByText("Section Officer").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Generate list" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Section Officer/ })).toHaveAttribute("href", "/hr/dpc/seniority/l1");
  });
});
