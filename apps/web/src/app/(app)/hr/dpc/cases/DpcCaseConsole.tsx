"use client";

/**
 * DpcCaseConsole -- one DPC case, as a stepper: screened -> panel prepared -> meeting held -> order proposed ->
 * decided. Each step's form shows only while it is the current step; every write is a queued command (202) shown
 * through AcceptedNotice, and the page data is refreshed on demand (no timer reloads).
 *
 * Promotion-order decisions are maker-checker + self-interest: the button is disabled when the viewer proposed
 * the order or is the officer being promoted (when the API exposes that login); the service re-checks.
 */
import { useMemo, useState } from "react";
import { AcceptedNotice, Alert, Button, Card, DataTable, DateInput, DetailList, EmptyState, Field, Input, Select, Stepper, StatusPill, Textarea } from "@/app/_components/ds";
import { formatIndianDate, todayIST } from "@/lib/formatters";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import type { AcceptedReceipt } from "../../pension/_data/http";
import { DecideDialog } from "../../pension/_components/DecideDialog";
import { decideBlockReason } from "../../pension/_data/guard";
import { decidePromotionOrder, proposePromotionOrder, recordMeeting, submitPanel } from "./_data/client";
import type { DpcCaseDetail, DpcOrder } from "./_data/types";
import { validateMeeting, validateOrder } from "./dpcSchema";

const STEPS = ["Screened", "Panel prepared", "Meeting held", "Order proposed", "Decided"] as const;

/** Where the case is in the flow. Derived from the case status and its orders so an unknown status still renders. */
export function stepIndex(status: string, orders: Array<{ status: string }>): number {
  if (orders.length > 0) return orders.every((o) => o.status !== "proposed") ? 4 : 3;
  if (status === "screened") return 0;
  if (status === "panel_prepared") return 1;
  if (status === "held") return 2;
  if (status === "order_proposed" || status === "proposed") return 3;
  if (status === "approved" || status === "rejected" || status === "completed") return 4;
  return 0;
}

type CandRow = { id: string; rank: number; officer: string; dateInGrade: string; qualifying: string; apar: string; screening: string; recommendation: string; position: string };

