"use client";

/**
 * PensionCaseConsole -- one retirement case: the computed breakdown, recalculate, propose sanction, the
 * sanction decision (maker-checker + self-interest), and pay-commission revisions once sanctioned.
 *
 * Statuses: computed -> pending_sanction -> sanctioned | returned. A returned case can be recalculated and put
 * forward again. All money is integer paise rendered with formatMoney. The PPO number is masked.
 *
 * Sanction / revision decisions are disabled for the officer who opened or proposed the record and for the
 * pensioner's own login when the API exposes it; the service re-checks and answers 403 MAKER_CHECKER /
 * SELF_INTEREST and 409 NOT_PENDING / ALREADY_DECIDED, shown in plain language.
 */
import { useState } from "react";
import { AcceptedNotice, Alert, Button, Card, ConfirmDialog, DetailList, EmptyState, Masked, Modal, StatusPill } from "@/app/_components/ds";
import { formatIndianDate, formatMoney } from "@/lib/formatters";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { DecideDialog } from "../_components/DecideDialog";
import { decidePensionRevision, decidePensionSanction, proposePensionSanction, recalculatePensionCase } from "../_data/client";
import { decideBlockReason } from "../_data/guard";
import { EMPTY_CASE, validateRecalc, type CaseFormValues } from "../_data/pensionSchema";
import type { PensionCaseDetail, PensionRevision } from "../_data/types";
import { CaseFields } from "./CaseFields";
import { RevisionDialog } from "./RevisionDialog";

const TYPE_LABEL: Record<string, string> = { superannuation: "Superannuation", voluntary: "Voluntary retirement", premature: "Premature retirement" };

function bpsToFactor(bps: number): string {
  const whole = Math.trunc(bps / 10000);
  const frac = String(bps % 10000).padStart(4, "0").replace(/0+$/, "").padEnd(2, "0");
  return `${whole}.${frac}`;
}

