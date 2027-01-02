"use client";

/**
 * VersionsConsole -- effective-dated leave-policy versions, grouped by leave type (built-in baseline first, then
 * each tenant version), with the maker-checker approve / reject action on pending versions and the
 * "policy in force on date X" resolver.
 *
 * Decide is disabled for the officer who proposed the version (maker != checker) and for roles that cannot
 * decide; the service re-checks and answers 403 MAKER_CHECKER / 409 ALREADY_DECIDED / 422 EFFECTIVE_DATE_PASSED,
 * which surface in the dialog in plain language.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { AcceptedNotice, Button, Card, DataTable, EmptyState, Field, Select, StatusPill } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { decideBlockReason } from "../../pension/_data/guard";
import { DecideDialog } from "../../pension/_components/DecideDialog";
import { decideVersion } from "./_data/client";
import type { PolicyVersion } from "./_data/types";
import { accrualSummary, ENCASH_LABEL, sourceLabel, yesNo } from "./policyLabels";
import { PolicyResolver } from "./PolicyResolver";

type Row = {
  key: string;
  effectiveFrom: string;
  statusCell: string;
  sourceCell: string;
  accrual: string;
  maxDaysPerYear: number;
  maxAccumulation: number;
  carry: string;
  encashment: string;
  reasonCell: string;
  action: string;
};

export function VersionsConsole({
  initialVersions,
  canDecide,
  canPropose,
  currentUserId,
  initialCode = "",
}: {
  initialVersions: PolicyVersion[];
  canDecide: boolean;
  canPropose: boolean;
  currentUserId: string | null;
  initialCode?: string;
}) {
  const accepted = useAcceptedWrite();
  const [code, setCode] = useState(initialCode);
  const [target, setTarget] = useState<PolicyVersion | null>(null);

  const codes = useMemo(() => Array.from(new Set(initialVersions.map((v) => v.leaveTypeCode))).sort(), [initialVersions]);
  const shown = code ? initialVersions.filter((v) => v.leaveTypeCode === code) : initialVersions;
  const groups = useMemo(() => {
    const m = new Map<string, PolicyVersion[]>();
    for (const v of shown) m.set(v.leaveTypeCode, [...(m.get(v.leaveTypeCode) ?? []), v]);
    return Array.from(m.entries());
  }, [shown]);

  async function onDecide(decision: "approve" | "reject", note: string | null) {
    if (!target?.id) return;
    await decideVersion(target.id, decision, note);
    accepted.accept();
  }

  return (
    <>
      <AcceptedNotice {...accepted.noticeProps} />

      <Card padding>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between" }}>
          <Field label="Leave type">
            <Select value={code} onChange={(e) => setCode(e.target.value)}>
              <option value="">All leave types</option>
              {codes.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
          </Field>
          {canPropose && (
            <Link className="btn primary" href={{ pathname: "/hr/leave-policies/versions/new", query: code ? { leaveTypeCode: code } : undefined }}>
              Propose a new version
            </Link>
          )}
        </div>
        <p style={{ fontSize: 12.5, color: "var(--ink2)", margin: "12px 0 0" }}>
          A new version never edits an old one. It needs approval from a <strong>different</strong> administrator and only takes effect on its effective date.
        </p>
      </Card>

      {groups.length === 0 ? (
        <Card padding>
          <EmptyState icon="🗓️" title="No policy versions" message="No versions are on record for this leave type yet." />
        </Card>
      ) : (
        groups.map(([groupCode, versions]) => {
          const rows: Row[] = versions.map((v, i) => ({
            key: `${v.id ?? "baseline"}-${i}`,
            effectiveFrom: v.effectiveFrom,
            statusCell: v.status,
            sourceCell: sourceLabel(v),
            accrual: accrualSummary(v),
            maxDaysPerYear: v.maxDaysPerYear,
            maxAccumulation: v.maxAccumulation,
            carry: v.carryForward ? `Yes${v.carryForwardCap != null ? ` (cap ${v.carryForwardCap})` : ""}` : yesNo(false),
            encashment: ENCASH_LABEL[v.encashmentRule],
            reasonCell: v.reason ?? "",
            action: v.id ?? "",
          }));
          const byKey = new Map(versions.map((v, i) => [`${v.id ?? "baseline"}-${i}`, v]));
          return (
            <Card key={groupCode} title={`${groupCode} (${versions.length})`} padding>
              <DataTable<Row>
                columns={[
                  { key: "effectiveFrom", label: "Effective from", cellType: "date" },
                  { key: "statusCell", label: "Status", render: (r) => <StatusPill status={r.statusCell} /> },
                  { key: "sourceCell", label: "Source" },
                  { key: "accrual", label: "Accrual" },
                  { key: "maxDaysPerYear", label: "Max days / year", align: "right" },
                  { key: "maxAccumulation", label: "Max accumulation", align: "right" },
                  { key: "carry", label: "Carry forward" },
                  { key: "encashment", label: "Encashment" },
                  { key: "reasonCell", label: "Reason" },
                  {
                    key: "action",
                    label: "Decision",
                    render: (r) => {
                      const v = byKey.get(r.key);
                      if (!v || v.status !== "pending" || !v.id) return <span style={{ color: "var(--ink2)" }}>{v?.decisionNote ?? "—"}</span>;
                      const block = decideBlockReason({ currentUserId, canDecide, proposerIds: [v.requestedBy] });
                      return (
                        <span>
                          <Button size="sm" variant="secondary" type="button" disabled={block !== null} onClick={() => setTarget(v)} aria-describedby={block ? `why-${r.key}` : undefined}>
                            Approve / reject
                          </Button>
                          {block && <span id={`why-${r.key}`} style={{ display: "block", fontSize: 11.5, color: "var(--ink2)", marginTop: 4 }}>{block}</span>}
                        </span>
                      );
                    },
                  },
                ]}
                rows={rows}
                sortable={false}
                filterable={false}
                emptyTitle="No versions"
              />
            </Card>
          );
        })
      )}

      <PolicyResolver codes={codes} {...(code ? { initialCode: code } : {})} />

      <DecideDialog
        open={target !== null}
        title={target ? `Decide ${target.leaveTypeCode} policy version` : "Decide policy version"}
        subject={target ? `${target.leaveTypeCode} version effective ${target.effectiveFrom}. Approving makes it the policy in force from that date.` : ""}
        approveLabel="Approve version"
        onClose={() => setTarget(null)}
        onSubmit={onDecide}
      />
    </>
  );
}
