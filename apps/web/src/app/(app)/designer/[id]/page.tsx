import { redirect } from "next/navigation";
import { getDesignerServiceById } from "../_data/designerLoader";

/**
 * GAP-DESIGNER-HOME-02 / GAP-DESIGNER-DETAIL-01: this route is a status-aware
 * entry point, not a blind redirect to the draft wizard. Opening a published
 * (or in-review) service in the B1 draft wizard presents it as editable with
 * no read-only context, inviting unintended edits. We route non-draft
 * definitions to the review view instead, and keep the draft/rejected wizard
 * for editable states. If the status cannot be determined (loader error), we
 * fail closed to the draft wizard — the existing, safe default.
 */
export default async function DesignerServiceEntry(
  props: {
    params: Promise<{ id: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === "string") {
      qs.set(key, value);
    } else if (Array.isArray(value)) {
      // GAP-DESIGNER-DETAIL-02: forward multi-value params (?a=1&a=2) intact.
      for (const v of value) qs.append(key, v);
    }
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";

  const { data: service, source } = await getDesignerServiceById(params.id);

  // The catalogue has only draft|published statuses. "In review" is derived:
  // a maker's Submit sets submittedBy on a draft, and a reject clears it again
  // (services/citizen-service/.../catalogue/consumer.ts). A draft awaiting
  // approval opens read-only in the review view so it is not presented as
  // freely editable; a plain draft — never submitted, or whose submission was
  // rejected — opens the b1 wizard. Unknown/error status fails closed to b1.
  const isPublished = service?.status === "published";
  const isAwaitingApproval =
    service?.status === "draft" && Boolean(service?.submittedBy);
  if (source !== "error" && service && (isPublished || isAwaitingApproval)) {
    redirect(`/designer/${params.id}/review${suffix}`);
  }

  redirect(`/designer/${params.id}/b1${suffix}`);
}
