"use client";

import { Alert, Card, DataTable } from "@/app/_components/ds";
import { formatMoney } from "@/lib/formatters";
import { humanRule } from "../_data/ruleText";
import type { Entitlement, EntitlementLine } from "../_data/types";

export type PreviewState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: Entitlement };

/** The breakdown table shared by the submit preview and the claim detail screen. */
export function LinesTable({ lines, caption }: { lines: EntitlementLine[]; caption: string }) {
  return (
    <DataTable<EntitlementLine>
      caption={caption}
      columns={[
        { key: "label", label: "Item" },
        { key: "claimedMinor", label: "Claimed", align: "right", render: (r) => formatMoney(r.claimedMinor) },
        { key: "allowedMinor", label: "Allowed", align: "right", render: (r) => formatMoney(r.allowedMinor) },
        { key: "rule", label: "Rule applied", render: (r) => humanRule(r.rule) },
      ]}
      rows={lines}
      emptyTitle="No lines"
      emptyMessage="No entitlement lines to show."
    />
  );
}

export function EntitlementPreview({ state }: { state: PreviewState }) {
  return (
    <Card title="Entitlement preview" padding>
      <div aria-live="polite" style={{ display: "grid", gap: 12 }}>
        {state.kind === "idle" && <p style={{ margin: 0 }}>Choose an employee and complete the details to see what is payable. Nothing is saved by the preview.</p>}
        {state.kind === "loading" && <p style={{ margin: 0 }} role="status">Working out the entitlement…</p>}
        {state.kind === "error" && <Alert variant="danger">{state.message}</Alert>}
        {state.kind === "ready" && (
          <>
            <p style={{ margin: 0 }}>
              Claimed <strong>{formatMoney(state.data.claimedMinor)}</strong> · Entitled <strong>{formatMoney(state.data.entitlementMinor)}</strong>
              {state.data.payLevel ? ` · Pay level ${state.data.payLevel}` : ""}
            </p>
            {state.data.entitledClass && <p style={{ margin: 0 }}>Entitled class: {state.data.entitledClass}</p>}
            {state.data.provisional && (
              <Alert variant="info" role="note">These figures use the platform default rules until your office confirms its own entitlement rules.</Alert>
            )}
            {state.data.issues.length > 0 && (
              <Alert variant="warning" title="This claim can't be accepted as entered">
                <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                  {state.data.issues.map((i) => (<li key={i.code}>{i.message}</li>))}
                </ul>
              </Alert>
            )}
            <LinesTable lines={state.data.lines} caption="Entitlement breakdown" />
          </>
        )}
      </div>
    </Card>
  );
}
