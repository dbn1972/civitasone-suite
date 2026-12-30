export function assertUcExpenditureWithinDisbursed(disbursedMinor: bigint, utilisedMinor: bigint): void {
  if (utilisedMinor > disbursedMinor) {
    throw new Error(`UC_EXPENDITURE_EXCEEDS_DISBURSED: disbursed=${disbursedMinor} utilised=${utilisedMinor}`);
  }
}

/** Route-level (synchronous) form of the same rule: returns a violation instead of throwing. */
export function assertUcWithinDisbursed(disbursedMinor: bigint, utilisedMinor: bigint): { code: string; message: string } | null {
  if (utilisedMinor > disbursedMinor) {
    return {
      code: "UTILISATION_EXCEEDS_DISBURSED",
      message: `utilised amount (${utilisedMinor}) exceeds the amount disbursed to date (${disbursedMinor}); a utilisation certificate cannot report more expenditure than was disbursed`,
    };
  }
  return null;
}
