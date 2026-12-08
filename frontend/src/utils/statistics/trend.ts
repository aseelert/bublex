/**
 * Statistics: pure helpers for growth and change labels.
 */

export type ChangeTone = 'up' | 'down' | 'flat';

/** "new" when there was nothing before (a change from 0 is not a percentage), else "+3" / "-2" / "0". */
export function growthLabel(previous: number, recent: number, growth: number): string {
  if (previous === 0 && recent > 0) return 'new';
  if (growth > 0) return `+${growth}`;
  return String(growth);
}

/** Direction of a change, for the arrow. */
export function changeTone(growth: number): ChangeTone {
  return growth > 0 ? 'up' : growth < 0 ? 'down' : 'flat';
}

/**
 * Colour class of a change. Counts (notes, meetings ...) are neutral: fewer notes are not an alarm.
 * Only a metric that has a clear good direction passes `goodWhen` and gets green / red.
 */
export function deltaColorClass(growth: number | null, goodWhen?: 'up' | 'down'): string {
  if (growth === null || growth === 0 || !goodWhen) return 'text-apple-gray-500';
  return (growth > 0) === (goodWhen === 'up') ? 'text-success' : 'text-error';
}

/** Growth sentence for the talking points: "new, 14 notes" or "3 → 9 notes". */
export function growthSentence(previous: number, recent: number): string {
  return previous === 0 ? `new, ${recent} notes` : `${previous} → ${recent} notes`;
}
