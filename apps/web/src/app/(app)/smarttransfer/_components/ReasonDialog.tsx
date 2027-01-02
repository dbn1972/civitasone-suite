"use client";

import { ConfirmDialog } from "@/app/_components/ds";

/**
 * A reason-carrying confirmation (reject / cancel). The backend takes a free-string reasonCode (max 64 chars), so the
 * dialog collects one short reason, capped at 64, and passes it through.
 */
export function ReasonDialog({
  open,
  title,
  description,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: (reasonCode: string) => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      danger
      requireReason
      reasonLabel="Reason (short)"
      maxReasonLength={64}
      onCancel={onClose}
      onConfirm={(reason) => onConfirm((reason ?? "").trim())}
    />
  );
}
