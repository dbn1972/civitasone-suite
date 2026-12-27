"use client";
/**
 * RetirementCaseWorkspace — binds the "Retiring in Next 6 Months" dashboard
 * to the processing wizard below it.
 *
 * Owns the "which retiree is active" selection, defaults it to the
 * soonest-retiring employee, and remounts the wizard (via `key`) on every
 * switch so one retiree's checklist state can never bleed into another's.
 * GAP-HR-RETIREMENT-01: the wizard is now backed by a real separationId
 * (row.id) rather than being purely client-side.
 */
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Card } from "@/app/_components/ds";
import { partitionRetirements } from "@/lib/retirement";
import { RetirementDashboard, type RetirementRow } from "./RetirementDashboard";
import { RetirementProcessWizard } from "./RetirementProcessWizard";

interface Props {
  rows: RetirementRow[];
  /** hr_admin/super_admin only (server authority). Defaults true for existing callers. */
  canIssuePpo?: boolean;
}

export function RetirementCaseWorkspace({ rows, canIssuePpo = true }: Props) {
  const t = useTranslations("retirementWorkspace");
  // GAP-HR-RETIREMENT-05: the wizard can open exactly the cases the dashboard
  // shows -- overdue ones (effective date passed, still "initiated") as well as
  // upcoming. Selecting from upcoming only left an overdue card's "Process this
  // retirement" button marking it selected while the wizard showed no retiree.
  const cases = useMemo(() => partitionRetirements(rows).cases, [rows]);

  const [selectedId, setSelectedId] = useState<string | undefined>(cases[0]?.id);
  const selected = cases.find((r) => r.id === selectedId);

  return (
    <>
      <Card title={t("cardTitleUpcoming")}>
        <div style={{ padding: "16px" }}>
          <RetirementDashboard rows={rows} selectedId={selectedId} onSelect={(row) => setSelectedId(row.id)} />
        </div>
      </Card>

      <div style={{ marginTop: 16 }}>
        <Card title={t("cardTitleWizard")}>
          <div style={{ padding: 16 }}>
            <RetirementProcessWizard key={selectedId ?? "none"} employeeName={selected?.employee} separationId={selected?.id} canIssuePpo={canIssuePpo} />
          </div>
        </Card>
      </div>
    </>
  );
}
