import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
import { NewGoalForm } from "./NewGoalForm";

const fetchMock = vi.fn();
const renderIt = () => render(<NextIntlClientProvider locale="en" messages={enMessages}><NewGoalForm /></NextIntlClientProvider>);

describe("NewGoalForm", () => {
  beforeEach(() => { fetchMock.mockReset(); refresh.mockReset(); vi.stubGlobal("fetch", fetchMock); });

  it("rejects a too-short title without POSTing", async () => {
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: "New goal" }));
    fireEvent.change(screen.getByLabelText(/Goal title/), { target: { value: "ab" } });
    fireEvent.click(screen.getByRole("button", { name: "Create goal" }));
    expect(await screen.findByText(/3 to 200 characters/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POSTs to /v1/hrms/goals and refreshes", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 201 }));
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: "New goal" }));
    fireEvent.change(screen.getByLabelText(/Goal title/), { target: { value: "Ship Q1 roadmap" } });
    fireEvent.change(screen.getByLabelText(/Category/), { target: { value: "team" } });
    fireEvent.click(screen.getByRole("button", { name: "Create goal" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/proxy/v1/hrms/goals");
    expect(JSON.parse(init.body)).toEqual({ title: "Ship Q1 roadmap", category: "team" });
    expect(await screen.findByText("Goal created.")).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it("shows an error and keeps the form on failure", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 500 }));
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: "New goal" }));
    fireEvent.change(screen.getByLabelText(/Goal title/), { target: { value: "Valid title" } });
    fireEvent.click(screen.getByRole("button", { name: "Create goal" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be created/);
  });
});
