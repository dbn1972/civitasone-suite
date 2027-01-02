"use client";

import { useState } from "react";
import { Button, Field, Input } from "@/app/_components/ds";
import { createCycle, openCycle } from "../_data/client";
import { toIsoInstant } from "../_data/format";
import { cycleSchema } from "../_data/schemas";
import { useStCommand } from "../_data/useStCommand";
import { CommandNotice } from "./CommandNotice";
import { FormModal } from "./FormModal";
import { zodFieldErrors } from "./forms";

const EMPTY = { name: "", movementTypeId: "", opensAt: "", freezesAt: "", closesAt: "" };

export function NewCycleButton() {
  const cmd = useStCommand();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  function submit() {
    const parsed = cycleSchema.safeParse({
      name: f.name,
      movementTypeId: f.movementTypeId.trim(),
      calendar: { opensAt: toIsoInstant(f.opensAt), freezesAt: toIsoInstant(f.freezesAt), closesAt: toIsoInstant(f.closesAt) },
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setOpen(false);
    setF(EMPTY);
    void cmd.submit(() => createCycle(parsed.data));
  }

  return (
    <div>
      <FormModal triggerLabel="New cycle" title="New transfer cycle" open={open} setOpen={setOpen} onSubmit={submit} submitLabel="Create cycle" busy={cmd.isBusy}>
        <Field label="Cycle name" required error={errors.name}>
          <Input value={f.name} onChange={set("name")} maxLength={200} placeholder="General transfers 2027" />
        </Field>
        <Field
          label="Movement type id"
          required
          error={errors.movementTypeId}
          hint="The movement type's id. There is no movement-type list yet, so paste it here."
        >
          <Input value={f.movementTypeId} onChange={set("movementTypeId")} placeholder="UUID" autoComplete="off" />
        </Field>
        <Field label="Opens" required error={errors["calendar.opensAt"]}>
          <Input type="datetime-local" value={f.opensAt} onChange={set("opensAt")} />
        </Field>
        <Field label="Freezes (no more changes)" required error={errors["calendar.freezesAt"]}>
          <Input type="datetime-local" value={f.freezesAt} onChange={set("freezesAt")} />
        </Field>
        <Field label="Closes" required error={errors["calendar.closesAt"]}>
          <Input type="datetime-local" value={f.closesAt} onChange={set("closesAt")} />
        </Field>
      </FormModal>
      <CommandNotice cmd={cmd} />
    </div>
  );
}

export function OpenCycleButton({ cycleId, status }: { cycleId: string; status: string }) {
  const cmd = useStCommand();
  const canOpen = status === "draft";
  return (
    <div>
      <Button variant="primary" disabled={cmd.isBusy || !canOpen} onClick={() => void cmd.submit(() => openCycle(cycleId))}>
        Open cycle
      </Button>
      {!canOpen && <p style={{ fontSize: 12.5, color: "var(--ink2)" }}>Only a cycle that hasn&apos;t opened yet can be opened.</p>}
      <CommandNotice cmd={cmd} />
    </div>
  );
}
