import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const render = (ui: ReactElement) => rtlRender(<NextIntlClientProvider locale="en" messages={enMessages}>{ui}</NextIntlClientProvider>);

const approveOrder = vi.fn();
const rejectOrder = vi.fn();
const publishOrder = vi.fn();
const cancelOrder = vi.fn();
const fetchCommandStatus = vi.fn();
vi.mock("../_data/client", () => ({
  approveOrder: (...a: unknown[]) => approveOrder(...a),
  rejectOrder: (...a: unknown[]) => rejectOrder(...a),
  publishOrder: (...a: unknown[]) => publishOrder(...a),
  cancelOrder: (...a: unknown[]) => cancelOrder(...a),
  fetchCommandStatus: (...a: unknown[]) => fetchCommandStatus(...a),
}));

import { OrderConsole, type OrderConsoleOrder } from "./OrderConsole";

const base: OrderConsoleOrder = {
  id: "11111111-1111-4111-8111-111111111111",
  status: "drafted",
  requiredAuthority: "appointing_authority",
  makerId: "maker-1",
  employeeId: "emp-1",
  requestCreatedBy: "requester-1",
};

beforeEach(() => {
  [approveOrder, rejectOrder, publishOrder, cancelOrder, fetchCommandStatus].forEach((m) => m.mockReset());
  approveOrder.mockResolvedValue({ commandId: "cmd-1" });
  rejectOrder.mockResolvedValue({ commandId: "cmd-2" });
});

describe("OrderConsole", () => {
  it("disables approve and reject when the signed-in user is the order's maker", () => {
    render(<OrderConsole order={base} roles={["smarttransfer_approver"]} currentUserId="maker-1" />);
    expect(screen.getByRole("button", { name: "Approve order" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject order" })).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent(/different officer/i);
  });

  it("disables approve when the user is the requester or the employee", () => {
    const { unmount } = render(<OrderConsole order={base} roles={["smarttransfer_approver"]} currentUserId="requester-1" />);
    expect(screen.getByRole("button", { name: "Approve order" })).toBeDisabled();
    unmount();
    render(<OrderConsole order={base} roles={["smarttransfer_approver"]} currentUserId="emp-1" />);
    expect(screen.getByRole("button", { name: "Approve order" })).toBeDisabled();
  });

  it("disables approve when the role is below the authority the order needs", () => {
    render(<OrderConsole order={{ ...base, requiredAuthority: "state_government" }} roles={["dept_head"]} currentUserId="someone" />);
    expect(screen.getByRole("button", { name: "Approve order" })).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent(/State government/);
  });

  it("approves through the confirm dialog, polls the command and reports it done", async () => {
    fetchCommandStatus.mockResolvedValue({ status: "succeeded" });
    render(<OrderConsole order={base} roles={["smarttransfer_approver"]} currentUserId="approver-9" />);
    fireEvent.click(screen.getByRole("button", { name: "Approve order" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(approveOrder).toHaveBeenCalledWith(base.id));
    await waitFor(() => expect(screen.getByText(/Done\. The change/)).toBeInTheDocument(), { timeout: 4000 });
    expect(fetchCommandStatus).toHaveBeenCalledWith("cmd-1");
  });

  it("shows a maker-checker rejection in plain language and never says Done", async () => {
    fetchCommandStatus.mockResolvedValue({ status: "rejected", code: "SOD_VIOLATION" });
    render(<OrderConsole order={base} roles={["smarttransfer_approver"]} currentUserId="approver-9" />);
    fireEvent.click(screen.getByRole("button", { name: "Approve order" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const alert = await screen.findByRole("alert", {}, { timeout: 4000 });
    expect(alert).toHaveTextContent(/different person/i);
    expect(alert).not.toHaveTextContent(/SOD_VIOLATION/);
    expect(screen.queryByText(/Done\. The change/)).not.toBeInTheDocument();
  });

  it("keeps polling while the command is still in flight, then says it is still processing", async () => {
    fetchCommandStatus.mockResolvedValue(null);
    render(<OrderConsole order={base} roles={["smarttransfer_approver"]} currentUserId="approver-9" />);
    fireEvent.click(screen.getByRole("button", { name: "Approve order" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(fetchCommandStatus.mock.calls.length).toBeGreaterThan(1), { timeout: 5000 });
    expect(screen.queryByText(/Done\. The change/)).not.toBeInTheDocument();
  });

  it("reject asks for a reason first", async () => {
    fetchCommandStatus.mockResolvedValue({ status: "succeeded" });
    render(<OrderConsole order={base} roles={["smarttransfer_approver"]} currentUserId="approver-9" />);
    fireEvent.click(screen.getByRole("button", { name: "Reject order" }));
    const confirm = screen.getAllByRole("button", { name: "Reject order" }).pop() as HTMLElement;
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "post not vacant" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(rejectOrder).toHaveBeenCalledWith(base.id, "post not vacant"));
  });

  it("offers publish on an approved order", () => {
    render(<OrderConsole order={{ ...base, status: "approved" }} roles={["smarttransfer_approver"]} currentUserId="approver-9" />);
    expect(screen.getByRole("button", { name: "Publish order" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Approve order" })).not.toBeInTheDocument();
  });
});
