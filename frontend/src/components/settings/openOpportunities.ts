/** Opportunities that are still open: rows without an outcome (won and lost ones are closed). */
export function countOpenOpportunities(rows: ReadonlyArray<{ outcome?: string | null }>): number {
  return rows.filter((r) => !r.outcome).length;
}
