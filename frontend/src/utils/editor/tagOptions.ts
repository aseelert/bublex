/**
 * Which tags the tag picker offers, and in which order.
 *
 * Every tag used on a note is an option (a new tag becomes one as soon as a note with it is saved), ordered
 * by how many notes use it. The built-in example tags follow when nobody uses them yet. Without a search text
 * the picker shows the `TOP_TAGS` most used ones and keeps the rest behind "More tags"; with a search text it
 * shows every match, tags that start with the text first.
 */
export const TOP_TAGS = 8;

export interface TagOption {
  tag: string;
  count: number;
}

export interface TagOptionGroups {
  top: TagOption[];
  more: TagOption[];
}

const key = (tag: string) => tag.trim().toLowerCase();

/** All options, most used first (then A–Z); one entry per tag, ignoring case (the most used spelling wins). */
export function allTagOptions(counts: Record<string, number>, builtIn: readonly string[] = [], extra: readonly string[] = []): TagOption[] {
  const byKey = new Map<string, TagOption>();
  const add = (tag: string, count: number) => {
    const k = key(tag);
    if (!k) return;
    const seen = byKey.get(k);
    if (!seen) byKey.set(k, { tag: tag.trim(), count });
    else if (count > seen.count) byKey.set(k, { tag: tag.trim(), count: count + seen.count });
    else seen.count += count;
  };
  Object.entries(counts).forEach(([tag, count]) => add(tag, count));
  [...extra, ...builtIn].forEach((tag) => add(tag, 0));
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' }));
}

/** What the picker shows: the top tags and the rest ("More tags"), without the ones already on the note. */
export function groupTagOptions(options: TagOption[], selected: readonly string[], query = '', top = TOP_TAGS): TagOptionGroups {
  const chosen = new Set(selected.map(key));
  const open = options.filter((o) => !chosen.has(key(o.tag)));
  const q = key(query);
  if (q) {
    const hits = open.filter((o) => key(o.tag).includes(q));
    const starts = hits.filter((o) => key(o.tag).startsWith(q));
    return { top: [...starts, ...hits.filter((o) => !key(o.tag).startsWith(q))], more: [] };
  }
  return { top: open.slice(0, top), more: open.slice(top) };
}

/** The spelling to store for typed text: an existing tag with the same letters (any case) keeps its spelling. */
export function canonicalTag(input: string, options: TagOption[]): string {
  const k = key(input);
  return options.find((o) => key(o.tag) === k)?.tag ?? input.trim();
}
