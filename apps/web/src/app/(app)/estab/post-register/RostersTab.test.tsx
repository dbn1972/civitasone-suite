import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";
import { cadre, roster, CADRE_ID } from "./_data/testData";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const createRoster = vi.fn();
vi.mock("./_data/client", () => ({ createRoster: (...a: unknown[]) => createRoster(...a) }));

import { RostersTab, validateRoster } from "./RostersTab";

beforeEach(() => vi.clearAllMocks());

describe("RostersTab", () => {
  it("validates cadre and name", () => {
    expect(validateRoster("", "ab")).toEqual({ cadreId: expect.any(String), name: expect.any(String) });
    expect(validateRoster(CADRE_ID, "Roster A")).toEqual({});
  });

  it("lists rosters with model and cadre name", () => {
    render(<RostersTab rosters={[roster]} cadres={[cadre]} canWrite={false} />);
    expect(screen.getByText("Section Officer roster")).toBeInTheDocument();
    expect(screen.getByText("13-point roster")).toBeInTheDocument();
    expect(screen.getByText("Revenue Service")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create roster" })).not.toBeInTheDocument();
  });

  it("creates a roster and shows the accepted notice", async () => {
    createRoster.mockResolvedValue({ accepted: true });
    render(<RostersTab rosters={[]} cadres={[cadre]} canWrite />);
    fireEvent.change(screen.getByLabelText(/^Cadre/), { target: { value: CADRE_ID } });
    fireEvent.change(screen.getByLabelText(/Roster name/), { target: { value: "Clerks 2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Create roster" }));
    await waitFor(() => expect(createRoster).toHaveBeenCalledWith({ cadreId: CADRE_ID, name: "Clerks 2026", model: "100_point" }));
    expect(await screen.findByText(/received/i)).toBeInTheDocument();
  });
});
