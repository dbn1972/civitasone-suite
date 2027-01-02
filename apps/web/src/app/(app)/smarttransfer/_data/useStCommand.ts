"use client";

/**
 * useStCommand — the 202-command convention for SmartTransfer writes. `submit(fn)` runs the POST (which answers 202
 * { commandId }), then polls GET /commands/:commandId (404 COMMAND_PENDING while in flight, 200 terminal
 * { status, code }) through the shared useAcceptedWrite. A terminal rejected/failed command is surfaced as a plain
 * -language failure, never as "Done". A command that never reaches a terminal state ends in the honest
 * "still processing" state with a manual refresh.
 */
import { useCallback, useState } from "react";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { fetchCommandStatus } from "./client";
import { failureOf } from "./outcomes";
import type { Accepted, CommandStatus } from "./types";

export function useStCommand() {
  const [failure, setFailure] = useState<string | null>(null);

  const accepted = useAcceptedWrite<Accepted, CommandStatus | null>({
    poll: (r) => fetchCommandStatus(r.commandId),
    isDone: (p) => p !== null,
    onConfirmed: (p) => {
      if (p) setFailure(failureOf(p));
    },
    maxAttempts: 8,
    initialDelayMs: 600,
  });

  const { run, reset } = accepted;

  const submit = useCallback(
    (fn: () => Promise<Accepted>) => {
      setFailure(null);
      return run(fn);
    },
    [run],
  );

  const dismiss = useCallback(() => {
    setFailure(null);
    reset();
  }, [reset]);

  return {
    submit,
    dismiss,
    isBusy: accepted.isBusy,
    phase: accepted.phase,
    error: accepted.error,
    failure,
    noticeProps: { ...accepted.noticeProps, onDismiss: dismiss },
  };
}

export type StCommand = ReturnType<typeof useStCommand>;
