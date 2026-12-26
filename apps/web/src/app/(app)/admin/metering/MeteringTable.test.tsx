import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MeteringTable } from "./MeteringTable";
import { meteringStats, meterStatusTone, toMeterRows } from "./meteringStats";
import { useSeededResource } from "@/lib/sync/resource";

vi.mock("@/lib/sync/resource", () => ({ useSeededResource: vi.fn() }));

const m = (status: string, tenant = status) => ({ tenant, apiCalls: 10, storage: "1 GB", users: 3, billingPeriod: "2026-09", amountMinor: "250050", status });
function seeded(data: Record<string, unknown>[], provenance: "live" | "cached" | "error-no-data") {
  vi.mocked(useSeededResource).mockReturnValue({ data, fromCache: provenance === "cached", offline: false, cachedAt: null, provenance } as never);
}

describe("meteringStats / tones (GAP-ADMIN-METERING-05/-06)", () => {
  it("a draft row is not Pending; unknown statuses surface as Other", () => {
    expect(meteringStats(toMeterRows([m("billed"), m("overdue"), m("pending"), m("draft"), m("weird")]))).toEqual({ total: 5, billed: 1, overdue: 1, pending: 1, other: 2 });
  });
  it("'billed' is a good tone", () => expect(meterStatusTone("billed")).toBe("good"));
});

describe("tenant label", () => {
  it("shows the resolved tenant name (id as tooltip), falling back to the id", () => {
    const [a, b] = toMeterRows([{ ...m("billed", "uuid-1"), tenantName: "Ministry of Test Affairs" }, m("billed", "uuid-2")]);
    expect(a).toMatchObject({ tenant: "uuid-1", tenantName: "Ministry of Test Affairs" });
    expect(b!.tenantName).toBe("uuid-2");
  });
  it("renders the name, not the raw id", () => {
    seeded([{ ...m("billed", "uuid-1"), tenantName: "Ministry of Test Affairs" }], "live");
    render(<MeteringTable meters={[]} />);
    expect(screen.getByText("Ministry of Test Affairs")).toHaveAttribute("title", "uuid-1");
    expect(screen.queryByText("uuid-1")).not.toBeInTheDocument();
  });
});

describe("MeteringTable (GAP-ADMIN-METERING-03/-04)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("cached provenance with empty server rows: Metered Tenants equals the table row count", () => {
    seeded([m("billed", "t1"), m("pending", "t2")], "cached");
    render(<MeteringTable meters={[]} />);
    expect(screen.getByText("Billing periods").parentElement).toHaveTextContent("2");
    expect(screen.getAllByRole("row")).toHaveLength(3); // header + 2
  });

  it("error-no-data: dashes + retry, no 'No metering data'", () => {
    seeded([], "error-no-data");
    render(<MeteringTable meters={[]} source="error" errorStatus={500} />);
    expect(screen.getByText("Billing periods").parentElement).toHaveTextContent("—");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("No metering data")).not.toBeInTheDocument();
  });

  it("live empty shows 0", () => {
    seeded([], "live");
    render(<MeteringTable meters={[]} />);
    expect(screen.getByText("Billing periods").parentElement).toHaveTextContent("0");
  });
});

// GAP-ADMIN-METERING-02
describe("MeteringTable amount (GAP-ADMIN-METERING-02)", () => {
  it("renders integer paise as rupees with lakh grouping, never x100", () => {
    seeded([{ ...m("billed", "t1"), amountMinor: "250050" }, { ...m("pending", "t2"), amountMinor: "1234567890" }], "live");
    render(<MeteringTable meters={[]} />);
    expect(screen.getByRole("columnheader", { name: /Amount/ })).toBeInTheDocument();
    expect(screen.getByText("₹2,500.50")).toBeInTheDocument();
    expect(screen.getByText("₹1,23,45,678.90")).toBeInTheDocument();
    expect(screen.queryByText("250050")).not.toBeInTheDocument();
  });
});