export function PensionCaseConsole({
  detail, officer, subjectUserId, currentUserId, canMake, canDecide,
}: {
  detail: PensionCaseDetail;
  officer: string;
  subjectUserId: string | null;
  currentUserId: string | null;
  canMake: boolean;
  canDecide: boolean;
}) {
  const { case: c, payable, ppo, revisions } = detail;
  const accepted = useAcceptedWrite();
  const [recalcOpen, setRecalcOpen] = useState(false);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [sanctionOpen, setSanctionOpen] = useState(false);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [revTarget, setRevTarget] = useState<PensionRevision | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [form, setForm] = useState<CaseFormValues>({
    ...EMPTY_CASE,
    employeeId: c.employeeId,
    retirementType: c.retirementType,
    retirementDate: c.retirementDate,
    daRatePct: String(c.daRatePct),
    commutePct: String(c.commutePct),
    elBalanceDays: String(c.elBalanceDays),
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const editable = c.status === "computed" || c.status === "returned";
  const sanctionBlock = decideBlockReason({ currentUserId, canDecide, proposerIds: [c.proposedBy, c.createdBy], subjectUserId });
  const warnings = Array.isArray(c.breakdown.warnings) ? (c.breakdown.warnings as unknown[]).map((w) => String(w)) : [];
  const rule = typeof c.breakdown.pensionRule === "string" ? c.breakdown.pensionRule : null;
  const cappedBy = typeof c.breakdown.dcrgCappedBy === "string" ? c.breakdown.dcrgCappedBy : null;

  async function recalc(e: React.FormEvent) {
    e.preventDefault();
    const r = validateRecalc(form);
    if (!r.ok) {
      setFormErrors(r.errors);
      return;
    }
    setFormErrors({});
    setActionError(null);
    setBusy(true);
    try {
      await recalculatePensionCase(c.id, r.data);
      setRecalcOpen(false);
      accepted.accept();
    } catch (ex) {
      setActionError(ex instanceof Error ? ex.message : "We could not recalculate this case. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function propose() {
    setActionError(null);
    setBusy(true);
    try {
      await proposePensionSanction(c.id);
      setProposeOpen(false);
      accepted.accept();
    } catch (ex) {
      setActionError(ex instanceof Error ? ex.message : "We could not put this case forward. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <AcceptedNotice {...accepted.noticeProps} />

      <Card title="Summary" padding>
        <DetailList
          items={[
            { label: "Officer", value: officer },
            { label: "Status", value: <StatusPill status={c.status} /> },
            { label: "Retirement", value: `${TYPE_LABEL[c.retirementType] ?? c.retirementType}, on ${formatIndianDate(c.retirementDate)}` },
            { label: "Date of joining", value: formatIndianDate(c.dateOfJoining) },
            { label: "Pension scheme", value: c.pensionScheme || "Not recorded" },
            { label: "Last basic pay", value: formatMoney(c.lastBasicMinor) },
            c.ppoNumber ? { label: "PPO number", value: <Masked kind="last4" value={ppo?.ppoNumber ?? c.ppoNumber} ariaLabel="PPO number, masked" /> } : null,
            c.decisionNote ? { label: "Decision note", value: c.decisionNote, wide: true } : null,
          ]}
        />
      </Card>

      {!c.eligible && (
        <Alert variant="warning" title="No pension is payable">
          {c.ineligibleReason ?? "This case does not meet the qualifying rules, so it cannot be put forward for sanction."}
        </Alert>
      )}

      <Card title="Computation" padding>
        <DetailList
          items={[
            { label: "Qualifying service", value: `${c.qualifyingYears} years (${c.qualifyingHalfYears} half-years, ${c.weightageHalfYears} weightage)` },
            { label: "Non-qualifying days", value: String(c.nonQualifyingDays) },
            { label: "Average emoluments", value: formatMoney(c.avgEmolumentsMinor) },
            { label: "DA rate", value: `${c.daRatePct} percent` },
            { label: "Monthly pension", value: formatMoney(c.monthlyPensionMinor) },
            { label: "Commutation", value: `${c.commutePct} percent` },
            { label: "Commuted monthly amount", value: formatMoney(c.commutedMonthlyMinor) },
            { label: "Commuted value (lump sum)", value: formatMoney(c.commutedValueMinor) },
            { label: "Residual monthly pension", value: formatMoney(c.residualPensionMinor) },
            { label: "Commuted part restored on", value: c.commutationRestoreOn ? formatIndianDate(c.commutationRestoreOn) : "Not applicable" },
            { label: "Death-cum-retirement gratuity", value: `${formatMoney(c.dcrgMinor)}${cappedBy ? ` (capped by ${cappedBy})` : ""}` },
            { label: "Leave encashment", value: `${formatMoney(c.elEncashmentMinor)} for ${c.elBalanceDays} days${c.elEncashmentCapDays != null ? `, ceiling ${c.elEncashmentCapDays} days` : ""}` },
            { label: "Family pension, normal rate", value: formatMoney(c.familyPensionNormalMinor) },
            { label: "Family pension, enhanced rate", value: formatMoney(c.familyPensionEnhancedMinor) },
            rule ? { label: "Rule applied", value: rule, wide: true } : null,
          ]}
        />
        {payable && (
          <p style={{ fontSize: 13, marginBottom: 0 }}>
            On {formatIndianDate(payable.asOf)} the pension payable is <strong>{formatMoney(payable.monthlyMinor)}</strong> a month
            ({payable.phase === "restored" ? "full pension, commutation restored" : "reduced until the commuted part is restored"}).
          </p>
        )}
        {warnings.length > 0 && (
          <ul style={{ fontSize: 12.5, color: "var(--ink2)" }}>
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Actions" padding>
        {actionError && !recalcOpen && !proposeOpen && <Alert variant="danger">{actionError}</Alert>}
        {editable && canMake && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button variant="secondary" type="button" onClick={() => { setActionError(null); setRecalcOpen(true); }}>Recalculate</Button>
            <Button type="button" disabled={!c.eligible} onClick={() => { setActionError(null); setProposeOpen(true); }}>Put forward for sanction</Button>
          </div>
        )}
        {editable && !canMake && <p style={{ margin: 0, fontSize: 13, color: "var(--ink2)" }}>Your role can view this case but not change it.</p>}
        {c.status === "pending_sanction" && (
          <div>
            <p style={{ marginTop: 0, fontSize: 13, color: "var(--ink2)" }}>
              Waiting for sanction. Sanctioning issues the PPO; the officer who opened or proposed the case cannot sanction it.
            </p>
            <Button type="button" disabled={sanctionBlock !== null} onClick={() => setSanctionOpen(true)}>Sanction or return</Button>
            {sanctionBlock && <p style={{ fontSize: 12, color: "var(--ink2)", marginBottom: 0 }}>{sanctionBlock}</p>}
          </div>
        )}
        {c.status === "sanctioned" && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 13 }}>Sanctioned{c.sanctionedAt ? ` on ${formatIndianDate(c.sanctionedAt)}` : ""}.</span>
            {canMake && <Button variant="secondary" type="button" onClick={() => setRevisionOpen(true)}>Propose a pension revision</Button>}
          </div>
        )}
      </Card>

      {c.status === "sanctioned" && (
        <Card title={`Revisions (${revisions.length})`} padding>
          {revisions.length === 0 ? (
            <EmptyState icon="📈" title="No revisions" message="No pay-commission revision has been proposed for this pension." />
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {revisions.map((r) => {
                const block = r.status === "pending" ? decideBlockReason({ currentUserId, canDecide, proposerIds: [r.proposedBy], subjectUserId }) : null;
                return (
                  <div key={r.id} style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "space-between", borderBottom: "1px solid var(--line)", paddingBottom: 10 }}>
                    <div style={{ fontSize: 13 }}>
                      <strong>{r.eventCode}</strong> <StatusPill status={r.status} />
                      <div style={{ color: "var(--ink2)", fontSize: 12.5 }}>
                        From {formatIndianDate(r.effectiveFrom)}, factor {bpsToFactor(r.fitmentFactorBps)}. Monthly pension {formatMoney(r.previousMonthlyMinor)} to {formatMoney(r.revisedMonthlyMinor)}; residual {formatMoney(r.previousResidualMinor)} to {formatMoney(r.revisedResidualMinor)}.
                      </div>
                      <div style={{ color: "var(--ink2)", fontSize: 12.5 }}>Reason: {r.reason}{r.decisionNote ? ` Decision note: ${r.decisionNote}` : ""}</div>
                    </div>
                    {r.status === "pending" && (
                      <div style={{ textAlign: "right" }}>
                        <Button size="sm" variant="secondary" type="button" disabled={block !== null} onClick={() => setRevTarget(r)}>Approve / reject</Button>
                        {block && <div style={{ fontSize: 11.5, color: "var(--ink2)", marginTop: 4 }}>{block}</div>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      <Modal open={recalcOpen} onClose={() => !busy && setRecalcOpen(false)} title="Recalculate this case" size="lg">
        <form onSubmit={(e) => void recalc(e)} noValidate style={{ display: "grid", gap: 12 }}>
          {actionError && <Alert variant="danger">{actionError}</Alert>}
          <CaseFields values={form} errors={formErrors} withEmployee={false} onChange={(k, v) => setForm((p) => ({ ...p, [k]: v }))} />
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={() => setRecalcOpen(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" loading={busy}>Recalculate</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={proposeOpen}
        title="Put this case forward for sanction?"
        description={`The computed pension for ${officer} will be sent to a different officer for sanction. You cannot change it while it is pending.`}
        confirmLabel="Put forward"
        busy={busy}
        {...(actionError ? { errorMessage: actionError } : {})}
        onConfirm={() => void propose()}
        onCancel={() => setProposeOpen(false)}
      />

      <DecideDialog
        open={sanctionOpen}
        title="Sanction this pension"
        subject={`${officer}: monthly pension ${formatMoney(c.monthlyPensionMinor)}, gratuity ${formatMoney(c.dcrgMinor)}. Approving issues the PPO; returning sends it back to the maker.`}
        approveLabel="Sanction and issue PPO"
        rejectNoteMin={10}
        onClose={() => setSanctionOpen(false)}
        onSubmit={async (decision, note) => {
          await decidePensionSanction(c.id, decision, note);
          accepted.accept();
        }}
      />

      <DecideDialog
        open={revTarget !== null}
        title="Decide pension revision"
        subject={revTarget ? `${revTarget.eventCode}: monthly pension ${formatMoney(revTarget.previousMonthlyMinor)} to ${formatMoney(revTarget.revisedMonthlyMinor)} from ${formatIndianDate(revTarget.effectiveFrom)}.` : ""}
        approveLabel="Approve revision"
        rejectNoteMin={10}
        onClose={() => setRevTarget(null)}
        onSubmit={async (decision, note) => {
          if (!revTarget) return;
          await decidePensionRevision(revTarget.id, decision, note);
          accepted.accept();
        }}
      />

      <RevisionDialog open={revisionOpen} caseId={c.id} retirementDate={c.retirementDate} onClose={() => setRevisionOpen(false)} onAccepted={() => accepted.accept()} />
    </>
  );
}