export function DpcCaseConsole({
  detail, labels, gradeNames, deptNames, subjectLogins, currentUserId, canMake, canDecide,
}: {
  detail: DpcCaseDetail;
  labels: Record<string, string>;
  gradeNames: Record<string, string>;
  deptNames: Record<string, string>;
  subjectLogins: Record<string, string>;
  currentUserId: string | null;
  canMake: boolean;
  canDecide: boolean;
}) {
  const { case: c, candidates, orders } = detail;
  const accepted = useAcceptedWrite<AcceptedReceipt>();
  const step = stepIndex(c.status, orders);
  const who = (id: string) => labels[id] ?? "Unknown employee";

  // ── panel ──
  const eligible = candidates.filter((x) => x.eligible);
  const [panel, setPanel] = useState<Record<string, { rec: string; remarks: string }>>(() =>
    Object.fromEntries(eligible.map((x) => [x.employeeId, { rec: x.recommendation === "pending" ? "" : x.recommendation, remarks: x.recommendationRemarks ?? "" }])),
  );
  const [panelError, setPanelError] = useState<string | null>(null);
  async function savePanel(e: React.FormEvent) {
    e.preventDefault();
    const recs = eligible
      .filter((x) => panel[x.employeeId]?.rec)
      .map((x) => ({
        employeeId: x.employeeId,
        recommendation: panel[x.employeeId]!.rec as "fit" | "unfit" | "deferred",
        ...(panel[x.employeeId]!.remarks.trim() ? { remarks: panel[x.employeeId]!.remarks.trim() } : {}),
      }));
    if (recs.length === 0) {
      setPanelError("Give a recommendation (fit, unfit or deferred) to at least one eligible officer.");
      return;
    }
    setPanelError(null);
    await accepted.run(() => submitPanel(c.id, recs));
  }

  // ── meeting ──
  const [meeting, setMeeting] = useState({ meetingDate: "", venue: "", chairperson: "", members: "", minutes: "" });
  const [meetingErrors, setMeetingErrors] = useState<Record<string, string>>({});
  async function saveMeeting(e: React.FormEvent) {
    e.preventDefault();
    const r = validateMeeting(meeting);
    if (!r.ok) {
      setMeetingErrors(r.errors);
      return;
    }
    setMeetingErrors({});
    await accepted.run(() => recordMeeting(c.id, r.data));
  }

  // ── order ──
  const [order, setOrder] = useState({ orderRef: "", effectiveDate: "" });
  const [orderErrors, setOrderErrors] = useState<Record<string, string>>({});
  async function saveOrder(e: React.FormEvent) {
    e.preventDefault();
    const r = validateOrder(order);
    if (!r.ok) {
      setOrderErrors(r.errors);
      return;
    }
    setOrderErrors({});
    await accepted.run(() => proposePromotionOrder(c.id, r.data));
  }

  // ── decide ──
  const [target, setTarget] = useState<DpcOrder | null>(null);
  async function onDecide(decision: "approve" | "reject", note: string | null) {
    if (!target) return;
    await decidePromotionOrder(target.id, decision, note);
    accepted.accept();
  }

  const candRows: CandRow[] = useMemo(
    () =>
      candidates.map((x) => ({
        id: x.id,
        rank: x.seniorityRank,
        officer: who(x.employeeId),
        dateInGrade: x.dateInGrade,
        qualifying: `${x.qualifyingYears.toFixed(1)} yrs`,
        apar: x.aparCount === 0 ? "No APARs" : `${x.aparCount} on record, lowest ${x.aparMinGrade ?? "n/a"}, average ${x.aparAvgGrade ?? "n/a"}`,
        screening: x.eligible ? "Eligible" : x.ineligibleReasons.join("; ") || "Not eligible",
        recommendation: x.recommendation,
        position: x.panelPosition == null ? "" : `${x.panelPosition}${x.empanelled ? " (empanelled)" : ""}`,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [candidates, labels],
  );

  return (
    <>
      <Card padding>
        <Stepper steps={STEPS} current={step} ariaLabel="DPC progress" />
      </Card>
      <AcceptedNotice {...accepted.noticeProps} />

      <Card title="Case" padding>
        <DetailList
          items={[
            { label: "Vacancy year", value: c.vacancyYear },
            { label: "Feeder grade", value: gradeNames[c.feederDesignationId] ?? "Unknown grade" },
            { label: "Promotion to", value: gradeNames[c.targetDesignationId] ?? "Unknown grade" },
            { label: "Department", value: c.departmentId ? (deptNames[c.departmentId] ?? "Unknown department") : "All departments" },
            { label: "Screened as on", value: formatIndianDate(c.asOf) },
            { label: "Vacancies", value: String(c.vacancies) },
            { label: "Minimum qualifying service", value: `${c.minQualifyingYears} years` },
            { label: "APAR benchmark", value: `Grade ${c.aparBenchmarkGrade} over ${c.aparYears} years` },
            { label: "Status", value: <StatusPill status={c.status} /> },
            c.remarks ? { label: "Remarks", value: c.remarks, wide: true } : null,
          ]}
        />
      </Card>

      <Card title={`Candidates (${candidates.length})`} padding>
        <DataTable<CandRow>
          columns={[
            { key: "rank", label: "Seniority rank", align: "right" },
            { key: "officer", label: "Officer" },
            { key: "dateInGrade", label: "In grade since", cellType: "date" },
            { key: "qualifying", label: "Qualifying service", align: "right" },
            { key: "apar", label: "APAR" },
            { key: "screening", label: "Screening" },
            { key: "recommendation", label: "Recommendation", cellType: "status" },
            { key: "position", label: "Panel position" },
          ]}
          rows={candRows}
          identifyingColumnKey="officer"
          sortable
          pageSize={25}
          emptyIcon="👥"
          emptyTitle="No candidates"
          emptyMessage="Nobody in the feeder cadre was screened for this case."
        />
      </Card>

      {canMake && (step === 0 || step === 1) && (
        <Card title="Step 1: prepare the panel" padding>
          {eligible.length === 0 ? (
            <EmptyState icon="🧾" title="No eligible officers" message="Nobody met the screening rules, so there is no panel to prepare." />
          ) : (
            <form onSubmit={(e) => void savePanel(e)} noValidate>
              <p style={{ fontSize: 12.5, color: "var(--ink2)", marginTop: 0 }}>
                Recommend each eligible officer fit, unfit or deferred. Officers you leave blank are not recommended. You can change the panel until the meeting is recorded.
              </p>
              {panelError && <Alert variant="danger">{panelError}</Alert>}
              <div style={{ display: "grid", gap: 10 }}>
                {eligible.map((x) => (
                  <div key={x.employeeId} style={{ display: "grid", gap: 10, gridTemplateColumns: "minmax(200px, 1fr) minmax(200px, 2fr)", alignItems: "end" }}>
                    <Field label={`Rank ${x.seniorityRank}: ${who(x.employeeId)}`}>
                      <Select value={panel[x.employeeId]?.rec ?? ""} onChange={(e) => setPanel((p) => ({ ...p, [x.employeeId]: { rec: e.target.value, remarks: p[x.employeeId]?.remarks ?? "" } }))}>
                        <option value="">No recommendation</option>
                        <option value="fit">Fit</option>
                        <option value="unfit">Unfit</option>
                        <option value="deferred">Deferred</option>
                      </Select>
                    </Field>
                    <Field label="Remarks (optional)">
                      <Input maxLength={1000} value={panel[x.employeeId]?.remarks ?? ""} onChange={(e) => setPanel((p) => ({ ...p, [x.employeeId]: { rec: p[x.employeeId]?.rec ?? "", remarks: e.target.value } }))} />
                    </Field>
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 16 }}><Button type="submit" loading={accepted.isBusy}>Save panel</Button></div>
            </form>
          )}
        </Card>
      )}

      {canMake && step === 1 && (
        <Card title="Step 2: record the DPC meeting" padding>
          <form onSubmit={(e) => void saveMeeting(e)} noValidate>
            <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
              <Field label="Meeting date" required {...(meetingErrors.meetingDate ? { error: meetingErrors.meetingDate } : {})}>
                <DateInput value={meeting.meetingDate} onChange={(d) => setMeeting((m) => ({ ...m, meetingDate: d }))} max={todayIST()} />
              </Field>
              <Field label="Venue (optional)" {...(meetingErrors.venue ? { error: meetingErrors.venue } : {})}>
                <Input value={meeting.venue} onChange={(e) => setMeeting((m) => ({ ...m, venue: e.target.value }))} />
              </Field>
              <Field label="Chairperson" required {...(meetingErrors.chairperson ? { error: meetingErrors.chairperson } : {})}>
                <Input value={meeting.chairperson} onChange={(e) => setMeeting((m) => ({ ...m, chairperson: e.target.value }))} />
              </Field>
              <Field label="Members (one per line)" required hint="1 to 20 members." {...(meetingErrors.members ? { error: meetingErrors.members } : {})}>
                <Textarea rows={4} value={meeting.members} onChange={(e) => setMeeting((m) => ({ ...m, members: e.target.value }))} />
              </Field>
            </div>
            <div style={{ marginTop: 12 }}>
              <Field label="Minutes" required hint="At least 10 characters." {...(meetingErrors.minutes ? { error: meetingErrors.minutes } : {})}>
                <Textarea rows={5} value={meeting.minutes} onChange={(e) => setMeeting((m) => ({ ...m, minutes: e.target.value }))} />
              </Field>
            </div>
            <div style={{ marginTop: 16 }}><Button type="submit" loading={accepted.isBusy}>Record meeting</Button></div>
          </form>
        </Card>
      )}

      {c.meetingDate && (
        <Card title="Meeting record" padding>
          <DetailList
            items={[
              { label: "Meeting date", value: formatIndianDate(c.meetingDate) },
              c.venue ? { label: "Venue", value: c.venue } : null,
              c.chairperson ? { label: "Chairperson", value: c.chairperson } : null,
              { label: "Members", value: c.members.join(", ") || "None recorded", wide: true },
              c.minutes ? { label: "Minutes", value: c.minutes, wide: true } : null,
            ]}
          />
        </Card>
      )}

      {canMake && step === 2 && (
        <Card title="Step 3: propose the promotion order" padding>
          <p style={{ fontSize: 12.5, color: "var(--ink2)", marginTop: 0 }}>
            One order is proposed for every empanelled officer. A different administrator then approves or rejects each order.
          </p>
          <form onSubmit={(e) => void saveOrder(e)} noValidate>
            <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
              <Field label="Order reference" required {...(orderErrors.orderRef ? { error: orderErrors.orderRef } : {})}>
                <Input value={order.orderRef} onChange={(e) => setOrder((o) => ({ ...o, orderRef: e.target.value }))} />
              </Field>
              <Field label="Effective date" required {...(orderErrors.effectiveDate ? { error: orderErrors.effectiveDate } : {})}>
                <DateInput value={order.effectiveDate} onChange={(d) => setOrder((o) => ({ ...o, effectiveDate: d }))} />
              </Field>
            </div>
            <div style={{ marginTop: 16 }}><Button type="submit" loading={accepted.isBusy}>Propose promotion orders</Button></div>
          </form>
        </Card>
      )}

      {orders.length > 0 && (
        <Card title={`Promotion orders (${orders.length})`} padding>
          <div style={{ display: "grid", gap: 10 }}>
            {orders.map((o) => {
              const block = o.status === "proposed"
                ? decideBlockReason({ currentUserId, canDecide, proposerIds: [o.proposedBy], subjectUserId: subjectLogins[o.employeeId] ?? null })
                : null;
              return (
                <div key={o.id} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid var(--line)", paddingBottom: 10 }}>
                  <div>
                    <strong>{who(o.employeeId)}</strong>{" "}
                    <StatusPill status={o.status} />
                    <div style={{ fontSize: 12.5, color: "var(--ink2)" }}>
                      Panel position {o.panelPosition}. {gradeNames[o.fromDesigId] ?? "Unknown grade"} to {gradeNames[o.toDesigId] ?? "Unknown grade"}. Order {o.orderRef}, effective {formatIndianDate(o.effectiveDate)}.
                      {o.decisionNote ? ` Note: ${o.decisionNote}` : ""}
                    </div>
                  </div>
                  {o.status === "proposed" && (
                    <div style={{ textAlign: "right" }}>
                      <Button size="sm" variant="secondary" type="button" disabled={block !== null} onClick={() => setTarget(o)}>Approve / reject</Button>
                      {block && <div style={{ fontSize: 11.5, color: "var(--ink2)", marginTop: 4 }}>{block}</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <DecideDialog
        open={target !== null}
        title="Decide promotion order"
        subject={target ? `${who(target.employeeId)}, order ${target.orderRef}. Approving promotes the officer from the effective date.` : ""}
        approveLabel="Approve order"
        onClose={() => setTarget(null)}
        onSubmit={onDecide}
      />
    </>
  );
}
