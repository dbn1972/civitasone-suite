"use client";

/** Modal record forms that hang off an order: generate order, relieving, joining, appeal. */
import { useState } from "react";
import { Field, Input, Select, Textarea, DateInput } from "@/app/_components/ds";
import { generateOrder, recordJoining, recordRelieving, submitAppeal } from "../_data/client";
import { toIsoInstant } from "../_data/format";
import { appealSchema, joiningSchema, orderSchema, relievingSchema } from "../_data/schemas";
import { useStCommand } from "../_data/useStCommand";
import { CommandNotice } from "./CommandNotice";
import { FormModal } from "./FormModal";
import { zodFieldErrors } from "./forms";

type Opt = { id: string; label: string };

function OrderSelect({ value, onChange, orders }: { value: string; onChange: (v: string) => void; orders: Opt[] }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose an order</option>
      {orders.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

export function GenerateOrderButton({ assignmentId = "", label = "Generate order" }: { assignmentId?: string; label?: string }) {
  const cmd = useStCommand();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ assignmentId, effectiveDate: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});

  function submit() {
    const parsed = orderSchema.safeParse({ assignmentId: f.assignmentId.trim(), effectiveDate: f.effectiveDate });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    setOpen(false);
    void cmd.submit(() => generateOrder(parsed.data));
  }

  return (
    <div>
      <FormModal triggerLabel={label} title="Generate a transfer order" open={open} setOpen={setOpen} onSubmit={submit} submitLabel="Generate order" busy={cmd.isBusy}>
        <Field label="Assignment id" required error={errors.assignmentId} hint="An accepted or locked assignment from an allocation run.">
          <Input value={f.assignmentId} onChange={(e) => setF((p) => ({ ...p, assignmentId: e.target.value }))} autoComplete="off" />
        </Field>
        <Field label="Effective date" required error={errors.effectiveDate}>
          <DateInput value={f.effectiveDate} onChange={(iso) => setF((p) => ({ ...p, effectiveDate: iso }))} />
        </Field>
      </FormModal>
      <CommandNotice cmd={cmd} />
    </div>
  );
}

export function RecordRelievingButton({ orders }: { orders: Opt[] }) {
  const cmd = useStCommand();
  const [open, setOpen] = useState(false);
  const EMPTY = { orderId: "", relievedOn: "", sourceOfficeId: "", relievingOrderRef: "", handedOverTo: "", chargeReportRef: "", lpcRequested: true };
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  function submit() {
    const parsed = relievingSchema.safeParse({
      orderId: f.orderId,
      relievedOn: toIsoInstant(f.relievedOn),
      sourceOfficeId: f.sourceOfficeId.trim(),
      ...(f.relievingOrderRef.trim() ? { relievingOrderRef: f.relievingOrderRef.trim() } : {}),
      handover: { handedOverTo: f.handedOverTo, chargeReportRef: f.chargeReportRef },
      lpcRequested: f.lpcRequested,
    });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    setOpen(false);
    setF(EMPTY);
    void cmd.submit(() => recordRelieving(parsed.data));
  }

  return (
    <div>
      <FormModal triggerLabel="Record relieving" title="Record relieving" open={open} setOpen={setOpen} onSubmit={submit} submitLabel="Record relieving" busy={cmd.isBusy}>
        <Field label="Transfer order" required error={errors.orderId}>
          <OrderSelect value={f.orderId} onChange={(v) => setF((p) => ({ ...p, orderId: v }))} orders={orders} />
        </Field>
        <Field label="Relieved on" required error={errors.relievedOn}>
          <Input type="datetime-local" value={f.relievedOn} onChange={set("relievedOn")} />
        </Field>
        <Field label="Office relieved from (id)" required error={errors.sourceOfficeId}>
          <Input value={f.sourceOfficeId} onChange={set("sourceOfficeId")} autoComplete="off" />
        </Field>
        <Field label="Relieving order reference" error={errors.relievingOrderRef}>
          <Input value={f.relievingOrderRef} onChange={set("relievingOrderRef")} maxLength={120} />
        </Field>
        <Field label="Charge handed over to" required error={errors["handover.handedOverTo"]}>
          <Input value={f.handedOverTo} onChange={set("handedOverTo")} maxLength={200} />
        </Field>
        <Field label="Charge report reference" required error={errors["handover.chargeReportRef"]}>
          <Input value={f.chargeReportRef} onChange={set("chargeReportRef")} maxLength={120} />
        </Field>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
          <input type="checkbox" checked={f.lpcRequested} onChange={(e) => setF((p) => ({ ...p, lpcRequested: e.target.checked }))} />
          Request the last pay certificate (LPC)
        </label>
      </FormModal>
      <CommandNotice cmd={cmd} />
    </div>
  );
}

