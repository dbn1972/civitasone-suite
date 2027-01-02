/**
 * Every SmartTransfer screen renders from mocked loaders: a populated state, a load-error state that is NOT the
 * empty state, and (for lists) a genuinely empty state.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const stList = vi.fn();
const stOne = vi.fn();
vi.mock("./_data/loaders", () => ({
  stList: (...a: unknown[]) => stList(...a),
  stOne: (...a: unknown[]) => stOne(...a),
}));
vi.mock("./_data/client", () => ({
  fetchPosts: async () => [],
  fetchCommandStatus: async () => null,
}));
vi.mock("@/app/_components/EmployeePicker", () => ({ EmployeePicker: () => <input aria-label="Employee picker" /> }));
vi.mock("@/lib/auth/roleGuard", () => ({
  getSessionRoles: () => ["smarttransfer_head"],
  getSessionUserId: () => "user-1",
  requireAnyRole: vi.fn(),
}));

import Hub from "./page";
import CyclesPage from "./cycles/page";
import CycleDetail from "./cycles/[id]/page";
import RequestsPage from "./requests/page";
import NewRequest from "./requests/new/page";
import RequestDetail from "./requests/[id]/page";
import OrdersPage from "./orders/page";
import OrderDetail from "./orders/[id]/page";
import RelievingPage from "./relieving/page";
import JoiningPage from "./joining/page";
import PreferencesPage from "./preferences/page";
import NewPreference from "./preferences/new/page";
import PreferenceDetail from "./preferences/[id]/page";
import DrawsPage from "./preferences/draws/page";
import RunsPage from "./runs/page";
import ScenariosPage from "./runs/scenarios/page";
import RunDetail from "./runs/[id]/page";
import AppealsPage from "./appeals/page";
import AppealDetail from "./appeals/[id]/page";

const U = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const base = (n: number, status: string) => ({ id: U(n), status, createdAt: "2027-01-05T10:00:00.000Z", createdBy: "maker-1", version: 1 });

const cycle = { ...base(1, "draft"), name: "General transfers 2027", movementTypeId: U(2), calendar: { opensAt: "2027-02-01T09:00:00.000Z", freezesAt: "2027-02-10T09:00:00.000Z", closesAt: "2027-02-20T09:00:00.000Z" } };
const request = { ...base(3, "submitted"), cycleId: U(1), employeeId: U(4), movementKind: "inter_cadre", initiation: "self", reasonCode: "spouse", requiredAuthority: "cadre_controlling_authority", details: { profile: { cadre: "Revenue", district: "Pune", currentPostSince: "2020-01-01T00:00:00.000Z", disciplinaryHold: false }, target: { cadre: "Finance" } }, eligibility: { eligible: false, reasons: ["TENURE_BELOW_MINIMUM"], asOf: "2027-01-06T00:00:00.000Z", rulesVersion: "1" } };
const order = { ...base(5, "drafted"), assignmentId: U(6), employeeId: U(4), orderNumber: "TRF-IC/2026-27/00001", requestId: U(3), postId: U(7), movementKind: "inter_cadre", requiredAuthority: "cadre_controlling_authority", effectiveDate: "2027-03-01", makerId: "maker-1", approvedBy: null, approvedAt: null, issuedAt: null, reasonCode: null };
const relieving = { ...base(8, "pending"), orderId: U(5), employeeId: U(4), sourceOfficeId: U(9), relievedOn: null, data: {} };
const joining = { ...base(9, "pending"), orderId: U(5), employeeId: U(4), destOfficeId: U(2), joinedOn: null, data: {} };
const preference = { ...base(2, "submitted"), cycleId: U(1), employeeId: U(4), counselling: null, items: [{ postId: U(7), rank: 1 }, { postId: U(8), rank: 2 }] };
const draw = { ...base(3, "completed"), cycleId: U(1), postId: U(7), vacancies: 2, seed: 7, winners: ["a"], candidates: ["a", "b", "c"], resultHash: "abcdef0123456789abcdef" };
const scenario = { ...base(4, "active"), cycleId: U(1), name: "Base scenario", params: { capacity: { [U(7)]: 2, [U(8)]: 1 } } };
const run = { ...base(6, "proposed"), cycleId: U(1), scenarioId: U(4), seed: 3, result: { outputHash: "deadbeefdeadbeef", score: 1, assigned: 5, unassigned: 1, solver: "cp" }, errorCode: null };
const assignment = { ...base(7, "proposed"), runId: U(6), employeeId: U(4), postId: U(7), requestId: U(3), rank: 1, source: "solver", overridden: false, overrideReason: null };
const appeal = { ...base(8, "submitted"), orderId: U(5), employeeId: U(4), groundCode: "health", statement: "Medical grounds.", outcome: null, reasonCode: null, decidedBy: null, decidedAt: null, modifiedPostId: null, resultingOrderId: null };

const ok = (data: unknown) => ({ data, source: "api" as const });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** stList returns by resource name; stOne by resource. */
function wire(lists: Record<string, unknown[]>, ones: Record<string, unknown>) {
  stList.mockImplementation(async (resource: string) => ok(lists[resource] ?? []));
  stOne.mockImplementation(async (resource: string) => ok(ones[resource] ?? null));
}

