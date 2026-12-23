/** Checkboxes of a note, addressed by their line in the Markdown (pure, unit tested). */

// Any mix of quote signs and list markers, then the box: "- [ ] a", "> 1. [x] b", "- - [ ] c"
const TASK = /^((?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))+[ \t]+\[)([ \txX])(?=\](?:[ \t]|\r?$))/;

/** Is there a checkbox on this line (first line = 1)? */
export function isTaskLine(content: string, line: number): boolean {
  return TASK.test(content.split('\n')[line - 1] ?? '');
}

/** The Markdown with the checkbox of one line set; null when that line has no checkbox. */
export function setTaskChecked(content: string, line: number, checked: boolean): string | null {
  const lines = content.split('\n');
  if (!TASK.test(lines[line - 1] ?? '')) return null;
  lines[line - 1] = lines[line - 1].replace(TASK, (_m, before: string) => `${before}${checked ? 'x' : ' '}`);
  return lines.join('\n');
}
