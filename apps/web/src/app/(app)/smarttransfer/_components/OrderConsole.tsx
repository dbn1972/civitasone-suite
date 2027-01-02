"use client";

/**
 * Order approval console (maker-checker, authority-laddered).
 *  - Approve / reject / publish / cancel need the authority level the order's movement requires
 *    (appointing authority < cadre controlling authority < state government).
 *  - The approver may not be the order's maker, the person who raised the request, or the employee being moved:
 *    Approve and Reject are disabled when the signed-in user is one of them.
 * Both are display hints; the service re-checks authority on the route and segregation of duties in the consumer.
 */
import { useState } from "react";
import { Button, ConfirmDialog } from "@/app/_components/ds";
import { approveOrder, cancelOrder, publishOrder, rejectOrder } from "../_data/client";
import { useStCommand } from "../_data/useStCommand";
import { AUTHORITY_LABEL, canActOnOrder } from "../_roles";
import { CommandNotice } from "./CommandNotice";
import { ReasonDialog } from "./ReasonDialog";

export type OrderConsoleOrder = {
  id: string;
  status: string;
  requiredAuthority: string | null;
  makerId: string | null;
  employeeId: string;
  requestCreatedBy: string | null;
};

type Dialog = "approve" | "reject" | "publish" | "cancel" | null;

export function OrderConsole({ order, roles, currentUserId }: { order: OrderConsoleOrder; roles: string[]; currentUserId: string | null }) {
  const cmd = useStCommand();
  const [dialog, setDialog] = useState<Dialog>(null);

  const level = order.requiredAuthority;
  const levelLabel = AUTHORITY_LABEL[level ?? "appointing_authority"] ?? "the required authority";
  const hasAuthority = canActOnOrder(roles, level);
  const isSelf =
    !!currentUserId && (currentUserId === order.makerId || currentUserId === order.requestCreatedBy || currentUserId === order.employeeId);

  const drafted = order.status === "drafted";
  const approved = order.status === "approved";
  const cancellable = drafted || approved || order.status === "issued";

  const close = () => setDialog(null);
  const run = (fn: () => ReturnType<typeof approveOrder>) => {
    close();
    void cmd.submit(fn);
  };

  const decideBlocked = !hasAuthority || isSelf;
  const why = !hasAuthority
    ? `This movement needs ${levelLabel}. Your role can't approve, publish or cancel it.`
    : isSelf
      ? "You drafted this order, raised its request, or are the employee being moved, so a different officer must approve or reject it."
      : null;

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {drafted && (
          <>
            <Button variant="primary" disabled={cmd.isBusy || decideBlocked} onClick={() => setDialog("approve")}>
              Approve order
            </Button>
            <Button variant="danger" disabled={cmd.isBusy || decideBlocked} onClick={() => setDialog("reject")}>
              Reject order
            </Button>
          </>
        )}
        {approved && (
          <Button variant="primary" disabled={cmd.isBusy || !hasAuthority} onClick={() => setDialog("publish")}>
            Publish order
          </Button>
        )}
        {cancellable && (
          <Button variant="secondary" disabled={cmd.isBusy || !hasAuthority} onClick={() => setDialog("cancel")}>
            Cancel order
          </Button>
        )}
        {!drafted && !approved && !cancellable && <span style={{ fontSize: 13, color: "var(--ink2)" }}>No further action is available on this order.</span>}
      </div>
      {why && (drafted || approved || cancellable) && (
        <p role="note" style={{ fontSize: 12.5, color: "var(--ink2)", margin: 0 }}>
          {why}
        </p>
      )}
      <CommandNotice cmd={cmd} />

      <ConfirmDialog
        open={dialog === "approve"}
        title="Approve this transfer order?"
        description={`You are approving as ${levelLabel}. The order then waits to be published.`}
        confirmLabel="Approve"
        onCancel={close}
        onConfirm={() => run(() => approveOrder(order.id))}
      />
      <ConfirmDialog
        open={dialog === "publish"}
        title="Publish this transfer order?"
        description="Publishing issues the order to the employee and opens relieving and joining. This can't be undone, only cancelled."
        confirmLabel="Publish"
        onCancel={close}
        onConfirm={() => run(() => publishOrder(order.id))}
      />
      <ReasonDialog
        open={dialog === "reject"}
        title="Reject this transfer order?"
        description="The order is closed and the assignment returns for reconsideration."
        confirmLabel="Reject order"
        onClose={close}
        onConfirm={(reason) => run(() => rejectOrder(order.id, reason))}
      />
      <ReasonDialog
        open={dialog === "cancel"}
        title="Cancel this transfer order?"
        description="The order is withdrawn and any pending relieving or joining is cancelled."
        confirmLabel="Cancel order"
        onClose={close}
        onConfirm={(reason) => run(() => cancelOrder(order.id, reason))}
      />
    </div>
  );
}
