import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { cadre, post } from "../../_data/testData";

const recordFilled = vi.fn();
const setCost = vi.fn();
const fetchPost = vi.fn();
vi.mock("../../_data/client", () => ({
  recordFilledCount: (...a: unknown[]) => recordFilled(...a),
  setPostCost: (...a: unknown[]) => setCost(...a),
  fetchPost: (...a: unknown[]) => fetchPost(...a),
}));

import { PostDetail, validateFilledCount } from "./PostDetail";

beforeEach(() => vi.clearAllMocks());

describe("PostDetail", () => {
  it("shows the post with money in rupees and the per-post cost total", () => {
    render(<PostDetail post={post} cadre={cadre} canWrite />);
    expect(screen.getByText("₹6,50,000.00")).toBeInTheDocument();
    expect(screen.getByText("₹1,25,000.00")).toBeInTheDocument();
    expect(screen.getByText("₹7,75,000.00")).toBeInTheDocument();
    expect(screen.getByText("Revenue Service (REV-A)")).toBeInTheDocument();
  });

  it("hides the write forms from read-only roles", () => {
    render(<PostDetail post={post} cadre={cadre} canWrite={false} />);
    expect(screen.queryByRole("button", { name: "Record count" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save cost" })).not.toBeInTheDocument();
  });

  it("hides the cost form and change links for a post that is no longer active", () => {
    render(<PostDetail post={{ ...post, status: "abolished" }} cadre={cadre} canWrite />);
    expect(screen.queryByRole("button", { name: "Save cost" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Propose to abolish/ })).not.toBeInTheDocument();
  });

  it("links to a prefilled proposal for each change", () => {
    render(<PostDetail post={post} cadre={cadre} canWrite />);
    expect(screen.getByRole("link", { name: "Propose to upgrade" })).toHaveAttribute("href", `/estab/post-register/proposals/new?targetPostId=${post.id}&actionType=upgrade`);
  });

  it("validates the filled count", () => {
    expect(validateFilledCount("2026-01-01", "-1").filledCount).toBeDefined();
    expect(validateFilledCount("2026-01-01", "3")).toEqual({});
    expect(validateFilledCount("", "3").asOfDate).toBeDefined();
  });

  it("records a filled count", async () => {
    recordFilled.mockResolvedValue({ accepted: true });
    render(<PostDetail post={post} cadre={cadre} canWrite />);
    fireEvent.change(screen.getByLabelText(/Posts filled/), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Record count" }));
    await waitFor(() => expect(recordFilled).toHaveBeenCalledWith(post.id, expect.objectContaining({ filledCount: 9, source: "manual" })));
  });

  it("saves cost as integer paise", async () => {
    setCost.mockResolvedValue({ accepted: true });
    fetchPost.mockResolvedValue(post);
    render(<PostDetail post={post} cadre={cadre} canWrite />);
    fireEvent.change(screen.getByLabelText(/Annual pay per post/), { target: { value: "7,00,000.25" } });
    fireEvent.change(screen.getByLabelText(/Annual allowances per post/), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save cost" }));
    await waitFor(() => expect(setCost).toHaveBeenCalledWith(post.id, { annualPayPaise: 70000025, annualAllowancesPaise: 0, costBasis: "7th CPC mid-point" }));
  });

  it("rejects a malformed amount without calling the service", () => {
    render(<PostDetail post={post} cadre={cadre} canWrite />);
    fireEvent.change(screen.getByLabelText(/Annual pay per post/), { target: { value: "12.345" } });
    fireEvent.click(screen.getByRole("button", { name: "Save cost" }));
    expect(setCost).not.toHaveBeenCalled();
    expect(screen.getByText(/up to two decimals/i)).toBeInTheDocument();
  });
});
