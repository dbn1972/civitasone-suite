import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";
import { cadre } from "./_data/testData";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const createCadre = vi.fn();
vi.mock("./_data/client", () => ({ createCadre: (...a: unknown[]) => createCadre(...a) }));

import { CadresTab, validateCadre } from "./CadresTab";

beforeEach(() => vi.clearAllMocks());

describe("validateCadre", () => {
  it("mirrors the backend 2-32 code and 2+ name rules", () => {
    expect(validateCadre("A", "x")).toEqual({ code: expect.any(String), name: expect.any(String) });
    expect(validateCadre("AB", "Ab")).toEqual({});
    expect(validateCadre("x".repeat(33), "Ab").code).toBeDefined();
  });
});

describe("CadresTab", () => {
  it("blocks submit with plain inline errors", () => {
    render(<CadresTab cadres={[]} canWrite />);
    fireEvent.click(screen.getByRole("button", { name: "Add cadre" }));
    expect(createCadre).not.toHaveBeenCalled();
    expect(screen.getByText(/2 to 32 characters/)).toBeInTheDocument();
  });

  it("posts the cadre and shows the accepted notice (202, not fake success)", async () => {
    createCadre.mockResolvedValue({ accepted: true });
    render(<CadresTab cadres={[cadre]} canWrite />);
    fireEvent.change(screen.getByLabelText(/Cadre code/), { target: { value: "IAS-UP" } });
    fireEvent.change(screen.getByLabelText(/Cadre name/), { target: { value: "Indian Admin Service" } });
    fireEvent.click(screen.getByRole("button", { name: "Add cadre" }));
    await waitFor(() => expect(createCadre).toHaveBeenCalledWith({ code: "IAS-UP", name: "Indian Admin Service", serviceGroup: "Group A" }));
    expect(await screen.findByText(/received/i)).toBeInTheDocument();
  });

  it("surfaces a plain-language failure, never raw text", async () => {
    createCadre.mockRejectedValue(new Error("A cadre with this code already exists. Use a different code."));
    render(<CadresTab cadres={[]} canWrite />);
    fireEvent.change(screen.getByLabelText(/Cadre code/), { target: { value: "IAS-UP" } });
    fireEvent.change(screen.getByLabelText(/Cadre name/), { target: { value: "Indian Admin Service" } });
    fireEvent.click(screen.getByRole("button", { name: "Add cadre" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("hides the form from read-only roles", () => {
    render(<CadresTab cadres={[cadre]} canWrite={false} />);
    expect(screen.queryByRole("button", { name: "Add cadre" })).not.toBeInTheDocument();
    expect(screen.getByText("Revenue Service")).toBeInTheDocument();
  });
});
