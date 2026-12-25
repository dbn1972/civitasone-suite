/**
 * Reducing-balance EMI for HRMS staff loans (all money in integer minor units).
 *
 *   EMI = P * r * (1+r)^n / ((1+r)^n - 1)      r = interestRateBps / 12 / 10000
 *
 * r = 0 falls back to P / n (no divide-by-zero). The EMI is rounded to the
 * nearest paisa (Math.round, integer minor units); each month's interest is
 * rounded the same way, and the FINAL instalment clears whatever balance
 * remains, so the instalments always sum to exactly principal + the
 * schedule's interest (no residual closing balance).
 */
export interface LoanInstalment { no: number; emiMinor: number; principalMinor: number; interestMinor: number; closingMinor: number }
export interface LoanSchedule { emiMinor: number; instalments: LoanInstalment[]; totalInterestMinor: number; totalPayableMinor: number }

export function computeEmiMinor(principalMinor: number, interestRateBps: number, tenureMonths: number): number {
  if (!Number.isInteger(principalMinor) || principalMinor <= 0) throw new RangeError("principalMinor must be a positive integer");
  if (!Number.isInteger(tenureMonths) || tenureMonths <= 0) throw new RangeError("tenureMonths must be a positive integer");
  if (!Number.isFinite(interestRateBps) || interestRateBps < 0) throw new RangeError("interestRateBps must be >= 0");
  if (interestRateBps === 0) return Math.round(principalMinor / tenureMonths);
  const r = interestRateBps / 12 / 10000;
  const pow = Math.pow(1 + r, tenureMonths);
  const emi = Math.round((principalMinor * r * pow) / (pow - 1));
  // Never let NaN/Infinity reach a BigInt() conversion downstream.
  if (!Number.isFinite(emi)) throw new RangeError("EMI is not finite for the given rate/tenure");
  return emi;
}

export function buildLoanSchedule(principalMinor: number, interestRateBps: number, tenureMonths: number): LoanSchedule {
  const emi = computeEmiMinor(principalMinor, interestRateBps, tenureMonths);
  const r = interestRateBps / 12 / 10000;
  const instalments: LoanInstalment[] = [];
  let balance = principalMinor;
  let totalInterest = 0;
  let totalPayable = 0;
  for (let no = 1; no <= tenureMonths; no++) {
    const interest = Math.round(balance * r);
    const last = no === tenureMonths;
    const principalPart = last ? balance : Math.min(emi - interest, balance);
    const payment = principalPart + interest;
    balance -= principalPart;
    totalInterest += interest;
    totalPayable += payment;
    instalments.push({ no, emiMinor: payment, principalMinor: principalPart, interestMinor: interest, closingMinor: balance });
  }
  return { emiMinor: emi, instalments, totalInterestMinor: totalInterest, totalPayableMinor: totalPayable };
}
