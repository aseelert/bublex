import { localToday } from '../../personal-sources/shared';

export { localToday };

/** What comes next at the account: planned items and open activities dated today or later, soonest first.
 * A planned item is usually also synced as an activity, so the same date and title is shown once. */
export function nextItems(
  planned: { date: string | null; title: string }[],
  activities: { id: number; title: string; due_date: string | null }[],
  today: string,
  limit = 4,
): { key: string; date: string; title: string }[] {
  const all = [
    ...planned.map((p, i) => ({ key: `p-${i}`, date: p.date, title: p.title })),
    ...activities.map((a) => ({ key: `a-${a.id}`, date: a.due_date, title: a.title })),
  ].filter((x): x is { key: string; date: string; title: string } => !!x.date && x.date >= today);
  const seen = new Set<string>();
  return all
    .sort((a, b) => a.date.localeCompare(b.date))
    .filter((x) => {
      const k = `${x.date}|${x.title.trim().toLowerCase()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, limit);
}
