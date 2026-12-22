"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Field, Input, Select, Textarea } from "../../../../_components/ds";

/**
 * POST /v1/hrms/goals (hrms-service social/pulse-routes.ts goalCreateSchema):
 * title 3-200, description <=1000, category individual|team|organization,
 * dueDate YYYY-MM-DD. The server stays the authority; this only pre-checks the
 * title length so the common mistake never costs a round trip.
 */
export function NewGoalForm() {
  const t = useTranslations("goals");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("individual");
  const [dueDate, setDueDate] = useState("");
  const [titleError, setTitleError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  function reset() {
    setOpen(false);
    setTitle("");
    setDescription("");
    setCategory("individual");
    setDueDate("");
    setTitleError(undefined);
    setError(undefined);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (trimmed.length < 3 || trimmed.length > 200) {
      setTitleError(t("newGoalTitleInvalid"));
      return;
    }
    setTitleError(undefined);
    setBusy(true);
    setError(undefined);
    try {
      const res = await fetch("/api/proxy/v1/hrms/goals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: trimmed,
          category,
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(dueDate ? { dueDate } : {}),
        }),
      });
      if (!res.ok) {
        setError(res.status === 403 ? t("newGoalNotAllowed") : t("newGoalFailed"));
        return;
      }
      reset();
      setNotice(t("newGoalCreated"));
      router.refresh();
    } catch {
      setError(t("newGoalFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginBottom: 12 }}>
      {!open && (
        <Button variant="primary" size="sm" onClick={() => { setNotice(undefined); setOpen(true); }}>
          {t("newGoalBtn")}
        </Button>
      )}
      {notice && <p role="status" style={{ marginTop: 8, fontSize: 13 }}>{notice}</p>}
      {open && (
        <form onSubmit={submit} aria-label={t("newGoalTitle")} style={{ display: "grid", gap: 12, maxWidth: 560, marginTop: 8 }}>
          <Field label={t("newGoalTitleLabel")} required error={titleError}>
            <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={t("newGoalDescriptionLabel")}>
            <Textarea rows={3} value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label={t("newGoalCategoryLabel")}>
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="individual">{t("categoryIndividual")}</option>
              <option value="team">{t("categoryTeam")}</option>
              <option value="organization">{t("categoryOrganisation")}</option>
            </Select>
          </Field>
          <Field label={t("newGoalDueDateLabel")}>
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          {error && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: 0 }}>{error}</p>}
          <div style={{ display: "flex", gap: 8 }}>
            <Button type="submit" variant="primary" size="sm" disabled={busy}>{t("newGoalSubmit")}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={reset} disabled={busy}>{t("newGoalCancel")}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
