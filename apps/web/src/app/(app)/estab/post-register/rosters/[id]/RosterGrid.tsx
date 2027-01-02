"use client";

import { useEffect, useState } from "react";
import {
  AcceptedNotice,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  DateInput,
  Field,
  Input,
  Modal,
  Select,
  StatusPill,
  SummaryStrip,
} from "@/app/_components/ds";
import { formatIndianDate, todayIST } from "@/lib/formatters";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { carryForwardPoint, fillRosterPoint, markPointBacklog } from "../../_data/client";
import { humanizeToken, pointActions, ROSTER_MODEL_LABEL, type Cadre, type Post, type RosterCategoryRow, type RosterDetail, type RosterPoint } from "../../_data/types";

type PointRow = RosterPoint & Record<string, unknown>;
type CategoryRow = RosterCategoryRow & Record<string, unknown>;
type Dialog = { kind: "fill" | "backlog" | "carry"; point: RosterPoint } | null;

export function validateFill(incumbentRef: string, filledOn: string): Record<string, string> {
  const e: Record<string, string> = {};
  const len = incumbentRef.trim().length;
  if (len < 2 || len > 200) e.incumbentRef = "Enter who fills this point (2 to 200 characters).";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(filledOn)) e.filledOn = "Pick the date the point was filled.";
  return e;
}

export function validateFromYear(value: string): string | null {
  const n = Number(value);
  return /^\d{4}$/.test(value.trim()) && n >= 1950 && n <= 2100 ? null : "Enter a year between 1950 and 2100.";
}

export function RosterGrid({
  detail,
  cadre,
  posts,
  canWrite,
}: {
  detail: RosterDetail;
  cadre: Cadre | null;
  posts: Post[];
  canWrite: boolean;
}) {
  const { roster, points, report } = detail;
  const accepted = useAcceptedWrite<unknown>();
  const [dialog, setDialog] = useState<Dialog>(null);

  useEffect(() => {
    if (dialog && ["accepted", "confirmed", "timed_out"].includes(accepted.phase)) setDialog(null);
  }, [accepted.phase, dialog]);

  const t = report.totals;
  return (
    <>
      <Card title={roster.name} padding>
        <SummaryStrip
          ariaLabel="Roster summary"
          items={[
            { label: ROSTER_MODEL_LABEL[roster.model] ?? roster.model, value: roster.totalPoints },
            { label: "cadre", value: cadre?.name ?? "Unknown" },
            { label: "filled", value: t.filled, tone: "good" },
            { label: "vacant", value: t.vacant },
            { label: "backlog", value: t.backlog, tone: t.backlog > 0 ? "warn" : "neutral" },
            { label: "carried forward", value: t.carriedForward },
            report.nextPoint !== null ? { label: "next point to fill", value: report.nextPoint } : null,
          ]}
        />
        <div style={{ marginTop: 12 }}>
          <DataTable<CategoryRow>
            caption="Roster by category"
            rows={report.byCategory as CategoryRow[]}
            rowKey={(r) => String(r.category)}
            emptyTitle="No points"
            columns={[
              { key: "category", label: "Category" },
              { key: "total", label: "Points", align: "right" },
              { key: "filled", label: "Filled", align: "right" },
              { key: "vacant", label: "Vacant", align: "right" },
              { key: "backlog", label: "Backlog", align: "right" },
              { key: "carriedForward", label: "Carried forward", align: "right" },
            ]}
          />
        </div>
      </Card>

      <AcceptedNotice {...accepted.noticeProps} message="Your change was received and will show on the roster shortly." />

      <Card title={`Roster points (${points.length})`} padding>
        <DataTable<PointRow>
          caption="Roster points"
          rows={points as PointRow[]}
          rowKey={(r) => r.pointNo}
          sortable
          filterable
          filterPlaceholder="Search points"
          pageSize={50}
          emptyTitle="No points"
          columns={[
            { key: "pointNo", label: "Point" },
            { key: "category", label: "Category" },
            { key: "status", label: "Status", render: (r) => <StatusPill status={r.status} label={humanizeToken(r.status)} /> },
            { key: "incumbentRef", label: "Filled by", render: (r) => r.incumbentRef ?? "" },
            { key: "filledOn", label: "Filled on", render: (r) => (r.filledOn ? formatIndianDate(r.filledOn) : "") },
            { key: "carriedFromYear", label: "Carried from", render: (r) => (r.carriedFromYear ? String(r.carriedFromYear) : "") },
            ...(canWrite
              ? [
                  {
                    key: "postId" as const,
                    label: "Actions",
                    sortable: false,
                    csvExclude: true,
                    render: (r: PointRow) => {
                      const a = pointActions(r);
                      return (
                        <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                          {a.fill && (
                            <Button size="sm" variant="ghost" aria-label={`Fill point ${r.pointNo}`} onClick={() => setDialog({ kind: "fill", point: r })}>
                              Fill
                            </Button>
                          )}
                          {a.backlog && (
                            <Button size="sm" variant="ghost" aria-label={`Mark point ${r.pointNo} as backlog`} onClick={() => setDialog({ kind: "backlog", point: r })}>
                              Mark backlog
                            </Button>
                          )}
                          {a.carryForward && (
                            <Button size="sm" variant="ghost" aria-label={`Carry point ${r.pointNo} forward`} onClick={() => setDialog({ kind: "carry", point: r })}>
                              Carry forward
                            </Button>
                          )}
                        </span>
                      );
                    },
                  },
                ]
              : []),
          ]}
        />
      </Card>

      <FillDialog
        open={dialog?.kind === "fill"}
        point={dialog?.point ?? null}
        posts={posts}
        busy={accepted.isBusy}
        error={accepted.error}
        onCancel={() => setDialog(null)}
        onSubmit={(input) => dialog && void accepted.run(() => fillRosterPoint(roster.id, dialog.point.pointNo, input))}
      />
      <ConfirmDialog
        open={dialog?.kind === "backlog"}
        title={`Mark point ${dialog?.point.pointNo ?? ""} as backlog?`}
        description={`This ${dialog?.point.category ?? ""} reserved point was not filled in its turn and is recorded as a backlog vacancy.`}
        confirmLabel="Mark as backlog"
        busy={accepted.isBusy}
        {...(accepted.error ? { errorMessage: accepted.error } : {})}
        onConfirm={() => dialog && void accepted.run(() => markPointBacklog(roster.id, dialog.point.pointNo))}
        onCancel={() => setDialog(null)}
      />
      <CarryDialog
        open={dialog?.kind === "carry"}
        point={dialog?.point ?? null}
        busy={accepted.isBusy}
        error={accepted.error}
        onCancel={() => setDialog(null)}
        onSubmit={(year) => dialog && void accepted.run(() => carryForwardPoint(roster.id, dialog.point.pointNo, year))}
      />
    </>
  );
}

