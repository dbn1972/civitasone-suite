import Link from "next/link";
import { formatShortId } from "@/lib/formatters";
import { StListPage } from "../_components/StListPage";
import { stList } from "../_data/loaders";
import type { Preference } from "../_data/types";

export const dynamic = "force-dynamic";

export default async function PreferencesPage() {
  const res = await stList<Preference>("preferences");
  const rows = res.data.map((p) => ({
    id: p.id,
    ref: formatShortId(p.id),
    employee: formatShortId(p.employeeId),
    cycle: formatShortId(p.cycleId),
    counselling: p.counselling ? p.counselling.outcome : "Not held",
    status: p.status,
    createdAt: p.createdAt ?? "",
  }));
  return (
    <StListPage
      title="Post preferences"
      subtitle="Each employee's ranked list of posts. Open one to record counselling."
      result={res}
      rows={rows}
      area="post preferences"
      actions={
        <span style={{ display: "inline-flex", gap: 8 }}>
          <Link className="btn ghost" href="/smarttransfer/preferences/draws">
            Draws
          </Link>
          <Link className="btn primary" href="/smarttransfer/preferences/new">
            Submit preferences
          </Link>
        </span>
      }
      rowHrefPrefix="/smarttransfer/preferences/"
      emptyTitle="No preferences yet"
      emptyMessage="Submit an employee's ranked post preferences against their transfer request."
      columns={[
        { key: "ref", label: "Preferences" },
        { key: "employee", label: "Employee" },
        { key: "cycle", label: "Cycle", hideOnMobile: true },
        { key: "counselling", label: "Counselling" },
        { key: "status", label: "Status", cellType: "status" },
        { key: "createdAt", label: "Submitted", cellType: "date", hideOnMobile: true },
      ]}
    />
  );
}
