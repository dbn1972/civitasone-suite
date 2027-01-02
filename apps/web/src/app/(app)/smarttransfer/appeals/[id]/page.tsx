import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, DetailList, PageHeader, StatusPill } from "@/app/_components/ds";
import { formatShortId } from "@/lib/formatters";
import { getSessionRoles, getSessionUserId } from "@/lib/auth/roleGuard";
import { AppealDecide } from "../../_components/AppealDecide";
import { StDetailError } from "../../_components/StDetailError";
import { fmtDateTime, humanize } from "../../_data/format";
import { stOne } from "../../_data/loaders";
import type { Appeal, TransferOrder, TransferRequest } from "../../_data/types";

export const dynamic = "force-dynamic";

export default async function AppealDetailPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const res = await stOne<Appeal>("appeals", id);
  if (res.status === 404) notFound();
  if (res.source === "error" || !res.data) {
    return <StDetailError title="Appeal" area="appeal" result={res} back="/smarttransfer/appeals" backLabel="Appeals" />;
  }
  const a = res.data;
  const order = await stOne<TransferOrder>("orders", a.orderId);
  const o = order.data;
  const req = o?.requestId ? await stOne<TransferRequest>("requests", o.requestId) : null;
  const userId = getSessionUserId();
  const isSelf = !!userId && (userId === o?.makerId || userId === req?.data?.createdBy || userId === a.employeeId);

  return (
    <>
      <PageHeader title={`Appeal ${formatShortId(a.id)}`} subtitle="An appeal against a transfer order." back="/smarttransfer/appeals" backLabel="Appeals" />
      <Card title="Appeal" padding>
        <DetailList
          ariaLabel="Appeal details"
          items={[
            { label: "Status", value: <StatusPill status={a.status} /> },
            { label: "Employee", value: formatShortId(a.employeeId), mono: true },
            { label: "Ground", value: a.groundCode ?? "" },
            { label: "Filed", value: fmtDateTime(a.createdAt) },
            { label: "Statement", value: a.statement ?? "", wide: true },
            { label: "Outcome", value: a.outcome ? humanize(a.outcome) : "Awaiting decision" },
            { label: "Decision reason", value: a.reasonCode ?? "" },
            { label: "Decided on", value: fmtDateTime(a.decidedAt) },
          ]}
        />
        <p style={{ fontSize: 13, margin: "10px 0 0" }}>
          <Link href={`/smarttransfer/orders/${a.orderId}`}>View the order under appeal</Link>
          {a.resultingOrderId && (
            <>
              {" · "}
              <Link href={`/smarttransfer/orders/${a.resultingOrderId}`}>View the replacement order</Link>
            </>
          )}
        </p>
      </Card>
      <Card title="Decision" padding>
        <AppealDecide appealId={a.id} status={a.status} requiredAuthority={o?.requiredAuthority ?? null} roles={getSessionRoles()} isSelf={isSelf} />
      </Card>
    </>
  );
}