export function RecordJoiningButton({ orders }: { orders: Opt[] }) {
  const cmd = useStCommand();
  const [open, setOpen] = useState(false);
  const EMPTY = { orderId: "", joinedOn: "", destOfficeId: "", joiningReportRef: "" };
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  function submit() {
    const parsed = joiningSchema.safeParse({
      orderId: f.orderId,
      joinedOn: toIsoInstant(f.joinedOn),
      destOfficeId: f.destOfficeId.trim(),
      joiningReportRef: f.joiningReportRef,
    });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    setOpen(false);
    setF(EMPTY);
    void cmd.submit(() => recordJoining(parsed.data));
  }

  return (
    <div>
      <FormModal triggerLabel="Record joining" title="Record joining" open={open} setOpen={setOpen} onSubmit={submit} submitLabel="Record joining" busy={cmd.isBusy}>
        <Field label="Transfer order" required error={errors.orderId}>
          <OrderSelect value={f.orderId} onChange={(v) => setF((p) => ({ ...p, orderId: v }))} orders={orders} />
        </Field>
        <Field label="Joined on" required error={errors.joinedOn}>
          <Input type="datetime-local" value={f.joinedOn} onChange={set("joinedOn")} />
        </Field>
        <Field label="Office joined (id)" required error={errors.destOfficeId}>
          <Input value={f.destOfficeId} onChange={set("destOfficeId")} autoComplete="off" />
        </Field>
        <Field label="Joining report reference" required error={errors.joiningReportRef}>
          <Input value={f.joiningReportRef} onChange={set("joiningReportRef")} maxLength={120} />
        </Field>
      </FormModal>
      <CommandNotice cmd={cmd} />
    </div>
  );
}

export function NewAppealButton({ orders }: { orders: Opt[] }) {
  const cmd = useStCommand();
  const [open, setOpen] = useState(false);
  const EMPTY = { orderId: "", groundCode: "", statement: "" };
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});

  function submit() {
    const parsed = appealSchema.safeParse(f);
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    setOpen(false);
    setF(EMPTY);
    void cmd.submit(() => submitAppeal(parsed.data));
  }

  return (
    <div>
      <FormModal triggerLabel="File an appeal" title="File an appeal against an order" open={open} setOpen={setOpen} onSubmit={submit} submitLabel="File appeal" busy={cmd.isBusy}>
        <Field label="Transfer order" required error={errors.orderId} hint="Only a published order can be appealed.">
          <OrderSelect value={f.orderId} onChange={(v) => setF((p) => ({ ...p, orderId: v }))} orders={orders} />
        </Field>
        <Field label="Ground for appeal" required error={errors.groundCode} hint="A short ground code, up to 64 characters.">
          <Input value={f.groundCode} onChange={(e) => setF((p) => ({ ...p, groundCode: e.target.value }))} maxLength={64} />
        </Field>
        <Field label="Statement" required error={errors.statement}>
          <Textarea rows={5} value={f.statement} onChange={(e) => setF((p) => ({ ...p, statement: e.target.value }))} maxLength={4000} />
        </Field>
      </FormModal>
      <CommandNotice cmd={cmd} />
    </div>
  );
}
