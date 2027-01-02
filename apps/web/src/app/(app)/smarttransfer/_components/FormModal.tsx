"use client";

import type { FormEvent, ReactNode } from "react";
import { Button, Modal } from "@/app/_components/ds";

/** A trigger button + a modal form. The caller owns `open` and the submit handler (validate, then submit the command). */
export function FormModal({
  triggerLabel,
  title,
  open,
  setOpen,
  onSubmit,
  submitLabel,
  busy,
  triggerVariant = "primary",
  triggerDisabled,
  children,
}: {
  triggerLabel: string;
  title: string;
  open: boolean;
  setOpen: (o: boolean) => void;
  onSubmit: () => void;
  submitLabel: string;
  busy?: boolean;
  triggerVariant?: "primary" | "secondary";
  triggerDisabled?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <Button variant={triggerVariant} disabled={!!busy || !!triggerDisabled} onClick={() => setOpen(true)}>
        {triggerLabel}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={title} size="lg">
        <form
          noValidate
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            onSubmit();
          }}
          style={{ display: "grid", gap: 12 }}
        >
          {children}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!!busy}>
              {submitLabel}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
