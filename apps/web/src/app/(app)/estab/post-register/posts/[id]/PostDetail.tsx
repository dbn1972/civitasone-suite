"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { AcceptedNotice, Button, Card, DateInput, DetailList, Field, Input, StatusPill, Textarea } from "@/app/_components/ds";
import { formatIndianDate, formatMoney, todayIST } from "@/lib/formatters";
import { minorToRupeesInput } from "@/lib/money";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { fetchPost, recordFilledCount, setPostCost } from "../../_data/client";
import { rupeesToPaiseNumber } from "../../_data/proposalForm";
import { humanizeToken, type Cadre, type Post } from "../../_data/types";

export function validateFilledCount(asOfDate: string, filledCount: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) e.asOfDate = "Pick the date this count applies to.";
  const n = Number(filledCount);
  if (!/^\d+$/.test(filledCount.trim()) || !Number.isInteger(n) || n > 100000) e.filledCount = "Enter a whole number from 0 to 1,00,000.";
  return e;
}

export function PostDetail({ post, cadre, canWrite }: { post: Post; cadre: Cadre | null; canWrite: boolean }) {
  const active = post.status === "active";
  const total = (() => {
    try {
      return BigInt(post.annualPayPaise || "0") + BigInt(post.annualAllowancesPaise || "0");
    } catch {
      return 0n;
    }
  })();

  return (
    <>
      <Card title={`${post.postNumber} - ${post.designation}`} padding>
        <DetailList
          ariaLabel="Post details"
          items={[
            { label: "Status", value: <StatusPill status={post.status} /> },
            { label: "Post type", value: humanizeToken(post.postType) },
            { label: "Cadre", value: cadre ? `${cadre.name} (${cadre.code})` : "Unknown cadre" },
            { label: "Pay level", value: post.payLevel },
            { label: "Organisation unit", value: post.orgUnit },
            { label: "Office", value: post.office },
            { label: "Posts sanctioned", value: post.sanctionedCount },
            { label: "Sanction order", value: post.sanctionOrderRef },
            { label: "Sanction order date", value: formatIndianDate(post.sanctionOrderDate) },
            { label: "Effective from", value: formatIndianDate(post.effectiveFrom) },
            { label: "Effective to", value: post.effectiveTo ? formatIndianDate(post.effectiveTo) : null },
            { label: "Annual pay per post", value: formatMoney(post.annualPayPaise) },
            { label: "Annual allowances per post", value: formatMoney(post.annualAllowancesPaise) },
            { label: "Annual cost per post", value: formatMoney(total) },
            { label: "Cost basis", value: post.costBasis, wide: true },
          ]}
        />
        {canWrite && active && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            {(["convert", "upgrade", "downgrade", "abolish"] as const).map((a) => (
              <Link key={a} className="btn ghost sm" href={`/estab/post-register/proposals/new?targetPostId=${post.id}&actionType=${a}`}>
                Propose to {a}
              </Link>
            ))}
          </div>
        )}
      </Card>
      {canWrite ? (
        <>
          <FilledCountForm postId={post.id} />
          {active ? <CostForm post={post} /> : null}
        </>
      ) : null}
    </>
  );
}

function FilledCountForm({ postId }: { postId: string }) {
  const [asOfDate, setAsOfDate] = useState(todayIST());
  const [filledCount, setFilledCount] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const accepted = useAcceptedWrite();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const found = validateFilledCount(asOfDate, filledCount);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    await accepted.run(async () => {
      await recordFilledCount(postId, { asOfDate, filledCount: Number(filledCount), source: "manual" });
      setFilledCount("");
    });
  }

  return (
    <Card title="Record filled count" padding>
      <p style={{ fontSize: 12.5, color: "var(--ink2)", margin: "0 0 10px" }}>
        How many of the sanctioned posts are filled on a date. Vacancy reports use the latest count on or before their date.
      </p>
      <form onSubmit={submit} noValidate style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start" }}>
        <Field label="As of date" required error={errors.asOfDate}>
          <DateInput value={asOfDate} onChange={setAsOfDate} />
        </Field>
        <Field label="Posts filled" required error={errors.filledCount}>
          <Input inputMode="numeric" value={filledCount} onChange={(e) => setFilledCount(e.target.value)} />
        </Field>
        <div style={{ alignSelf: "flex-end" }}>
          <Button type="submit" loading={accepted.isBusy}>
            Record count
          </Button>
        </div>
      </form>
      <AcceptedNotice {...accepted.noticeProps} message="The filled count was received and will count towards vacancy reports shortly." />
    </Card>
  );
}

function CostForm({ post }: { post: Post }) {
  const [pay, setPay] = useState(minorToRupeesInput(post.annualPayPaise));
  const [allowances, setAllowances] = useState(minorToRupeesInput(post.annualAllowancesPaise));
  const [basis, setBasis] = useState(post.costBasis ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const expected = useRef({ pay: "", allowances: "" });
  const accepted = useAcceptedWrite<unknown, Post>({
    poll: () => fetchPost(post.id),
    isDone: (p) => p.annualPayPaise === expected.current.pay && p.annualAllowancesPaise === expected.current.allowances,
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const payPaise = rupeesToPaiseNumber(pay);
    const allowPaise = rupeesToPaiseNumber(allowances);
    const found: Record<string, string> = {};
    if (payPaise === null) found.pay = "Enter the annual pay in rupees, for example 6,50,000 (up to two decimals).";
    if (allowPaise === null) found.allowances = "Enter the annual allowances in rupees (0 if none).";
    if (basis.length > 500) found.basis = "Cost basis can be at most 500 characters.";
    setErrors(found);
    if (Object.keys(found).length > 0 || payPaise === null || allowPaise === null) return;
    expected.current = { pay: String(payPaise), allowances: String(allowPaise) };
    await accepted.run(() => setPostCost(post.id, { annualPayPaise: payPaise, annualAllowancesPaise: allowPaise, ...(basis.trim() ? { costBasis: basis.trim() } : {}) }));
  }

  return (
    <Card title="Annual cost per post" padding>
      <form onSubmit={submit} noValidate>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
          <Field label="Annual pay per post (rupees)" required error={errors.pay}>
            <Input inputMode="decimal" value={pay} onChange={(e) => setPay(e.target.value)} />
          </Field>
          <Field label="Annual allowances per post (rupees)" required error={errors.allowances}>
            <Input inputMode="decimal" value={allowances} onChange={(e) => setAllowances(e.target.value)} />
          </Field>
        </div>
        <Field label="Cost basis" error={errors.basis} hint="How these figures were worked out">
          <Textarea value={basis} onChange={(e) => setBasis(e.target.value)} rows={2} maxLength={500} />
        </Field>
        <Button type="submit" loading={accepted.isBusy}>
          Save cost
        </Button>
      </form>
      <AcceptedNotice {...accepted.noticeProps} message="The cost was received. The salary budget report will use it once applied." />
    </Card>
  );
}
