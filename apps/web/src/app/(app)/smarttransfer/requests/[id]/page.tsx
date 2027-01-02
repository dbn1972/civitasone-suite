import { notFound } from "next/navigation";
import { Card, DetailList, PageHeader, StatusPill } from "@/app/_components/ds";
import { formatShortId } from "@/lib/formatters";
import { RequestActions } from "../../_components/RequestActions";
import { StDetailError } from "../../_components/StDetailError";
import { fmtDate, fmtDateTime, humanize, movementLabel } from "../../_data/format";
import { stOne } from "../../_data/loaders";
import type { TransferRequest } from "../../_data/types";
import { AUTHORITY_LABEL } from "../../_roles";

export const dynamic = "force-dynamic";

export default async function RequestDetailPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const res = await stOne<TransferRequest>("requests", id);
  if (res.status === 404) notFound();
  if (res.source === "error" || !res.data) {
    return <StDetailError title="Transfer request" area="transfer request" result={res} back="/smarttransfer/requests" backLabel="Transfer requests" />;
  }
  const r = res.data;
  const d = r.details ?? {};
  const el = r.eligibility;
  return (
    <>
      <PageHeader title={`Transfer request ${formatShortId(r.id)}`} subtitle={`${movementLabel(r.movementKind)} movement`} back="/smarttransfer/requests" backLabel="Transfer requests" />
      <Card title="Request" padding>
        <DetailList
          ariaLabel="Request details"
          items={[
            { label: "Status", value: <StatusPill status={r.status} /> },
            { label: "Employee", value: formatShortId(r.employeeId), mono: true },
            { label: "Cycle", value: formatShortId(r.cycleId), mono: true },
            { label: "Raised by", value: humanize(r.initiation) },
            { label: "Reason", value: r.reasonCode ?? "" },
            { label: "Approving authority", value: r.requiredAuthority ? (AUTHORITY_LABEL[r.requiredAuthority] ?? humanize(r.requiredAuthority)) : "" },
            { label: "Raised on", value: fmtDateTime(r.createdAt) },
          ]}
        />
      </Card>
      <Card title="Current posting and target" padding>
        <DetailList
          ariaLabel="Posting details"
          items={[
            { label: "Cadre", value: d.profile?.cadre ?? "" },
            { label: "District", value: d.profile?.district ?? "" },
            { label: "Designation", value: d.profile?.designation ?? "" },
            { label: "In post since", value: fmtDate(d.profile?.currentPostSince) },
            { label: "Disciplinary hold", value: d.profile?.disciplinaryHold ? "Yes" : "No" },
            { label: "Target cadre", value: d.target?.cadre ?? "" },
            { label: "Target district", value: d.target?.district ?? "" },
            { label: "Borrowing organisation", value: d.target?.org ?? "" },
            { label: "Target post", value: d.target?.postId ? formatShortId(d.target.postId) : "", mono: true },
          ]}
        />
      </Card>
      <Card title="Eligibility" padding>
        {el ? (
          <>
            <p style={{ margin: "0 0 6px" }}>
              <StatusPill status={el.eligible ? "eligible" : "ineligible"} /> as of {fmtDateTime(el.asOf)}
            </p>
            {el.reasons.length > 0 && (
              <ul style={{ margin: 0, paddingInlineStart: 20, fontSize: 13 }}>
                {el.reasons.map((code) => (
                  <li key={code}>{humanize(code)}</li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink2)" }}>Not checked yet. Submit the request, then check eligibility.</p>
        )}
      </Card>
      <Card title="Actions" padding>
        <RequestActions requestId={r.id} status={r.status} />
      </Card>
    </>
  );
}
