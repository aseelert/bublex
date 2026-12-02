/**
 * Undo bookkeeping for "Apply" in the AI Rewrite preview (BL-020).
 *
 * Applying a rewrite replaces the note text in the editor. We keep the text from before the
 * apply so the user can step back. If the text was edited after applying, undoing would also
 * throw those edits away, which the UI confirms first (`undoNeedsConfirmation`).
 */

export interface RewriteUndoEntry {
  /** Text before the rewrite was applied. */
  before: string;
  /** Text the rewrite put into the editor. */
  after: string;
}

export function makeUndoEntry(before: string, after: string): RewriteUndoEntry | null {
  return before === after ? null : { before, after };
}

/** True when the editor text no longer equals what the rewrite produced. */
export function undoNeedsConfirmation(entry: RewriteUndoEntry, current: string): boolean {
  return current !== entry.after;
}

/** The text to put back into the editor. */
export function undoResult(entry: RewriteUndoEntry): string {
  return entry.before;
}
