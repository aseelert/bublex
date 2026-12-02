/** Hands a prepared title and text to the next new-note editor (Home → Teams transcript). Read once, then removed. */
export const NEW_NOTE_DRAFT_KEY = 'bublex.newNoteDraft';

export function stashNewNoteDraft(draft: { title?: string; content?: string }): void {
  sessionStorage.setItem(NEW_NOTE_DRAFT_KEY, JSON.stringify(draft));
}