beforeEach(() => {
  stList.mockReset();
  stOne.mockReset();
  wire(
    { cycles: [cycle], requests: [request], orders: [order], relievings: [relieving], joinings: [joining], preferences: [preference], draws: [draw], scenarios: [scenario], runs: [run], assignments: [assignment], appeals: [appeal] },
    { cycles: cycle, requests: request, orders: order, preferences: preference, runs: run, appeals: appeal },
  );
});

describe("SmartTransfer screens render", () => {
  it("hub links to every area", () => {
    render(<Hub />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("SmartTransfer");
    for (const name of ["Transfer cycles", "Requests", "Preferences", "Draws", "Allocation runs", "Scenarios", "Transfer orders", "Relieving", "Joining", "Appeals"]) {
      expect(screen.getByRole("link", { name })).toBeInTheDocument();
    }
  });

  const lists: Array<[string, () => Promise<ReactElement>, string, string]> = [
    ["cycles", () => CyclesPage(), "General transfers 2027", "No transfer cycles yet"],
    ["requests", () => RequestsPage(), "Inter-cadre", "No transfer requests yet"],
    ["orders", () => OrdersPage(), "TRF-IC/2026-27/00001", "No transfer orders yet"],
    ["relieving", () => RelievingPage(), "Pending", "No relieving records yet"],
    ["joining", () => JoiningPage(), "Pending", "No joining records yet"],
    ["preferences", () => PreferencesPage(), "Not held", "No preferences yet"],
    ["draws", () => DrawsPage(), "abcdef012345", "No draws yet"],
    ["runs", () => RunsPage(), "Proposed", "No allocation runs yet"],
    ["scenarios", () => ScenariosPage(), "Base scenario", "No scenarios yet"],
    ["appeals", () => AppealsPage(), "health", "No appeals yet"],
  ];

  for (const [name, page, cell, emptyTitle] of lists) {
    it(`${name} list shows its rows`, async () => {
      render(await page());
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expect(screen.getAllByText(cell).length).toBeGreaterThan(0);
    });

    it(`${name} list distinguishes "couldn't load" from "nothing yet"`, async () => {
      stList.mockImplementation(async () => ({ data: [], source: "error", status: 500 }));
      const { unmount } = render(await page());
      expect(screen.queryByText(emptyTitle)).not.toBeInTheDocument();
      expect(screen.getAllByText(/couldn.t load/i).length).toBeGreaterThan(0);
      unmount();
      stList.mockImplementation(async () => ok([]));
      render(await page());
      expect(screen.getByText(emptyTitle)).toBeInTheDocument();
    });
  }

  it("cycle detail shows the calendar and the open action", async () => {
    render(await CycleDetail(params(U(1))));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("General transfers 2027");
    expect(screen.getByRole("button", { name: "Open cycle" })).toBeEnabled();
  });

  it("request detail shows eligibility reasons in words and the actions", async () => {
    render(await RequestDetail(params(U(3))));
    expect(screen.getByText(/tenure below minimum/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check eligibility" })).toBeEnabled();
  });

  it("new request and new preference pages render their forms", async () => {
    render(await NewRequest());
    expect(screen.getByRole("button", { name: "Create request" })).toBeInTheDocument();
    render(await NewPreference());
    expect(screen.getByRole("button", { name: "Submit preferences" })).toBeInTheDocument();
  });

  it("order detail offers approval to an authorised, different officer", async () => {
    render(await OrderDetail(params(U(5))));
    expect(screen.getByRole("button", { name: "Approve order" })).toBeEnabled();
    expect(screen.getByText("Cadre controlling authority")).toBeInTheDocument();
  });

  it("preference detail lists ranked posts and counselling", async () => {
    render(await PreferenceDetail(params(U(2))));
    expect(screen.getByRole("list", { name: "Posts in order of preference" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record counselling" })).toBeEnabled();
  });

  it("run detail shows the run and its assignments with actions", async () => {
    render(await RunDetail(params(U(6))));
    expect(screen.getByRole("button", { name: "Accept" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Generate order for an assignment" })).toBeInTheDocument();
  });

  it("appeal detail allows a rung above the approver to decide", async () => {
    render(await AppealDetail(params(U(8))));
    expect(screen.getByRole("button", { name: "Decide appeal" })).toBeEnabled();
  });

  it("appeal decide is disabled for the order approver, not for the request creator", async () => {
    wire({}, { appeals: appeal, orders: { ...order, approvedBy: "user-1" }, requests: request });
    const { unmount } = render(await AppealDetail(params(U(8))));
    expect(screen.getByRole("button", { name: "Decide appeal" })).toBeDisabled();
    unmount();
    wire({}, { appeals: appeal, orders: order, requests: { ...request, createdBy: "user-1" } });
    render(await AppealDetail(params(U(8))));
    expect(screen.getByRole("button", { name: "Decide appeal" })).toBeEnabled();
  });

  it("a detail page whose load failed shows the error state, not an empty record", async () => {
    stOne.mockImplementation(async () => ({ data: null, source: "error", status: 500 }));
    render(await CycleDetail(params(U(1))));
    expect(screen.getAllByText(/couldn.t load/i).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Open cycle" })).not.toBeInTheDocument();
  });
});
