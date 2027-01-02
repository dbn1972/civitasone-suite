import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { PageHeader } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { hasAnyRole } from "../../_data/guard";
import { PENSION_MAKER_ROLES } from "../../_data/roles";
import { NewPensionCaseForm } from "../NewPensionCaseForm";

export const dynamic = "force-dynamic";

export default function NewPensionCasePage() {
  if (!hasAnyRole(getSessionRoles(), PENSION_MAKER_ROLES)) return <PermissionDenied module="opening a pension case" requiredRoles={PENSION_MAKER_ROLES} />;
  return (
    <>
      <PageHeader
        title="Open a pension case"
        subtitle="One case per employee. The pension, commutation, gratuity and leave encashment are computed from the service record."
        back="/hr/pension/cases"
        backLabel="Pension cases"
      />
      <NewPensionCaseForm />
    </>
  );
}
