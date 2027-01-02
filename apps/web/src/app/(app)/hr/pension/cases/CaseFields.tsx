"use client";

/** CaseFields -- the controlled retirement-case inputs shared by the open-case form and the recalculate dialog. */
import { DateInput, Field, Input, Select } from "@/app/_components/ds";
import { EmployeePicker } from "@/app/_components/EmployeePicker";
import type { RetirementType } from "../_data/types";
import type { CaseFormValues } from "../_data/pensionSchema";

export function CaseFields({
  values, errors, onChange, withEmployee,
}: {
  values: CaseFormValues;
  errors: Record<string, string>;
  onChange: <K extends keyof CaseFormValues>(key: K, value: CaseFormValues[K]) => void;
  withEmployee: boolean;
}) {
  const err = (k: string) => (errors[k] ? { error: errors[k] } : {});
  return (
    <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
      {withEmployee && (
        <Field label="Employee" required {...err("employeeId")}>
          <EmployeePicker value={values.employeeId || null} onChange={(id) => onChange("employeeId", id ?? "")} clearable />
        </Field>
      )}
      <Field label="Type of retirement" required>
        <Select value={values.retirementType} onChange={(e) => onChange("retirementType", e.target.value as RetirementType)}>
          <option value="superannuation">Superannuation</option>
          <option value="voluntary">Voluntary retirement</option>
          <option value="premature">Premature retirement</option>
        </Select>
      </Field>
      <Field label="Retirement date" required {...err("retirementDate")}>
        <DateInput value={values.retirementDate} onChange={(d) => onChange("retirementDate", d)} />
      </Field>
      <Field label="DA rate (percent)" required {...err("daRatePct")}>
        <Input inputMode="decimal" value={values.daRatePct} onChange={(e) => onChange("daRatePct", e.target.value)} />
      </Field>
      <Field label="Commutation (percent, at most 40)" required {...err("commutePct")}>
        <Input inputMode="decimal" value={values.commutePct} onChange={(e) => onChange("commutePct", e.target.value)} />
      </Field>
      <Field label="Earned leave balance (days)" required {...err("elBalanceDays")} hint="Used for leave encashment, limited by the leave policy on the retirement date.">
        <Input inputMode="numeric" value={values.elBalanceDays} onChange={(e) => onChange("elBalanceDays", e.target.value)} />
      </Field>
      <Field label="Age next birthday (optional)" {...err("ageNextBirthday")} hint="Between 40 and 80. Leave blank to use the date of birth.">
        <Input inputMode="numeric" value={values.ageNextBirthday} onChange={(e) => onChange("ageNextBirthday", e.target.value)} />
      </Field>
      <Field label="Average emoluments in rupees (optional)" {...err("avgEmolumentsRupees")} hint="Leave blank to compute it from the service record.">
        <Input inputMode="decimal" value={values.avgEmolumentsRupees} onChange={(e) => onChange("avgEmolumentsRupees", e.target.value)} />
      </Field>
    </div>
  );
}
