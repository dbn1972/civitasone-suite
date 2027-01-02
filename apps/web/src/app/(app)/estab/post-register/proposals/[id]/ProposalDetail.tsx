"use client";

import { useEffect, useState } from "react";
import { AcceptedNotice, Alert, Button, Card, ConfirmDialog, DetailList, StatusPill } from "@/app/_components/ds";
import { formatIndianDate, formatIndianDateTime, formatMoney } from "@/lib/formatters";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { approveProposal, fetchProposal, rejectProposal } from "../../_data/client";
import { ACTION_LABEL, humanizeToken, type ActionType, type Cadre, type Post, type Proposal } from "../../_data/types";
import { canDecideProposal } from "../../_roles";

function str(v: unknown): string {
  return typeof v === "string" || typeof v === "number" ? String(v) : "";
}

export function ProposalDetail({
  proposal,
  targetPost,
  cadres,
  canWrite,
  currentUserId,
}: {
  proposal: Proposal;
  targetPost: Post | null;
  cadres: Cadre[];
  canWrite: boolean;
  currentUserId: string | null;
}) {
  const accepted = useAcceptedWrite<unknown, Proposal>({
    poll: () => fetchProposal(proposal.id),
    isDone: (p) => p.status !== "pending",
  });
  const [dialog, setDialog] = useState<"approve" | "reject" | null>(null);

  const isOwn = currentUserId !== null && currentUserId === proposal.proposedBy;
  const canDecide = canDecideProposal(canWrite, currentUserId, proposal);
  const pending = proposal.status === "pending";

  // Close the dialog once the write is received; keep it open (with the message) on a failure.
  useEffect(() => {
    if (dialog && ["pending", "accepted", "confirmed", "timed_out"].includes(accepted.phase)) setDialog(null);
  }, [accepted.phase, dialog]);

  const d = (proposal.payload?.details && typeof proposal.payload.details === "object" ? proposal.payload.details : proposal.payload) as Record<string, unknown>;
  const cadre = cadres.find((c) => c.id === d.cadreId);
  const money = (v: unknown) => (v === undefined || v === null || v === "" ? null : formatMoney(String(v)));

  function decide(kind: "approve" | "reject", reason?: string) {
    void accepted.run(() => (kind === "approve" ? approveProposal(proposal.id) : rejectProposal(proposal.id, (reason ?? "").trim())));
  }

  return (
    <>
      <Card title="Proposal" padding>
        <DetailList
          ariaLabel="Proposal details"
          items={[
            { label: "Action", value: ACTION_LABEL[proposal.actionType as ActionType] ?? humanizeToken(proposal.actionType) },
            { label: "Status", value: <StatusPill status={proposal.status} /> },
            { label: "Sanction order", value: proposal.sanctionOrderRef },
            { label: "Effective date", value: formatIndianDate(proposal.effectiveDate) },
            { label: "End date", value: d.effectiveTo ? formatIndianDate(str(d.effectiveTo)) : null },
            { label: "Proposed on", value: formatIndianDateTime(proposal.proposedAt) },
            { label: "Proposed by", value: isOwn ? "You" : "Another officer" },
            proposal.decidedAt ? { label: "Decided on", value: formatIndianDateTime(proposal.decidedAt) } : null,
            proposal.decidedBy ? { label: "Decided by", value: proposal.decidedBy === currentUserId ? "You" : "Another officer" } : null,
            proposal.decisionRemarks ? { label: "Remarks", value: proposal.decisionRemarks, wide: true } : null,
          ]}
        />
      </Card>

      <Card title="What changes" padding>
        <DetailList
          ariaLabel="Post details"
          items={[
            proposal.targetPostId
              ? {
                  label: "Existing post",
                  value: targetPost ? `${targetPost.postNumber} - ${targetPost.designation} (${targetPost.payLevel})` : "Post not available",
                }
              : null,
            { label: "Post number", value: str(d.postNumber) },
            { label: "Designation", value: str(d.designation) },
            { label: "Cadre", value: cadre ? `${cadre.name} (${cadre.code})` : null },
            { label: "Pay level", value: str(d.payLevel) },
            { label: "Organisation unit", value: str(d.orgUnit) },
            { label: "Office", value: str(d.office) },
            { label: "Posts sanctioned", value: str(d.sanctionedCount) },
            { label: "Sanction order date", value: d.sanctionOrderDate ? formatIndianDate(str(d.sanctionOrderDate)) : null },
            { label: "Annual pay per post", value: money(d.annualPayPaise) },
            { label: "Annual allowances per post", value: money(d.annualAllowancesPaise) },
            { label: "Cost basis", value: str(d.costBasis), wide: true },
          ]}
        />
      </Card>

      {pending && (
        <Card title="Decision" padding>
          {isOwn ? (
            <Alert variant="info">You proposed this change, so a different officer must approve or reject it.</Alert>
          ) : !canWrite ? (
            <Alert variant="info">Only establishment officers can decide a proposal.</Alert>
          ) : null}
          <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            <Button onClick={() => setDialog("approve")} disabled={!canDecide || accepted.isBusy}>
              Approve
            </Button>
            <Button variant="danger" onClick={() => setDialog("reject")} disabled={!canDecide || accepted.isBusy}>
              Reject
            </Button>
          </div>
        </Card>
      )}
      <AcceptedNotice
        {...accepted.noticeProps}
        message="Your decision was received. The register updates once it is applied."
      />

      <ConfirmDialog
        open={dialog === "approve"}
        title="Approve this proposal?"
        description="Approving applies the change to the post register from the effective date. This cannot be undone."
        confirmLabel="Approve"
        busy={accepted.isBusy}
        {...(accepted.error ? { errorMessage: accepted.error } : {})}
        onConfirm={() => decide("approve")}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "reject"}
        title="Reject this proposal?"
        description="Explain why it is being rejected. The proposer will see your remarks."
        confirmLabel="Reject"
        danger
        requireReason
        reasonLabel="Remarks"
        minReasonLength={3}
        maxReasonLength={1000}
        busy={accepted.isBusy}
        {...(accepted.error ? { errorMessage: accepted.error } : {})}
        onConfirm={(reason) => decide("reject", reason)}
        onCancel={() => setDialog(null)}
      />
    </>
  );
}
