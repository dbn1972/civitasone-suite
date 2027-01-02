"use client";

/**
 * FamilyAwardsConsole -- family-pension awards: list, record a new award (POST /v1/hrms/family-pension-awards),
 * and the maker-checker sanction (POST .../:id/decide). The deceased employee's own login can never sanction
 * (SELF_INTEREST); the officer who recorded the award cannot either (MAKER_CHECKER).
 */
import { useState } from "react";
import { AcceptedNotice, Alert, Button, Card, DataTable, DateInput, EmptyState, Field, Input, Modal, Select, StatusPill } from "@/app/_components/ds";
import { EmployeePicker } from "@/app/_components/EmployeePicker";
import { formatMoney, todayIST } from "@/lib/formatters";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { DecideDialog } from "../_components/DecideDialog";
import { decideFamilyAward, proposeFamilyAward } from "../_data/client";
import { decideBlockReason } from "../_data/guard";
import { validateFamily, type FamilyFormValues } from "../_data/pensionSchema";
import type { FamilyAward, Relationship } from "../_data/types";

const REL_LABEL: Record<string, string> = { spouse: "Spouse", child: "Child", parent: "Parent", dependent_other: "Other dependent" };
const EMPTY: FamilyFormValues = { employeeId: "", beneficiaryName: "", relationship: "spouse", deathDate: "" };

type Row = { key: string; deceased: string; beneficiary: string; relationship: string; deathDate: string; monthly: string; phase: string; enhancedUntil: string; status: string; action: string };

export function FamilyAwardsConsole({
  awards, labels, subjectLogins, currentUserId, canMake, canDecide,
}: {
  awards: FamilyAward[];
  labels: Record<string, string>;
  subjectLogins: Record<string, string>;
  currentUserId: string | null;
  canMake: boolean;
  canDecide: boolean;
}) {
  const accepted = useAcceptedWrite();
  const [formOpen, setFormOpen] = useState(false);
  const [v, setV] = useState<FamilyFormValues>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<FamilyAward | null>(null);
  const err = (k: string) => (errors[k] ? { error: errors[k] } : {});
  const byId = new Map(awards.map((a) => [a.id, a]));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = validateFamily(v, todayIST());
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    setErrors({});
    setError(null);
    setBusy(true);
    try {
      await proposeFamilyAward(r.data);
      setV(EMPTY);
      setFormOpen(false);
      accepted.accept();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "We could not record the award. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const rows: Row[] = awards.map((a) => ({
    key: a.id,
    deceased: labels[a.employeeId] ?? "Unknown employee",
    beneficiary: a.beneficiaryName,
    relationship: REL_LABEL[a.relationship] ?? a.relationship,
    deathDate: a.deathDate,
    monthly: a.currentMonthlyMinor ?? a.enhancedMonthlyMinor,
    phase: a.currentPhase ? (a.currentPhase === "enhanced" ? "Enhanced rate" : "Normal rate") : "",
    enhancedUntil: a.enhancedUntil,
    status: a.status,
    action: a.id,
  }));

  return (
    <>
      <AcceptedNotice {...accepted.noticeProps} />
      {canMake && (
        <div style={{ margin: "0 0 12px" }}>
          <Button type="button" onClick={() => { setError(null); setFormOpen(true); }}>Record a family pension award</Button>
        </div>
      )}
      <Card title={`Awards (${awards.length})`} padding>
        {awards.length === 0 ? (
          <EmptyState icon="🕊️" title="No family pension awards" message="Record an award when an officer has died in service or after retirement." />
        ) : (
          <DataTable<Row>
            columns={[
              { key: "deceased", label: "Deceased officer" },
              { key: "beneficiary", label: "Beneficiary" },
              { key: "relationship", label: "Relationship" },
              { key: "deathDate", label: "Date of death", cellType: "date" },
              { key: "monthly", label: "Monthly family pension", cellType: "amount", align: "right" },
              { key: "phase", label: "Rate today" },
              { key: "enhancedUntil", label: "Enhanced until", cellType: "date" },
              { key: "status", label: "Status", render: (r) => <StatusPill status={r.status} /> },
              {
                key: "action",
                label: "Decision",
                render: (r) => {
                  const a = byId.get(r.action);
                  if (!a || a.status !== "pending") return <span style={{ color: "var(--ink2)" }}>{a?.decisionNote ?? "—"}</span>;
                  const block = decideBlockReason({ currentUserId, canDecide, proposerIds: [a.proposedBy], subjectUserId: subjectLogins[a.employeeId] ?? null });
                  return (
                    <span>
                      <Button size="sm" variant="secondary" type="button" disabled={block !== null} onClick={() => setTarget(a)}>Approve / reject</Button>
                      {block && <span style={{ display: "block", fontSize: 11.5, color: "var(--ink2)", marginTop: 4 }}>{block}</span>}
                    </span>
                  );
                },
              },
            ]}
            rows={rows}
            identifyingColumnKey="deceased"
            sortable
            filterable
            pageSize={20}
            emptyTitle="No awards"
          />
        )}
      </Card>

      <Modal open={formOpen} onClose={() => !busy && setFormOpen(false)} title="Record a family pension award" size="md">
        <form onSubmit={(e) => void submit(e)} noValidate style={{ display: "grid", gap: 12 }}>
          {error && <Alert variant="danger">{error}</Alert>}
          <Field label="Deceased employee" required {...err("employeeId")}>
            <EmployeePicker value={v.employeeId || null} onChange={(id) => setV((p) => ({ ...p, employeeId: id ?? "" }))} clearable />
          </Field>
          <Field label="Beneficiary name" required {...err("beneficiaryName")}>
            <Input value={v.beneficiaryName} maxLength={120} onChange={(e) => setV((p) => ({ ...p, beneficiaryName: e.target.value }))} />
          </Field>
          <Field label="Relationship" required>
            <Select value={v.relationship} onChange={(e) => setV((p) => ({ ...p, relationship: e.target.value as Relationship }))}>
              {Object.entries(REL_LABEL).map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </Select>
          </Field>
          <Field label="Date of death" required {...err("deathDate")}>
            <DateInput value={v.deathDate} onChange={(d) => setV((p) => ({ ...p, deathDate: d }))} max={todayIST()} />
          </Field>
          <p style={{ margin: 0, fontSize: 12.5, color: "var(--ink2)" }}>
            The amount is worked out from the last basic pay (50 percent enhanced, 30 percent normal). A different officer sanctions it.
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={() => setFormOpen(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" loading={busy}>Record award</Button>
          </div>
        </form>
      </Modal>

      <DecideDialog
        open={target !== null}
        title="Sanction family pension"
        subject={target ? `${target.beneficiaryName} (${REL_LABEL[target.relationship] ?? target.relationship}), enhanced ${formatMoney(target.enhancedMonthlyMinor)} a month, normal ${formatMoney(target.normalMonthlyMinor)}.` : ""}
        approveLabel="Sanction award"
        rejectNoteMin={10}
        onClose={() => setTarget(null)}
        onSubmit={async (decision, note) => {
          if (!target) return;
          await decideFamilyAward(target.id, decision, note);
          accepted.accept();
        }}
      />
    </>
  );
}
