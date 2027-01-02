"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { TabPanel, Tabs } from "@/app/_components/ds";
import { TAB_DEFS, registerHref, tabLabel, type TabSlug } from "./_data/nav";

/** The register's section tabs. The active tab lives in the URL (?tab=) so each section is linkable and server-loaded. */
export function RegisterTabs({ active, children }: { active: TabSlug; children: ReactNode }) {
  const router = useRouter();
  const label = tabLabel(active);
  return (
    <>
      <Tabs
        tabs={TAB_DEFS.map((t) => t.label)}
        active={label}
        ariaLabel="Post register sections"
        idPrefix="post-register"
        onChange={(l) => {
          const next = TAB_DEFS.find((t) => t.label === l);
          if (next && next.slug !== active) router.push(registerHref({ tab: next.slug }));
        }}
      />
      <TabPanel idPrefix="post-register" active={label}>
        {children}
      </TabPanel>
    </>
  );
}