function FillDialog({
  open,
  point,
  posts,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  point: RosterPoint | null;
  posts: Post[];
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (input: { incumbentRef: string; filledOn: string; postId?: string }) => void;
}) {
  const [incumbentRef, setIncumbentRef] = useState("");
  const [filledOn, setFilledOn] = useState(todayIST());
  const [postId, setPostId] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setIncumbentRef("");
      setFilledOn(todayIST());
      setPostId("");
      setErrors({});
    }
  }, [open]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const found = validateFill(incumbentRef, filledOn);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    onSubmit({ incumbentRef: incumbentRef.trim(), filledOn, ...(postId ? { postId } : {}) });
  }

  return (
    <Modal open={open} onClose={onCancel} title={`Fill point ${point?.pointNo ?? ""} (${point?.category ?? ""})`}>
      <form onSubmit={submit} noValidate>
        <Field label="Filled by (name or employee reference)" required error={errors.incumbentRef}>
          <Input value={incumbentRef} onChange={(e) => setIncumbentRef(e.target.value)} maxLength={200} />
        </Field>
        <Field label="Filled on" required error={errors.filledOn}>
          <DateInput value={filledOn} onChange={setFilledOn} />
        </Field>
        <Field label="Against post (optional)">
          <Select value={postId} onChange={(e) => setPostId(e.target.value)}>
            <option value="">Not linked to a post</option>
            {posts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.postNumber} - {p.designation}
              </option>
            ))}
          </Select>
        </Field>
        {error && (
          <p role="alert" style={{ color: "var(--bad)", fontSize: 13 }}>
            {error}
          </p>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Fill point
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CarryDialog({
  open,
  point,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  point: RosterPoint | null;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (year: number) => void;
}) {
  const [year, setYear] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setYear(String(Number(todayIST().slice(0, 4)) - 1));
      setErr(null);
    }
  }, [open]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const bad = validateFromYear(year);
    setErr(bad);
    if (!bad) onSubmit(Number(year));
  }

  return (
    <Modal open={open} onClose={onCancel} title={`Carry point ${point?.pointNo ?? ""} forward`}>
      <form onSubmit={submit} noValidate>
        <Field label="Backlog arose in year" required error={err ?? undefined} hint="The year in which this reserved vacancy was first left unfilled">
          <Input inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} maxLength={4} />
        </Field>
        {error && (
          <p role="alert" style={{ color: "var(--bad)", fontSize: 13 }}>
            {error}
          </p>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Carry forward
          </Button>
        </div>
      </form>
    </Modal>
  );
}
