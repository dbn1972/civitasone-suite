"use client";

import { useRouter } from "next/navigation";
import { Card, DataTable, Field, Select, StatusPill } from "@/app/_components/ds";
import { formatIndianDate } from "@/lib/formatters";
import { registerHref } from "./_data/nav";
import { ACTION_LABEL, humanizeToken, PROPOSAL_STATUSES, type ActionType, type Proposal } from "./_data/types";

type ProposalRow = Proposal & Record<string, unknown>;

/** The post number a proposal concerns: the new/revised line's number, else "existing post". */
export function proposalPostNumber(p: Proposal): string {
  const n = p.payload?.postNumber;
  return typeof n === "string" && n ? n : "Existing post";
}

export function ProposalsTab({ proposals, status }: { proposals: Proposal[]; status: string }) {
  const router = useRouter();
  return (
    <Card title={`Proposals (${proposals.length})`} padding>
      <p style={{ fontSize: 12.5, color: "var(--ink2)", margin: "0 0 10px" }}>
        Every change to the register is proposed by one officer and decided by a <strong>different</strong> officer.
      </p>
      <div style={{ maxWidth: 260, marginBottom: 12 }}>
        <Field label="Status">
          <Select
            value={status}
            onChange={(e) => router.push(registerHref({ tab: "proposals", status: e.target.value || undefined }))}
          >
            <option value="">All proposals</option>
            {PROPOSAL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanizeToken(s)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <DataTable<ProposalRow>
        caption="Post proposals"
        rows={proposals as ProposalRow[]}
        rowHref={(r) => `/estab/post-register/proposals/${r.id}`}
        identifyingColumnKey="sanctionOrderRef"
        sortable
        pageSize={25}
        emptyIcon="📝"
        emptyTitle="No proposals"
        emptyMessage={status ? "No proposals have this status." : "Nothing has been proposed yet."}
        columns={[
          { key: "actionType", label: "Action", render: (r) => ACTION_LABEL[r.actionType as ActionType] ?? humanizeToken(String(r.actionType)) },
          { key: "sanctionOrderRef", label: "Sanction order" },
          { key: "payload", label: "Post", sortable: false, render: (r) => proposalPostNumber(r) },
          { key: "effectiveDate", label: "Effective", render: (r) => formatIndianDate(r.effectiveDate) },
          { key: "proposedAt", label: "Proposed on", render: (r) => formatIndianDate(r.proposedAt) },
          { key: "status", label: "Status", render: (r) => <StatusPill status={r.status} /> },
        ]}
      />
    </Card>
  );
}
