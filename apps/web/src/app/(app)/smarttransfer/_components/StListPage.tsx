import type { ReactNode } from "react";
import { Card, DataTable, LoadErrorState, PageHeader } from "@/app/_components/ds";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import type { LoaderResult } from "@/app/_data/apiClient";

type Column = {
  key: string;
  label: string;
  cellType?: "status" | "date" | "datetime";
  hideOnMobile?: boolean;
};

/**
 * One list screen: PageHeader + (error state | table). A failed load renders LoadErrorState and never an empty
 * table, so "couldn't load" is distinguishable from "nothing here yet".
 */
export function StListPage({
  title,
  subtitle,
  result,
  rows,
  columns,
  area,
  actions,
  rowHrefPrefix,
  emptyTitle,
  emptyMessage,
  back = "/smarttransfer",
  backLabel = "SmartTransfer",
  children,
}: {
  title: string;
  subtitle: string;
  result: Pick<LoaderResult<unknown>, "source" | "status" | "errorMessage" | "errorCode" | "timedOut">;
  rows: Record<string, unknown>[];
  columns: Column[];
  area: string;
  actions?: ReactNode;
  rowHrefPrefix?: string;
  emptyTitle: string;
  emptyMessage: string;
  back?: string;
  backLabel?: string;
  children?: ReactNode;
}) {
  return (
    <>
      <PageHeader title={title} subtitle={subtitle} back={back} backLabel={backLabel} {...(actions ? { actions } : {})} />
      {children}
      {result.source === "error" ? (
        <Card padding>
          <DataSourceBadge source="error" />
          <LoadErrorState result={result} area={area} backHref={back} backLabel={backLabel} />
        </Card>
      ) : (
        <DataTable
          columns={columns as never}
          rows={rows}
          sortable
          filterable
          pageSize={20}
          {...(rowHrefPrefix ? { rowLinkKey: "id", rowLinkPrefix: rowHrefPrefix } : {})}
          emptyTitle={emptyTitle}
          emptyMessage={emptyMessage}
        />
      )}
    </>
  );
}
