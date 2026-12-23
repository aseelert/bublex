/** Checkboxes of a note, addressed by their line in the Markdown (pure, unit tested). */

// Any mix of quote signs and list markers, then the box: "- [ ] a", "> 1. [x] b", "- - [ ] c"
const TASK = /^((?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))+[ \t]+\[)([ \txX])(?=\](?:[ \t]|$))/;
// The Markdown parser counts a lone \r (old Mac files) as a line break too
const LINE_BREAK = /(\r\n|\n|\r)/;

/** Is there a checkbox on this line (first line = 1)? */
export function isTaskLine(content: string, line: number): boolean {
  return TASK.test(content.split(LINE_BREAK)[(line - 1) * 2] ?? '');
}

/** The Markdown with the checkbox of one line set; null when that line has no checkbox. */
export function setTaskChecked(content: string, line: number, checked: boolean): string | null {
  const parts = content.split(LINE_BREAK); // line, break, line, break, ...
  const at = (line - 1) * 2;
  if (!TASK.test(parts[at] ?? '')) return null;
  parts[at] = parts[at].replace(TASK, (_m, before: string) => `${before}${checked ? 'x' : ' '}`);
  return parts.join('');
}
