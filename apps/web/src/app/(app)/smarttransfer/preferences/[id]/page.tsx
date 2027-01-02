import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, DetailList, PageHeader, StatusPill } from "@/app/_components/ds";
import { formatShortId } from "@/lib/formatters";
import { CounselForm } from "../../_components/PreferenceForms";
import { StDetailError } from "../../_components/StDetailError";
import { fmtDateTime, humanize } from "../../_data/format";
import { stOne } from "../../_data/loaders";
import type { Preference } from "../../_data/types";

export const dynamic = "force-dynamic";

export default async function PreferenceDetailPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const res = await stOne<Preference>("preferences", id);
  if (res.status === 404) notFound();
  if (res.source === "error" || !res.data) {
    return <StDetailError title="Post preferences" area="post preferences" result={res} back="/smarttransfer/preferences" backLabel="Post preferences" />;
  }
  const p = res.data;
  const items = [...(p.items ?? [])].sort((a, b) => a.rank - b.rank);
  return (
    <>
      <PageHeader title={`Post preferences ${formatShortId(p.id)}`} subtitle="The employee's ranked posts and counselling." back="/smarttransfer/preferences" backLabel="Post preferences" />
      <Card title="Summary" padding>
        <DetailList
          ariaLabel="Preference details"
          items={[
            { label: "Status", value: <StatusPill status={p.status} /> },
            { label: "Employee", value: formatShortId(p.employeeId), mono: true },
            { label: "Cycle", value: formatShortId(p.cycleId), mono: true },
            { label: "Submitted", value: fmtDateTime(p.createdAt) },
            { label: "Counselling", value: p.counselling ? `${humanize(p.counselling.outcome)} on ${fmtDateTime(p.counselling.sessionOn)}` : "Not held yet" },
            { label: "Counselling notes", value: p.counselling?.notes ?? "", wide: true },
          ]}
        />
      </Card>
      <Card title="Ranked posts" padding>
        {items.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink2)" }}>No posts are recorded on this list.</p>
        ) : (
          <ol aria-label="Posts in order of preference" style={{ margin: 0, paddingInlineStart: 20, fontSize: 13 }}>
            {items.map((i) => (
              <li key={`${i.rank}-${i.postId}`}>Post {formatShortId(i.postId)}</li>
            ))}
          </ol>
        )}
      </Card>
      <Card title="Counselling" padding>
        <CounselForm preferenceId={p.id} status={p.status} />
        <p style={{ fontSize: 13, margin: "10px 0 0" }}>
          <Link href="/smarttransfer/preferences/draws">See draws for contested posts</Link>
        </p>
      </Card>
    </>
  );
}
