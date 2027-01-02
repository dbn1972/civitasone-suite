"use client";

import { useRouter } from "next/navigation";
import { Card, DataTable, Field, Select, StatusPill } from "@/app/_components/ds";
import { formatIndianDate, formatMoney } from "@/lib/formatters";
import { registerHref } from "./_data/nav";
import type { Cadre, PostsPage } from "./_data/types";

type PostRow = PostsPage["posts"][number] & Record<string, unknown>;

/** Annual cost of ONE post (pay + allowances) in paise - BigInt, never a float. */
export function costPerPost(p: { annualPayPaise: string; annualAllowancesPaise: string }): bigint {
  try {
    return BigInt(p.annualPayPaise || "0") + BigInt(p.annualAllowancesPaise || "0");
  } catch {
    return 0n;
  }
}

export function PostsTab({ page, cadres, cadreId }: { page: PostsPage; cadres: Cadre[]; cadreId: string }) {
  const router = useRouter();
  const cadreName = new Map(cadres.map((c) => [c.id, c.name]));
  const rows = page.posts as PostRow[];

  return (
    <Card title={`Sanctioned posts (${page.total})`} padding>
      <div style={{ maxWidth: 320, marginBottom: 12 }}>
        <Field label="Cadre">
          <Select
            value={cadreId}
            onChange={(e) => router.push(registerHref({ tab: "posts", cadreId: e.target.value || undefined }))}
          >
            <option value="">All cadres</option>
            {cadres.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {page.hasMore && (
        <p role="note" style={{ fontSize: 12.5, color: "var(--ink2)", margin: "0 0 10px" }}>
          Showing the first {page.posts.length} of {page.total} posts. Choose a cadre to narrow the list.
        </p>
      )}
      <DataTable<PostRow>
        caption="Sanctioned posts"
        rows={rows}
        rowHref={(r) => `/estab/post-register/posts/${r.id}`}
        identifyingColumnKey="postNumber"
        sortable
        filterable
        filterPlaceholder="Search posts"
        pageSize={25}
        emptyIcon="🗂️"
        emptyTitle="No sanctioned posts yet"
        emptyMessage="Propose a new post from the proposals section to start the register."
        columns={[
          { key: "postNumber", label: "Post number" },
          { key: "designation", label: "Designation" },
          { key: "cadreId", label: "Cadre", render: (r) => cadreName.get(r.cadreId) ?? "Unknown cadre" },
          { key: "payLevel", label: "Pay level" },
          { key: "office", label: "Office" },
          { key: "sanctionedCount", label: "Sanctioned", align: "right" },
          { key: "annualPayPaise", label: "Annual cost / post", align: "right", sortable: false, render: (r) => formatMoney(costPerPost(r)) },
          { key: "effectiveFrom", label: "Effective from", render: (r) => formatIndianDate(r.effectiveFrom) },
          { key: "status", label: "Status", render: (r) => <StatusPill status={r.status} /> },
        ]}
      />
    </Card>
  );
}
