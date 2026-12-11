import type { Goal, GoalAchievement } from '../../services/api/goals.api';

/** Order within a group: in progress first, then over-/achieved, not achieved, dropped; then by position. */
const STATUS_ORDER: Record<string, number> = { active: 0, overachieved: 1, achieved: 2, not_achieved: 3, dropped: 4 };
export function sortGoals(goals: Goal[]): Goal[] {
  return [...goals].sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) || a.position - b.position || a.id - b.id);
}

export const STATUS_LABEL: Record<string, string> = {
  active: 'In progress', overachieved: 'Overachieved', achieved: 'Achieved', not_achieved: 'Not achieved', dropped: 'Dropped',
};
export const GOAL_STATUSES = ['active', 'overachieved', 'achieved', 'not_achieved', 'dropped'] as const;
export const DEFAULT_CATEGORIES = ['Business Outcomes', 'Skills', 'Behaviors'];
export const NO_CATEGORY = 'Other goals';

/** Goals grouped like the company goal plan: known groups in order, then other groups A–Z, then goals without one. */
export function groupGoals(goals: Goal[], categories: string[] = DEFAULT_CATEGORIES): { name: string; goals: Goal[] }[] {
  const order = new Map(categories.map((c, i) => [c, i]));
  const by = new Map<string, Goal[]>();
  for (const g of goals) {
    const key = g.category || NO_CATEGORY;
    by.set(key, [...(by.get(key) ?? []), g]);
  }
  return [...by.entries()]
    .sort(([a], [b]) => (a === NO_CATEGORY ? 1 : 0) - (b === NO_CATEGORY ? 1 : 0)
      || (order.get(a) ?? 99) - (order.get(b) ?? 99) || a.localeCompare(b))
    .map(([name, list]) => ({ name, goals: sortGoals(list) }));
}

/** How many goals have each status (archived ones left out). */
export function statusCounts(goals: Goal[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of goals) if (!g.is_archived) out[g.status] = (out[g.status] ?? 0) + 1;
  return out;
}

/** "3 achievements" / "No achievements yet". */
export function achievementCount(n: number): string {
  return n === 0 ? 'No achievements yet' : `${n} ${n === 1 ? 'achievement' : 'achievements'}`;
}

/** Dates stay German style DD.MM.YYYY (owner's rule). */
export function germanDay(iso?: string | null): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return y && m && d ? `${d}.${m}.${y}` : iso;
}

/** The years offered in the year switcher: the ones with goals, this year and the next one. */
export function yearOptions(years: number[], today = new Date()): number[] {
  const now = today.getFullYear();
  return [...new Set([...years, now, now + 1])].sort((a, b) => b - a);
}

/** Auto-added achievements of a note that the user has not been told about yet (for the Undo message). */
export function freshAutoMatches(rows: GoalAchievement[], seen: ReadonlySet<number>): GoalAchievement[] {
  return rows.filter((r) => r.source === 'auto' && r.state === 'confirmed' && !seen.has(r.id));
}

/** Markdown file name of the year-end export. */
export const exportFileName = (year: number) => `goals-${year}.md`;

export type TextPart = { text: string; href?: string };
const URL_RE = /(https?:\/\/[^\s<>"')]+)/g;
/** Split plain text into text and link parts (goal descriptions often hold dashboard links). */
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at) });
    const url = m[0].replace(/[.,;:]+$/, '');
    parts.push({ text: url, href: url });
    last = at + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/** The text the copy button puts on the clipboard: title, then the details (ready to paste into a goal tool). */
export function achievementCopyText(a: { title: string; description?: string | null }): string {
  return a.description ? `${a.title}\n${a.description}` : a.title;
}

/** All confirmed achievements of a goal, oldest first, one block each (dates DD.MM.YYYY). */
export function goalCopyText(achievements: { title: string; description?: string | null; achieved_on?: string | null }[]): string {
  return [...achievements].reverse().map((a) => {
    const day = germanDay(a.achieved_on);
    return `${day ? `${day} ` : ''}${achievementCopyText(a)}`;
  }).join('\n\n');
}
