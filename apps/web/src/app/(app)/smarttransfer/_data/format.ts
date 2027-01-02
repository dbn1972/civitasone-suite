import { formatIndianDate, formatIndianDateTime, humanizeStatus } from "@/lib/formatters";

export const fmtDate = (v: string | null | undefined): string => (v ? formatIndianDate(v) : "—");
export const fmtDateTime = (v: string | null | undefined): string => (v ? formatIndianDateTime(v) : "—");
export const humanize = (v: string | null | undefined): string => (v ? humanizeStatus(v) : "—");

const KIND_LABEL: Record<string, string> = {
  inter_district: "Inter-district",
  inter_cadre: "Inter-cadre",
  deputation: "Deputation",
};
export const movementLabel = (k: string | null | undefined): string => (k ? (KIND_LABEL[k] ?? humanize(k)) : "—");

/** datetime-local ("YYYY-MM-DDTHH:mm") -> ISO instant with Z, or "" when empty/invalid. */
export function toIsoInstant(local: string): string {
  if (!local) return "";
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}
