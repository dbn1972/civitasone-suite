import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, DetailList, PageHeader, StatusPill } from "@/app/_components/ds";
import { formatShortId } from "@/lib/formatters";
import { getSessionRoles, getSessionUserId } from "@/lib/auth/roleGuard";
import { OrderConsole } from "../../_components/OrderConsole";
import { StDetailError } from "../../_components/StDetailError";
import { fmtDate, fmtDateTime, humanize, movementLabel } from "../../_data/format";
import { stOne } from "../../_data/loaders";
import type { TransferOrder, TransferRequest } from "../../_data/types";
import { AUTHORITY_LABEL } from "../../_roles";

export const dynamic = "force-dynamic";

export default async function OrderDetailPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const res = await stOne<TransferOrder>("orders", id);
  if (res.status === 404) notFound();
  if (res.source === "error" || !res.data) {
    return <StDetailError title="Transfer order" area="transfer order" result={res} back="/smarttransfer/orders" backLabel="Transfer orders" />;
  }
  const o = res.data;
  // The request's creator is the "requester" the approver must differ from; best effort (the service is the authority).
  const req = o.requestId ? await stOne<TransferRequest>("requests", o.requestId) : null;
  const roles = getSessionRoles();
  const userId = getSessionUserId();

  return (
    <>
      <PageHeader title={`Transfer order ${o.orderNumber ?? formatShortId(o.id)}`} subtitle={`${movementLabel(o.movementKind)} movement`} back="/smarttransfer/orders" backLabel="Transfer orders" />
      <Card title="Order" padding>
        <DetailList
          ariaLabel="Order details"
          items={[
            { label: "Status", value: <StatusPill status={o.status} /> },
            { label: "Order number", value: o.orderNumber ?? "", mono: true },
            { label: "Employee", value: formatShortId(o.employeeId), mono: true },
            { label: "Post", value: o.postId ? formatShortId(o.postId) : "", mono: true },
            { label: "Approving authority", value: o.requiredAuthority ? (AUTHORITY_LABEL[o.requiredAuthority] ?? humanize(o.requiredAuthority)) : "" },
            { label: "Effective date", value: fmtDate(o.effectiveDate) },
            { label: "Approved on", value: fmtDateTime(o.approvedAt) },
            { label: "Published on", value: fmtDateTime(o.issuedAt) },
            { label: "Reason", value: o.reasonCode ?? "" },
            { label: "Assignment", value: formatShortId(o.assignmentId), mono: true },
          ]}
        />
        {o.requestId && (
          <p style={{ fontSize: 13, margin: "10px 0 0" }}>
            <Link href={`/smarttransfer/requests/${o.requestId}`}>View the transfer request</Link>
          </p>
        )}
      </Card>
      <Card title="Approval" padding>
        <OrderConsole
          order={{
            id: o.id,
            status: o.status,
            requiredAuthority: o.requiredAuthority,
            makerId: o.makerId,
            employeeId: o.employeeId,
            requestCreatedBy: req?.data?.createdBy ?? null,
          }}
          roles={roles}
          currentUserId={userId}
        />
      </Card>
    </>
  );
}
