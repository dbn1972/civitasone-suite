import type { DetailItem } from "@/app/_components/ds";
import { formatIndianDate, formatMoney } from "@/lib/formatters";
import { JOURNEY_LABEL, RELATION_LABEL } from "./labels";
import type { Claim } from "./types";

const s = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const m = (v: unknown): string => (typeof v === "number" ? formatMoney(v) : "—");

/** What the employee claimed, laid out as label/value rows for the claim's type. */
export function claimDetailItems(claim: Claim): DetailItem[] {
  const d = claim.details;
  switch (claim.claimType) {
    case "ltc":
      return [
        { label: "Journey", value: JOURNEY_LABEL[s(d.journeyType)] ?? s(d.journeyType) },
        { label: "Date of journey", value: formatIndianDate(s(d.journeyDate)) },
        { label: "Travellers", value: s(d.travellers) },
        { label: "Actual fare", value: m(d.actualFareMinor) },
        { label: "Destination", value: s(d.destination) },
        { label: "Block years", value: claim.blockYear ?? "" },
      ];
    case "medical":
      return [
        { label: "Patient", value: RELATION_LABEL[s(d.patientRelation)] ?? s(d.patientRelation) },
        { label: "Treatment from", value: formatIndianDate(s(d.treatmentFrom)) },
        { label: "Treatment to", value: formatIndianDate(s(d.treatmentTo)) },
        { label: "Hospital or clinic", value: s(d.hospital) },
        { label: "Amount billed", value: m(d.billedMinor) },
      ];
    case "cea":
      return [
        { label: "Child", value: s(d.childRef) },
        { label: "Academic year", value: s(d.academicYear) },
        { label: "Tuition fees", value: m(d.tuitionFeesMinor) },
        { label: "Hostel expense", value: m(d.hostelExpenseMinor) },
      ];
    default:
      return [
        { label: "Tour from", value: formatIndianDate(s(d.tourFrom)) },
        { label: "Tour to", value: formatIndianDate(s(d.tourTo)) },
        { label: "Purpose", value: s(d.purpose), wide: true },
        { label: "Nights away", value: s(d.nights) },
        { label: "Travel fare", value: m(d.fareMinor) },
        { label: "Lodging", value: m(d.lodgingMinor) },
        { label: "Daily allowance claimed", value: m(d.dailyAllowanceClaimedMinor) },
      ];
  }
}
