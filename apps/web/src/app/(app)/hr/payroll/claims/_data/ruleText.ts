import { formatMoney } from "@/lib/formatters";
import { RULE_META } from "./validation";

/**
 * The entitlement engine describes the rule behind each line as "<RULE_CODE> <paise><suffix>"
 * (e.g. "LTC_FARE_CAP_HOMETOWN 1500000/person (level 6)"): the amount is integer PAISE. Show the rule's
 * plain name and the amount in rupees instead of the raw code and paise digits. Free text such as
 * "actual fare on verification" passes through unchanged.
 */
export function humanRule(rule: string): string {
  const m = /^([A-Z][A-Z0-9_]+) (\d+)(.*)$/.exec(rule.trim());
  if (!m) return rule;
  const [, code = "", paise = "", rest = ""] = m;
  const title = RULE_META[code]?.title ?? code.replace(/_/g, " ").toLowerCase();
  return `${title}: ${formatMoney(paise)}${rest}`;
}
