/**
 * The built-in leave catalogue (types + statutory defaults), split out of rules-engine.ts so the
 * effective-dated policy resolver (policy-version-repo.ts) can read it without importing the engine
 * (the engine imports leave/repo.ts, which imports the resolver: a cycle otherwise).
 * rules-engine.ts re-exports everything here, so existing imports are unchanged.
 */

export type EmployeeType = "permanent" | "temporary" | "contract" | "deputation";

export type LeaveCategory = "CL" | "EL" | "HPL" | "COML" | "ML" | "PL" | "CCL" | "SL" | "SCL" | "CO";

export interface LeavePolicy {
  code: LeaveCategory;
  name: string;
  maxDaysPerYear: number;
  carryForward: boolean;
  maxAccumulation: number;
  encashable: boolean;
  countMethod: "calendar" | "working_days";
  maxContinuousDays: number;
  minServiceYears: number;
  /**
   * Minimum service in MONTHS, set only when an effective-dated policy version supplies it (a finer gate than
   * `minServiceYears`). Absent on the built-in catalogue, where the whole-year gate applies exactly as before.
   */
  minServiceMonths?: number;
  applicableTo: EmployeeType[];
  prefixSuffixRule: boolean;
  sandwichRule: boolean;
}

/**
 * Platform DEFAULT leave policy catalog: the built-in initial policy version (see policy-version.ts).
 */
export const LEAVE_POLICIES: LeavePolicy[] = [
  { code: "CL",   name: "Casual Leave",       maxDaysPerYear: 8,   carryForward: false, maxAccumulation: 8,   encashable: false, countMethod: "calendar",     maxContinuousDays: 8,   minServiceYears: 0, applicableTo: ["permanent", "temporary", "contract", "deputation"], prefixSuffixRule: true,  sandwichRule: true },
  { code: "EL",   name: "Earned Leave",        maxDaysPerYear: 30,  carryForward: true,  maxAccumulation: 300, encashable: true,  countMethod: "working_days", maxContinuousDays: 180, minServiceYears: 1, applicableTo: ["permanent", "deputation"],                          prefixSuffixRule: false, sandwichRule: false },
  { code: "HPL",  name: "Half Pay Leave",      maxDaysPerYear: 20,  carryForward: true,  maxAccumulation: 9999,encashable: false, countMethod: "calendar",     maxContinuousDays: 180, minServiceYears: 0, applicableTo: ["permanent", "deputation"],                          prefixSuffixRule: false, sandwichRule: false },
  { code: "COML", name: "Commuted Leave",      maxDaysPerYear: 0,   carryForward: false, maxAccumulation: 0,   encashable: false, countMethod: "calendar",     maxContinuousDays: 180, minServiceYears: 0, applicableTo: ["permanent"],                                        prefixSuffixRule: false, sandwichRule: false },
  { code: "ML",   name: "Maternity Leave",     maxDaysPerYear: 180, carryForward: false, maxAccumulation: 180, encashable: false, countMethod: "calendar",     maxContinuousDays: 180, minServiceYears: 0, applicableTo: ["permanent", "deputation"],                          prefixSuffixRule: false, sandwichRule: false },
  { code: "PL",   name: "Paternity Leave",     maxDaysPerYear: 15,  carryForward: false, maxAccumulation: 15,  encashable: false, countMethod: "calendar",     maxContinuousDays: 15,  minServiceYears: 0, applicableTo: ["permanent", "deputation"],                          prefixSuffixRule: false, sandwichRule: false },
  { code: "CCL",  name: "Child Care Leave",    maxDaysPerYear: 365, carryForward: false, maxAccumulation: 730, encashable: false, countMethod: "calendar",     maxContinuousDays: 365, minServiceYears: 0, applicableTo: ["permanent"],                                        prefixSuffixRule: false, sandwichRule: false },
  { code: "SL",   name: "Study Leave",         maxDaysPerYear: 365, carryForward: false, maxAccumulation: 730, encashable: false, countMethod: "calendar",     maxContinuousDays: 730, minServiceYears: 5, applicableTo: ["permanent"],                                        prefixSuffixRule: false, sandwichRule: false },
  { code: "SCL",  name: "Special Casual Leave",maxDaysPerYear: 10,  carryForward: false, maxAccumulation: 10,  encashable: false, countMethod: "calendar",     maxContinuousDays: 10,  minServiceYears: 0, applicableTo: ["permanent", "deputation"],                          prefixSuffixRule: false, sandwichRule: false },
  { code: "CO",   name: "Compensatory Off",    maxDaysPerYear: 0,   carryForward: false, maxAccumulation: 0,   encashable: false, countMethod: "calendar",     maxContinuousDays: 3,   minServiceYears: 0, applicableTo: ["permanent", "temporary", "contract", "deputation"], prefixSuffixRule: false, sandwichRule: false },
];
