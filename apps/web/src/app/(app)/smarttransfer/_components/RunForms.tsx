"use client";

import { useState } from "react";
import { Button, DataTable, Field, Input, Modal, Select } from "@/app/_components/ds";
import { formatShortId } from "@/lib/formatters";
import { acceptAssignment, createScenario, lockAssignment, overrideAssignment, startRun } from "../_data/client";
import { humanize } from "../_data/format";
import { overrideSchema, runSchema, scenarioSchema } from "../_data/schemas";
import type { Assignment } from "../_data/types";
import { useStCommand } from "../_data/useStCommand";
import { CommandNotice } from "./CommandNotice";
import { FormModal } from "./FormModal";
import { PostField } from "./PostField";
import { zodFieldErrors } from "./forms";

type Opt = { id: string; label: string };

/** Scenario = a named set of vacancies per post that an allocation run solves against. */
export function NewScenarioButton({ cycles }: { cycles: Opt[] }) {
  const cmd = useStCommand();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ cycleId: "", name: "" });
  const [lines, setLines] = useState<Array<{ postId: string; vacancies: number }>>([]);
  const [draft, setDraft] = useState({ postId: "", vacancies: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});

  function addLine() {
    const vac = Number(draft.vacancies);
    if (!draft.postId.trim() || !Number.isInteger(vac) || vac < 0) {
      setErrors((e) => ({ ...e, capacity: "Choose a post and enter whole vacancies (0 or more)." }));
      return;
    }
    setErrors((e) => {
        const next = { ...e };
        delete next.capacity;
        return next;
      });
    setLines((l) => [...l.filter((x) => x.postId !== draft.postId.trim()), { postId: draft.postId.trim(), vacancies: vac }]);
    setDraft({ postId: "", vacancies: "" });
  }

  function submit() {
    const parsed = scenarioSchema.safeParse({
      cycleId: f.cycleId,
      name: f.name,
      capacity: Object.fromEntries(lines.map((l) => [l.postId, l.vacancies])),
    });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    setOpen(false);
    setF({ cycleId: "", name: "" });
    setLines([]);
    void cmd.submit(() => createScenario(parsed.data));
  }

  return (
    <div>
      <FormModal triggerLabel="New scenario" title="New allocation scenario" open={open} setOpen={setOpen} onSubmit={submit} submitLabel="Create scenario" busy={cmd.isBusy}>
        <Field label="Transfer cycle" required error={errors.cycleId}>
          <Select value={f.cycleId} onChange={(e) => setF((p) => ({ ...p, cycleId: e.target.value }))}>
            <option value="">Choose a cycle</option>
            {cycles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Scenario name" required error={errors.name}>
          <Input value={f.name} onChange={(e) => setF((p) => ({ ...p, name: e.target.value }))} maxLength={200} />
        </Field>
        <Field label="Post" error={errors.capacity}>
          <PostField value={draft.postId} onChange={(id) => setDraft((d) => ({ ...d, postId: id }))} />
        </Field>
        <Field label="Vacancies for that post">
          <Input inputMode="numeric" value={draft.vacancies} onChange={(e) => setDraft((d) => ({ ...d, vacancies: e.target.value }))} />
        </Field>
        <div>
          <Button type="button" variant="secondary" size="sm" onClick={addLine}>
            Add to scenario
          </Button>
        </div>
        {lines.length > 0 && (
          <ul aria-label="Vacancies in this scenario" style={{ margin: 0, paddingInlineStart: 20, fontSize: 13 }}>
            {lines.map((l) => (
              <li key={l.postId}>
                Post {formatShortId(l.postId)}: {l.vacancies} vacanc{l.vacancies === 1 ? "y" : "ies"}{" "}
                <Button type="button" variant="ghost" size="sm" onClick={() => setLines((ls) => ls.filter((x) => x.postId !== l.postId))}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </FormModal>
      <CommandNotice cmd={cmd} />
    </div>
  );
}

/** Start an allocation run for a scenario. The run is solved asynchronously; its result appears on the run page. */
export function NewRunButton({ scenarios }: { scenarios: Opt[] }) {
  const cmd = useStCommand();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ scenarioId: "", seed: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});

  function submit() {
    const parsed = runSchema.safeParse({ scenarioId: f.scenarioId, ...(f.seed.trim() ? { seed: Number(f.seed) } : {}) });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    setOpen(false);
    setF({ scenarioId: "", seed: "" });
    void cmd.submit(() => startRun(parsed.data));
  }

  return (
    <div>
      <FormModal triggerLabel="Start a run" title="Start an allocation run" open={open} setOpen={setOpen} onSubmit={submit} submitLabel="Start run" busy={cmd.isBusy}>
        <Field label="Scenario" required error={errors.scenarioId}>
          <Select value={f.scenarioId} onChange={(e) => setF((p) => ({ ...p, scenarioId: e.target.value }))}>
            <option value="">Choose a scenario</option>
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Seed" error={errors.seed} hint="Optional. Re-using a seed reproduces the same allocation.">
          <Input inputMode="numeric" value={f.seed} onChange={(e) => setF((p) => ({ ...p, seed: e.target.value }))} />
        </Field>
      </FormModal>
      <CommandNotice cmd={cmd} />
    </div>
  );
}

type Row = Record<string, unknown> & { id: string };

/** Assignments of one run with accept / override / lock actions (the service enforces the state rules). */
export function AssignmentsTable({ assignments }: { assignments: Assignment[] }) {
  const cmd = useStCommand();
  const [overrideFor, setOverrideFor] = useState<string | null>(null);
  const [o, setO] = useState({ postId: "", reasonCode: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const rows: Row[] = assignments.map((a) => ({
    id: a.id,
    ref: formatShortId(a.id),
    employee: formatShortId(a.employeeId),
    post: formatShortId(a.postId),
    rank: a.rank ?? "—",
    source: humanize(a.source),
    status: a.status,
    overridden: a.overridden ? "Yes" : "No",
    a,
  }));

  function doOverride() {
    const parsed = overrideSchema.safeParse({ postId: o.postId.trim(), reasonCode: o.reasonCode });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    const id = overrideFor as string;
    setErrors({});
    setOverrideFor(null);
    setO({ postId: "", reasonCode: "" });
    void cmd.submit(() => overrideAssignment(id, parsed.data));
  }

  return (
    <div>
      <CommandNotice cmd={cmd} />
      <DataTable
        columns={[
          { key: "ref", label: "Assignment" },
          { key: "employee", label: "Employee" },
          { key: "post", label: "Post" },
          { key: "rank", label: "Choice" },
          { key: "source", label: "Source", hideOnMobile: true },
          { key: "status", label: "Status", cellType: "status" },
          { key: "overridden", label: "Overridden", hideOnMobile: true },
          {
            key: "id",
            label: "Actions",
            csvExclude: true,
            render: (r: Row) => {
              const a = r.a as Assignment;
              return (
                <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
                  <Button size="sm" variant="secondary" disabled={cmd.isBusy || a.status !== "proposed"} onClick={() => void cmd.submit(() => acceptAssignment(a.id))}>
                    Accept
                  </Button>
                  <Button size="sm" variant="ghost" disabled={cmd.isBusy || (a.status !== "proposed" && a.status !== "accepted")} onClick={() => setOverrideFor(a.id)}>
                    Override
                  </Button>
                  <Button size="sm" variant="ghost" disabled={cmd.isBusy || a.status !== "accepted"} onClick={() => void cmd.submit(() => lockAssignment(a.id))}>
                    Lock
                  </Button>
                </span>
              );
            },
          },
        ]}
        rows={rows}
        emptyTitle="No assignments yet"
        emptyMessage="The run has not proposed any assignments. If it is still solving, refresh in a moment."
      />
      <Modal open={overrideFor !== null} onClose={() => setOverrideFor(null)} title="Override this assignment" size="md">
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            doOverride();
          }}
          style={{ display: "grid", gap: 12 }}
        >
          <Field label="Assign to post" required error={errors.postId}>
            <PostField value={o.postId} onChange={(id) => setO((p) => ({ ...p, postId: id }))} />
          </Field>
          <Field label="Reason" required error={errors.reasonCode} hint="A short reason code, up to 64 characters.">
            <Input value={o.reasonCode} onChange={(e) => setO((p) => ({ ...p, reasonCode: e.target.value }))} maxLength={64} />
          </Field>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={() => setOverrideFor(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Override
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
