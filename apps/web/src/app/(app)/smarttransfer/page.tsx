import Link from "next/link";
import { Card, PageHeader } from "@/app/_components/ds";

export const dynamic = "force-dynamic";

const SECTIONS: Array<{ href: string; title: string; text: string }> = [
  { href: "/smarttransfer/cycles", title: "Transfer cycles", text: "Plan a cycle, set its calendar, and open it for requests." },
  { href: "/smarttransfer/requests", title: "Requests", text: "Raise a transfer request, check eligibility, and submit it." },
  { href: "/smarttransfer/preferences", title: "Preferences", text: "Rank-order post preferences and record counselling." },
  { href: "/smarttransfer/preferences/draws", title: "Draws", text: "Run an auditable seeded draw for an over-subscribed post." },
  { href: "/smarttransfer/runs", title: "Allocation runs", text: "Start a run, then accept, override or lock the proposed assignments." },
  { href: "/smarttransfer/runs/scenarios", title: "Scenarios", text: "Define the vacancies per post a run solves against." },
  { href: "/smarttransfer/orders", title: "Transfer orders", text: "Generate orders and take them through approval, publishing or cancellation." },
  { href: "/smarttransfer/relieving", title: "Relieving", text: "Record an employee being relieved from the old office." },
  { href: "/smarttransfer/joining", title: "Joining", text: "Record an employee joining the new office." },
  { href: "/smarttransfer/appeals", title: "Appeals", text: "File an appeal against an order and decide it." },
];

export default function SmartTransferHub() {
  return (
    <>
      <PageHeader title="SmartTransfer" subtitle="Plan transfer cycles, allocate posts, issue orders, and follow each movement through relieving and joining." back="/dashboard" backLabel="Dashboard" />
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}>
        {SECTIONS.map((s) => (
          <Card key={s.href} padding>
            <h2 style={{ fontSize: 15, margin: "0 0 4px" }}>
              <Link href={s.href}>{s.title}</Link>
            </h2>
            <p style={{ fontSize: 13, color: "var(--ink2)", margin: 0 }}>{s.text}</p>
          </Card>
        ))}
      </div>
    </>
  );
}
