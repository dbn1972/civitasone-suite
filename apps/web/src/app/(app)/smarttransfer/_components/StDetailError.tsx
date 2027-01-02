import { Card, LoadErrorState, PageHeader } from "@/app/_components/ds";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import type { LoaderResult } from "@/app/_data/apiClient";

/** Detail-page failure: a genuine load error (never an empty record). A real 404 is handled by the page via notFound(). */
export function StDetailError({
  title,
  area,
  result,
  back,
  backLabel,
}: {
  title: string;
  area: string;
  result: Pick<LoaderResult<unknown>, "status" | "errorMessage" | "errorCode" | "timedOut">;
  back: string;
  backLabel: string;
}) {
  return (
    <>
      <PageHeader title={title} back={back} backLabel={backLabel} />
      <Card padding>
        <DataSourceBadge source="error" />
        <LoadErrorState result={result} area={area} backHref={back} backLabel={backLabel} />
      </Card>
    </>
  );
}
