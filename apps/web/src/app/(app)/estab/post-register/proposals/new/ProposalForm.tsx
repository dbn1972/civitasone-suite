"use client";

import { useState } from "react";
import Link from "next/link";
import { AcceptedNotice, Button, Card, DateInput, ErrorSummary, Field, Input, Select, Textarea } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { proposePostAction } from "../../_data/client";
import {
  buildProposalBody,
  carriesNewPost,
  carriesRevision,
  EMPTY_PROPOSAL_FORM,
  needsTarget,
  type ProposalErrors,
  type ProposalFormState,
} from "../../_data/proposalForm";
import { ACTION_LABEL, ACTION_TYPES, type ActionType, type Cadre, type Post } from "../../_data/types";

const HELP: Record<ActionType, string> = {
  create: "Sanction a new permanent post line.",
  temporary: "Sanction a post for a fixed period; it lapses on the end date.",
  abolish: "End an existing post line from the effective date.",
  convert: "Replace a post line with a revised one (change designation, cadre, office or unit). The old line ends the day before.",
  upgrade: "Move a post to a higher pay level. The new pay level must be above the current one.",
  downgrade: "Move a post to a lower pay level. The new pay level must be below the current one.",
};

export function ProposalForm({
  cadres,
  posts,
  initialTargetPostId = "",
  initialActionType = "create",
}: {
  cadres: Cadre[];
  posts: Post[];
  initialTargetPostId?: string;
  initialActionType?: ActionType;
}) {
  const activePosts = posts.filter((p) => p.status === "active");
  const [form, setForm] = useState<ProposalFormState>({
    ...EMPTY_PROPOSAL_FORM,
    actionType: initialActionType,
    targetPostId: activePosts.some((p) => p.id === initialTargetPostId) ? initialTargetPostId : "",
  });
  const [errors, setErrors] = useState<ProposalErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const accepted = useAcceptedWrite();

  const set = <K extends keyof ProposalFormState>(k: K, v: ProposalFormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const a = form.actionType;
  const newPost = carriesNewPost(a);
  const revision = carriesRevision(a);
  const target = activePosts.find((p) => p.id === form.targetPostId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const built = buildProposalBody(form);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    await accepted.run(async () => {
      await proposePostAction(built.body);
      setSubmitted(true);
    });
  }

  const fieldErrors = Object.fromEntries(Object.entries(errors).filter((e): e is [string, string] => Boolean(e[1])));

  return (
    <form onSubmit={submit} noValidate>
      {Object.keys(fieldErrors).length > 0 && (
        <ErrorSummary error={{ message: "Please correct the highlighted fields and submit again.", fieldErrors }} />
      )}
      <Card title="What do you want to do?" padding>
        <Field label="Action" required hint={HELP[a]}>
          <Select value={a} onChange={(e) => setForm({ ...EMPTY_PROPOSAL_FORM, actionType: e.target.value as ActionType, sanctionOrderRef: form.sanctionOrderRef, effectiveDate: form.effectiveDate })}>
            {ACTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {ACTION_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>

        {needsTarget(a) && (
          <Field label="Existing post" required error={errors.targetPostId}>
            <Select value={form.targetPostId} onChange={(e) => set("targetPostId", e.target.value)}>
              <option value="">Choose a post</option>
              {activePosts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.postNumber} - {p.designation} ({p.payLevel})
                </option>
              ))}
            </Select>
          </Field>
        )}
        {target && (a === "upgrade" || a === "downgrade") && (
          <p style={{ fontSize: 12.5, color: "var(--ink2)", margin: "0 0 8px" }}>Current pay level: {target.payLevel}</p>
        )}
      </Card>

      <Card title="Sanction" padding>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
          <Field label="Sanction order reference" required error={errors.sanctionOrderRef}>
            <Input value={form.sanctionOrderRef} onChange={(e) => set("sanctionOrderRef", e.target.value)} maxLength={200} />
          </Field>
          <Field label="Effective date" required error={errors.effectiveDate}>
            <DateInput value={form.effectiveDate} onChange={(v) => set("effectiveDate", v)} />
          </Field>
          {a === "temporary" && (
            <Field label="End date" required error={errors.effectiveTo}>
              <DateInput value={form.effectiveTo} onChange={(v) => set("effectiveTo", v)} />
            </Field>
          )}
          {(newPost || revision) && (
            <Field label="Sanction order date" required error={errors.sanctionOrderDate}>
              <DateInput value={form.sanctionOrderDate} onChange={(v) => set("sanctionOrderDate", v)} />
            </Field>
          )}
        </div>
      </Card>

      {(newPost || revision) && (
        <Card title={newPost ? "New post line" : "Revised post line (fill only what changes)"} padding>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
            <Field label={revision ? "Post number of the revised line" : "Post number"} required error={errors.postNumber} hint="Must not already be in the register">
              <Input value={form.postNumber} onChange={(e) => set("postNumber", e.target.value)} maxLength={48} />
            </Field>
            <Field label="Cadre" required={newPost} error={errors.cadreId}>
              <Select value={form.cadreId} onChange={(e) => set("cadreId", e.target.value)}>
                <option value="">{newPost ? "Choose a cadre" : "Keep current cadre"}</option>
                {cadres.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Designation" required={newPost} error={errors.designation}>
              <Input value={form.designation} onChange={(e) => set("designation", e.target.value)} />
            </Field>
            <Field
              label={a === "upgrade" || a === "downgrade" ? "New pay level" : "Pay level"}
              required={newPost || a === "upgrade" || a === "downgrade"}
              error={errors.payLevel}
              hint='For example "Level 10"'
            >
              <Input value={form.payLevel} onChange={(e) => set("payLevel", e.target.value)} maxLength={16} />
            </Field>
            <Field label="Organisation unit" required={newPost} error={errors.orgUnit}>
              <Input value={form.orgUnit} onChange={(e) => set("orgUnit", e.target.value)} />
            </Field>
            <Field label="Office" required={newPost} error={errors.office}>
              <Input value={form.office} onChange={(e) => set("office", e.target.value)} />
            </Field>
            {newPost && (
              <Field label="Number of posts sanctioned" required error={errors.sanctionedCount}>
                <Input inputMode="numeric" value={form.sanctionedCount} onChange={(e) => set("sanctionedCount", e.target.value)} />
              </Field>
            )}
          </div>
        </Card>
      )}

      {(newPost || revision) && (
        <Card title="Cost per post (optional)" padding>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
            <Field label="Annual pay per post (rupees)" error={errors.annualPay} hint="For example 6,50,000">
              <Input inputMode="decimal" value={form.annualPay} onChange={(e) => set("annualPay", e.target.value)} />
            </Field>
            <Field label="Annual allowances per post (rupees)" error={errors.annualAllowances}>
              <Input inputMode="decimal" value={form.annualAllowances} onChange={(e) => set("annualAllowances", e.target.value)} />
            </Field>
          </div>
          <Field label="Cost basis" error={errors.costBasis} hint="How these figures were worked out">
            <Textarea value={form.costBasis} onChange={(e) => set("costBasis", e.target.value)} rows={2} maxLength={500} />
          </Field>
        </Card>
      )}

      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Button type="submit" loading={accepted.isBusy} disabled={submitted && accepted.phase !== "error"}>
          Submit proposal
        </Button>
        <Link className="btn ghost" href="/estab/post-register?tab=proposals">
          Back to proposals
        </Link>
      </div>
      <AcceptedNotice
        {...accepted.noticeProps}
        message="Your proposal was received. A different officer must approve it before the register changes."
      />
    </form>
  );
}
