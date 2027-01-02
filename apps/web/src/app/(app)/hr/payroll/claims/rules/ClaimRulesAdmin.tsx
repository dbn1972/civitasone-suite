"use client";

import { useMemo, useState } from "react";
import { AcceptedNotice, Alert, Button, Card, DataTable, Field, Input, Modal, Textarea } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { formatMoney } from "@/lib/formatters";
import { minorToRupeesInput } from "@/lib/money";
import { useWriteError } from "../../govt-advances/_data/usePayrollWriteError";
import { setClaimRule } from "../_data/client";
import type { ClaimRuleRow } from "../_data/types";
import { RULE_META, RULE_ORDER, validateBands, validateChangeReason, type BandDraft, type RuleUnit } from "../_data/validation";

type BandRow = { key: string; levels: string; amount: string };

function draftsFor(rows: ClaimRuleRow[], unit: RuleUnit): BandDraft[] {
  if (rows.length === 0) return [{ from: "1", to: "18", value: "", text: "" }];
  return [...rows]
    .sort((a, b) => a.payLevelFrom - b.payLevelFrom)
    .map((r) => ({
      from: String(r.payLevelFrom),
      to: String(r.payLevelTo),
      value: r.value === null ? "" : unit === "money" ? minorToRupeesInput(r.value) : String(r.value),
      text: r.textValue ?? "",
    }));
}

function describe(r: ClaimRuleRow, unit: RuleUnit): string {
  if (unit === "text") return r.textValue ?? "—";
  if (r.value === null) return r.textValue ?? "No limit";
  return unit === "money" ? formatMoney(r.value) : String(r.value);
}

export function ClaimRulesAdmin({ rules }: { rules: ClaimRuleRow[] }) {
  const accepted = useAcceptedWrite();
  const writeError = useWriteError("entitlement rule");
  const [code, setCode] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<BandDraft[]>([]);
  const [reason, setReason] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const byCode = useMemo(() => {
    const map = new Map<string, ClaimRuleRow[]>();
    for (const r of rules) map.set(r.ruleCode, [...(map.get(r.ruleCode) ?? []), r]);
    return map;
  }, [rules]);
  const codes = useMemo(() => [...RULE_ORDER, ...Array.from(byCode.keys()).filter((c) => !(c in RULE_META))], [byCode]);
  const unitOf = (c: string): RuleUnit => RULE_META[c]?.unit ?? "money";

  function edit(c: string) {
    writeError.clear();
    setProblems([]);
    setReasonError(undefined);
    setReason("");
    setDrafts(draftsFor(byCode.get(c) ?? [], unitOf(c)));
    setCode(c);
  }
  function setDraft(i: number, change: Partial<BandDraft>) {
    setDrafts((d) => d.map((row, idx) => (idx === i ? { ...row, ...change } : row)));
  }

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!code) return;
    const unit = unitOf(code);
    const bands = validateBands(drafts, unit);
    const rErr = validateChangeReason(reason);
    setProblems(bands.ok ? [] : bands.errors);
    setReasonError(rErr ?? undefined);
    if (!bands.ok || rErr) return;
    setBusy(true);
    writeError.clear();
    try {
      await setClaimRule(code, { rows: bands.rows, changeReason: reason.trim() });
      accepted.accept();
      setCode(null);
    } catch (err) {
      await writeError.handle(err);
    } finally {
      setBusy(false);
    }
  }

  const unit = code ? unitOf(code) : "money";
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <AcceptedNotice {...accepted.noticeProps} message="Your rule change has been received. Refresh to see the updated bands." />
      {codes.map((c) => {
        const rows = byCode.get(c) ?? [];
        const meta = RULE_META[c];
        const u = unitOf(c);
        const data: BandRow[] = [...rows]
          .sort((a, b) => a.payLevelFrom - b.payLevelFrom)
          .map((r) => ({ key: `${c}-${r.payLevelFrom}`, levels: r.payLevelFrom === r.payLevelTo ? `Level ${r.payLevelFrom}` : `Levels ${r.payLevelFrom}–${r.payLevelTo}`, amount: describe(r, u) }));
        const provisional = rows.length > 0 && rows.every((r) => r.provisional);
        return (
          <Card key={c} title={meta?.title ?? c} padding>
            <div style={{ display: "grid", gap: 10 }}>
              {meta && <p style={{ margin: 0, fontSize: 13 }}>{meta.help}{provisional ? " Platform default in force — your office has not set its own yet." : ""}</p>}
              <DataTable<BandRow>
                caption={`${meta?.title ?? c} by pay level`}
                columns={[
                  { key: "levels", label: "Pay levels" },
                  { key: "amount", label: u === "text" ? "Entitlement" : u === "count" ? "Limit" : "Amount", align: u === "text" ? "left" : "right" },
                ]}
                rows={data}
                emptyTitle="No bands set"
                emptyMessage="No bands are set for this rule yet."
              />
              <div>
                <Button variant="secondary" size="sm" onClick={() => edit(c)} aria-label={`Edit ${meta?.title ?? c}`}>Edit bands</Button>
              </div>
            </div>
          </Card>
        );
      })}

      <Modal open={code !== null} onClose={() => { if (!busy) setCode(null); }} title={code ? `Edit ${RULE_META[code]?.title ?? code}` : "Edit rule"} size="lg">
        <form onSubmit={onSave} noValidate style={{ display: "grid", gap: 14 }}>
          <p style={{ margin: 0, fontSize: 13 }}>Bands must cover pay levels 1 to 18 with no overlap.</p>
          {drafts.map((d, i) => (
            <div key={i} role="group" aria-label={`Band ${i + 1}`} style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", alignItems: "end" }}>
              <Field label="From level"><Input inputMode="numeric" value={d.from} onChange={(e) => setDraft(i, { from: e.target.value })} /></Field>
              <Field label="To level"><Input inputMode="numeric" value={d.to} onChange={(e) => setDraft(i, { to: e.target.value })} /></Field>
              {unit === "text" ? (
                <Field label="Entitlement"><Input maxLength={120} value={d.text} onChange={(e) => setDraft(i, { text: e.target.value })} /></Field>
              ) : (
                <Field label={unit === "money" ? "Amount (₹)" : "Limit"}><Input inputMode="decimal" value={d.value} onChange={(e) => setDraft(i, { value: e.target.value })} /></Field>
              )}
              <Button type="button" variant="ghost" size="sm" onClick={() => setDrafts((all) => all.filter((_, idx) => idx !== i))} disabled={drafts.length <= 1} aria-label={`Remove band ${i + 1}`}>Remove</Button>
            </div>
          ))}
          <div>
            <Button type="button" variant="secondary" size="sm" disabled={drafts.length >= 18} onClick={() => setDrafts((all) => [...all, { from: "", to: "", value: "", text: "" }])}>Add band</Button>
          </div>
          {problems.length > 0 && (
            <Alert variant="warning" title="Check the bands">
              <ul style={{ margin: 0, paddingInlineStart: 18 }}>{problems.map((p) => (<li key={p}>{p}</li>))}</ul>
            </Alert>
          )}
          <Field label="Reason for the change" required hint="Kept in the audit trail." error={reasonError ?? writeError.fieldError("changeReason")}>
            <Textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {writeError.message && <Alert variant="danger">{writeError.message}</Alert>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={() => setCode(null)} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy}>Save rule</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
