"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Card, Field, Input, Select, Textarea } from "@/app/_components/ds";
import { counselPreference, executeDraw, submitPreference } from "../_data/client";
import { toIsoInstant } from "../_data/format";
import { counselSchema, drawSchema, preferenceSchema } from "../_data/schemas";
import { useStCommand } from "../_data/useStCommand";
import { CommandNotice } from "./CommandNotice";
import { FormModal } from "./FormModal";
import { PostField } from "./PostField";
import { RankEditor, toItems } from "./RankEditor";
import { zodFieldErrors } from "./forms";

type Opt = { id: string; label: string };

/** Rank-order submission of an employee's post preferences against one transfer request. */
export function PreferenceForm({ requests }: { requests: Opt[] }) {
  const cmd = useStCommand();
  const [requestId, setRequestId] = useState("");
  const [postIds, setPostIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  function submit() {
    const parsed = preferenceSchema.safeParse({ requestId, items: toItems(postIds) });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    void cmd.submit(() => submitPreference(parsed.data));
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      style={{ display: "grid", gap: 16 }}
    >
      <Card title="Transfer request" padding>
        <div style={{ maxWidth: 560 }}>
          <Field label="Request these preferences belong to" required error={errors.requestId}>
            <Select value={requestId} onChange={(e) => setRequestId(e.target.value)}>
              <option value="">Choose a request</option>
              {requests.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>
      <Card title="Posts, most wanted first" padding>
        <div style={{ maxWidth: 560 }}>
          <RankEditor postIds={postIds} onChange={setPostIds} error={errors.items} />
        </div>
      </Card>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <Button type="submit" variant="primary" disabled={cmd.isBusy}>
          Submit preferences
        </Button>
        <Link className="btn ghost" href="/smarttransfer/preferences">
          Back to preferences
        </Link>
      </div>
      <CommandNotice cmd={cmd} />
    </form>
  );
}

/** Record a counselling session on a submitted preference list; "revised" carries the replacement ranking. */
export function CounselForm({ preferenceId, status }: { preferenceId: string; status: string }) {
  const cmd = useStCommand();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ sessionOn: "", outcome: "confirmed", notes: "" });
  const [revised, setRevised] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const canCounsel = status === "submitted" || status === "counselled";

  function submit() {
    const parsed = counselSchema.safeParse({
      sessionOn: toIsoInstant(f.sessionOn),
      outcome: f.outcome,
      ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
      ...(f.outcome === "revised" ? { revisedItems: toItems(revised) } : {}),
    });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    setOpen(false);
    void cmd.submit(() => counselPreference(preferenceId, parsed.data));
  }

  return (
    <div>
      <FormModal triggerLabel="Record counselling" title="Record a counselling session" open={open} setOpen={setOpen} onSubmit={submit} submitLabel="Record session" busy={cmd.isBusy} triggerDisabled={!canCounsel}>
        <Field label="Session held on" required error={errors.sessionOn}>
          <Input type="datetime-local" value={f.sessionOn} onChange={(e) => setF((p) => ({ ...p, sessionOn: e.target.value }))} />
        </Field>
        <Field label="Outcome" required error={errors.outcome}>
          <Select value={f.outcome} onChange={(e) => setF((p) => ({ ...p, outcome: e.target.value }))}>
            <option value="confirmed">Preferences confirmed</option>
            <option value="revised">Preferences revised</option>
          </Select>
        </Field>
        {f.outcome === "revised" && <RankEditor postIds={revised} onChange={setRevised} error={errors.revisedItems} />}
        <Field label="Notes" error={errors.notes}>
          <Textarea rows={3} value={f.notes} onChange={(e) => setF((p) => ({ ...p, notes: e.target.value }))} maxLength={2000} />
        </Field>
      </FormModal>
      {!canCounsel && <p style={{ fontSize: 12.5, color: "var(--ink2)" }}>Counselling applies to a submitted preference list.</p>}
      <CommandNotice cmd={cmd} />
    </div>
  );
}

/** Run a deterministic, seeded draw for an over-subscribed post. */
export function NewDrawButton({ cycles }: { cycles: Opt[] }) {
  const cmd = useStCommand();
  const [open, setOpen] = useState(false);
  const EMPTY = { cycleId: "", postId: "", vacancies: "", seed: "" };
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});

  function submit() {
    const parsed = drawSchema.safeParse({
      cycleId: f.cycleId,
      postId: f.postId.trim(),
      vacancies: f.vacancies ? Number(f.vacancies) : undefined,
      ...(f.seed.trim() ? { seed: Number(f.seed) } : {}),
    });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    setOpen(false);
    setF(EMPTY);
    void cmd.submit(() => executeDraw(parsed.data));
  }

  return (
    <div>
      <FormModal triggerLabel="Run a draw" title="Run a draw for a contested post" open={open} setOpen={setOpen} onSubmit={submit} submitLabel="Run draw" busy={cmd.isBusy}>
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
        <Field label="Post" required error={errors.postId}>
          <PostField value={f.postId} onChange={(id) => setF((p) => ({ ...p, postId: id }))} />
        </Field>
        <Field label="Vacancies" required error={errors.vacancies}>
          <Input inputMode="numeric" value={f.vacancies} onChange={(e) => setF((p) => ({ ...p, vacancies: e.target.value }))} />
        </Field>
        <Field label="Seed" error={errors.seed} hint="Optional. Re-using a seed reproduces the same draw.">
          <Input inputMode="numeric" value={f.seed} onChange={(e) => setF((p) => ({ ...p, seed: e.target.value }))} />
        </Field>
      </FormModal>
      <CommandNotice cmd={cmd} />
    </div>
  );
}
