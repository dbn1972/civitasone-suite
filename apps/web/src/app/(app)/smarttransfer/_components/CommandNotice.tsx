"use client";

import { AcceptedNotice, Button } from "@/app/_components/ds";
import type { StCommand } from "../_data/useStCommand";

/** Renders the command lifecycle: submitting / received / still processing / done, or a plain-language rejection. */
export function CommandNotice({ cmd }: { cmd: StCommand }) {
  if (cmd.failure) {
    return (
      <div role="alert" data-accepted-phase="rejected" style={{ fontSize: 13, margin: "8px 0" }}>
        <span>{cmd.failure}</span>
        <Button size="sm" variant="ghost" onClick={cmd.dismiss} style={{ marginInlineStart: 8 }}>
          Dismiss
        </Button>
      </div>
    );
  }
  return <AcceptedNotice {...cmd.noticeProps} />;
}
