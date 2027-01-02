import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { PageHeader } from "@/app/_components/ds";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { hasAnyRole } from "../../../pension/_data/guard";
import { DPC_MAKER_ROLES } from "../_data/roles";
import { getDepartmentOptions, getDesignationOptions } from "../_data/loaders";
import { NewDpcCaseForm } from "../NewDpcCaseForm";

export const dynamic = "force-dynamic";

export default async function NewDpcCasePage() {
  if (!hasAnyRole(getSessionRoles(), DPC_MAKER_ROLES)) return <PermissionDenied module="screening a DPC case" requiredRoles={DPC_MAKER_ROLES} />;
  const [desigs, depts] = await Promise.all([getDesignationOptions(), getDepartmentOptions()]);
  return (
    <>
      <PageHeader
        title="Screen a vacancy year"
        subtitle="Pick the feeder and target grades. The system ranks the feeder cadre by seniority and screens each officer on qualifying service and APAR grades."
        back="/hr/dpc/cases"
        backLabel="DPC cases"
      />
      {desigs.source === "error" ? (
        <LoadErrorState result={desigs} area="grades" backHref="/hr/dpc/cases" backLabel="Back to DPC cases" />
      ) : (
        <NewDpcCaseForm designations={desigs.data} departments={depts.source === "error" ? [] : depts.data} />
      )}
    </>
  );
}
