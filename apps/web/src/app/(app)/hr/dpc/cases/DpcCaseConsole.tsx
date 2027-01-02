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
import { useTranslations } from "next-intl";
import { AcceptedNotice, Alert, Button, Card, DataTable, DateInput, DetailList, EmptyState, Field, Input, Select, Stepper, StatusPill, Textarea } from "@/app/_components/ds";
import { formatIndianDate, todayIST } from "@/lib/formatters";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import type { AcceptedReceipt } from "../../pension/_data/http";
import { DecideDialog } from "../../pension/_components/DecideDialog";
import { decideBlockReason } from "../../pension/_data/guard";
import { decidePromotionOrder, proposePromotionOrder, recordMeeting, submitPanel } from "./_data/client";
import type { DpcCaseDetail, DpcOrder } from "./_data/types";
import { validateMeeting, validateOrder } from "./dpcSchema";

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
  const t = useTranslations("dpc");
  const STEPS = [t("console.stepScreened"), t("console.stepPanel"), t("console.stepMeeting"), t("console.stepOrder"), t("console.stepDecided")];
  const { case: c, candidates, orders } = detail;
  const accepted = useAcceptedWrite<AcceptedReceipt>();
  const step = stepIndex(c.status, orders);
  const who = (id: string) => labels[id] ?? t("console.unknownEmployee");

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
      setPanelError(t("console.panelNeedOne"));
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
        qualifying: t("console.qualYears", { years: x.qualifyingYears.toFixed(1) }),
        apar: x.aparCount === 0 ? t("console.noApars") : t("console.aparSummary", { count: x.aparCount, min: x.aparMinGrade ?? t("console.na"), avg: x.aparAvgGrade ?? t("console.na") }),
        screening: x.eligible ? t("console.eligible") : x.ineligibleReasons.join("; ") || t("console.notEligible"),
        recommendation: x.recommendation,
        position: x.panelPosition == null ? "" : `${x.panelPosition}${x.empanelled ? t("console.empanelledSuffix") : ""}`,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [candidates, labels],
  );

  return (
    <>
      <Card padding>
        <Stepper steps={STEPS} current={step} ariaLabel={t("console.progressLabel")} />
      </Card>
      <AcceptedNotice {...accepted.noticeProps} />

      <Card title={t("console.caseTitle")} padding>
        <DetailList
          items={[
            { label: t("console.lblVacancyYear"), value: c.vacancyYear },
            { label: t("console.lblFeeder"), value: gradeNames[c.feederDesignationId] ?? t("console.unknownGrade") },
            { label: t("console.lblTarget"), value: gradeNames[c.targetDesignationId] ?? t("console.unknownGrade") },
            { label: t("console.lblDepartment"), value: c.departmentId ? (deptNames[c.departmentId] ?? t("console.unknownDepartment")) : t("console.allDepartments") },
            { label: t("console.lblAsOf"), value: formatIndianDate(c.asOf) },
            { label: t("console.lblVacancies"), value: String(c.vacancies) },
            { label: t("console.lblMinService"), value: t("console.yearsValue", { years: c.minQualifyingYears }) },
            { label: t("console.lblAparBenchmark"), value: t("console.benchmarkValue", { grade: c.aparBenchmarkGrade, years: c.aparYears }) },
            { label: t("console.lblStatus"), value: <StatusPill status={c.status} /> },
            c.remarks ? { label: t("console.lblRemarks"), value: c.remarks, wide: true } : null,
          ]}
        />
      </Card>

      <Card title={t("console.candidatesTitle", { count: candidates.length })} padding>
        <DataTable<CandRow>
          columns={[
            { key: "rank", label: t("console.colRank"), align: "right" },
            { key: "officer", label: t("console.colOfficer") },
            { key: "dateInGrade", label: t("console.colInGrade"), cellType: "date" },
            { key: "qualifying", label: t("console.colQualifying"), align: "right" },
            { key: "apar", label: t("console.colApar") },
            { key: "screening", label: t("console.colScreening") },
            { key: "recommendation", label: t("console.colRecommendation"), cellType: "status" },
            { key: "position", label: t("console.colPanelPosition") },
          ]}
          rows={candRows}
          identifyingColumnKey="officer"
          sortable
          pageSize={25}
          emptyIcon="👥"
          emptyTitle={t("console.candEmptyTitle")}
          emptyMessage={t("console.candEmptyMessage")}
        />
      </Card>

      {canMake && (step === 0 || step === 1) && (
        <Card title={t("console.step1Title")} padding>
          {eligible.length === 0 ? (
            <EmptyState icon="🧾" title={t("console.noEligibleTitle")} message={t("console.noEligibleMessage")} />
          ) : (
            <form onSubmit={(e) => void savePanel(e)} noValidate>
              <p style={{ fontSize: 12.5, color: "var(--ink2)", marginTop: 0 }}>
                {t("console.panelHelp")}
              </p>
              {panelError && <Alert variant="danger">{panelError}</Alert>}
              <div style={{ display: "grid", gap: 10 }}>
                {eligible.map((x) => (
                  <div key={x.employeeId} style={{ display: "grid", gap: 10, gridTemplateColumns: "minmax(200px, 1fr) minmax(200px, 2fr)", alignItems: "end" }}>
                    <Field label={t("console.rankLabel", { rank: x.seniorityRank, name: who(x.employeeId) })}>
                      <Select value={panel[x.employeeId]?.rec ?? ""} onChange={(e) => setPanel((p) => ({ ...p, [x.employeeId]: { rec: e.target.value, remarks: p[x.employeeId]?.remarks ?? "" } }))}>
                        <option value="">{t("console.noRecommendation")}</option>
                        <option value="fit">{t("console.fit")}</option>
                        <option value="unfit">{t("console.unfit")}</option>
                        <option value="deferred">{t("console.deferred")}</option>
                      </Select>
                    </Field>
                    <Field label={t("console.remarksOptional")}>
                      <Input maxLength={1000} value={panel[x.employeeId]?.remarks ?? ""} onChange={(e) => setPanel((p) => ({ ...p, [x.employeeId]: { rec: p[x.employeeId]?.rec ?? "", remarks: e.target.value } }))} />
                    </Field>
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 16 }}><Button type="submit" loading={accepted.isBusy}>{t("console.savePanel")}</Button></div>
            </form>
          )}
        </Card>
      )}

      {canMake && step === 1 && (
        <Card title={t("console.step2Title")} padding>
          <form onSubmit={(e) => void saveMeeting(e)} noValidate>
            <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
              <Field label={t("console.meetingDate")} required {...(meetingErrors.meetingDate ? { error: meetingErrors.meetingDate } : {})}>
                <DateInput value={meeting.meetingDate} onChange={(d) => setMeeting((m) => ({ ...m, meetingDate: d }))} max={todayIST()} />
              </Field>
              <Field label={t("console.venueOptional")} {...(meetingErrors.venue ? { error: meetingErrors.venue } : {})}>
                <Input value={meeting.venue} onChange={(e) => setMeeting((m) => ({ ...m, venue: e.target.value }))} />
              </Field>
              <Field label={t("console.chairperson")} required {...(meetingErrors.chairperson ? { error: meetingErrors.chairperson } : {})}>
                <Input value={meeting.chairperson} onChange={(e) => setMeeting((m) => ({ ...m, chairperson: e.target.value }))} />
              </Field>
              <Field label={t("console.membersLabel")} required hint={t("console.membersHint")} {...(meetingErrors.members ? { error: meetingErrors.members } : {})}>
                <Textarea rows={4} value={meeting.members} onChange={(e) => setMeeting((m) => ({ ...m, members: e.target.value }))} />
              </Field>
            </div>
            <div style={{ marginTop: 12 }}>
              <Field label={t("console.minutes")} required hint={t("console.minutesHint")} {...(meetingErrors.minutes ? { error: meetingErrors.minutes } : {})}>
                <Textarea rows={5} value={meeting.minutes} onChange={(e) => setMeeting((m) => ({ ...m, minutes: e.target.value }))} />
              </Field>
            </div>
            <div style={{ marginTop: 16 }}><Button type="submit" loading={accepted.isBusy}>{t("console.recordMeeting")}</Button></div>
          </form>
        </Card>
      )}

      {c.meetingDate && (
        <Card title={t("console.meetingRecordTitle")} padding>
          <DetailList
            items={[
              { label: t("console.meetingDate"), value: formatIndianDate(c.meetingDate) },
              c.venue ? { label: t("console.lblVenue"), value: c.venue } : null,
              c.chairperson ? { label: t("console.chairperson"), value: c.chairperson } : null,
              { label: t("console.lblMembers"), value: c.members.join(", ") || t("console.noneRecorded"), wide: true },
              c.minutes ? { label: t("console.minutes"), value: c.minutes, wide: true } : null,
            ]}
          />
        </Card>
      )}

      {canMake && step === 2 && (
        <Card title={t("console.step3Title")} padding>
          <p style={{ fontSize: 12.5, color: "var(--ink2)", marginTop: 0 }}>
            {t("console.orderHelp")}
          </p>
          <form onSubmit={(e) => void saveOrder(e)} noValidate>
            <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
              <Field label={t("console.orderRef")} required {...(orderErrors.orderRef ? { error: orderErrors.orderRef } : {})}>
                <Input value={order.orderRef} onChange={(e) => setOrder((o) => ({ ...o, orderRef: e.target.value }))} />
              </Field>
              <Field label={t("console.effectiveDate")} required {...(orderErrors.effectiveDate ? { error: orderErrors.effectiveDate } : {})}>
                <DateInput value={order.effectiveDate} onChange={(d) => setOrder((o) => ({ ...o, effectiveDate: d }))} />
              </Field>
            </div>
            <div style={{ marginTop: 16 }}><Button type="submit" loading={accepted.isBusy}>{t("console.proposeOrders")}</Button></div>
          </form>
        </Card>
      )}

      {orders.length > 0 && (
        <Card title={t("console.ordersTitle", { count: orders.length })} padding>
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
                      {t("console.orderSummary", {
                        position: o.panelPosition,
                        from: gradeNames[o.fromDesigId] ?? t("console.unknownGrade"),
                        to: gradeNames[o.toDesigId] ?? t("console.unknownGrade"),
                        ref: o.orderRef,
                        date: formatIndianDate(o.effectiveDate),
                      })}
                      {o.decisionNote ? t("console.orderNote", { note: o.decisionNote }) : ""}
                    </div>
                  </div>
                  {o.status === "proposed" && (
                    <div style={{ textAlign: "right" }}>
                      <Button size="sm" variant="secondary" type="button" disabled={block !== null} onClick={() => setTarget(o)}>{t("console.approveReject")}</Button>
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
        title={t("console.decideTitle")}
        subject={target ? t("console.decideSubject", { name: who(target.employeeId), ref: target.orderRef }) : ""}
        approveLabel={t("console.approveOrder")}
        onClose={() => setTarget(null)}
        onSubmit={onDecide}
      />
    </>
  );
}
