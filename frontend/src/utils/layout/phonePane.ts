/** Phone width and a window too narrow for three columns: the workspace shows one pane at a time (styles/bubble/phone.css uses the same width). */
export const PHONE_MAX = 900;
export const PHONE_QUERY = `(max-width: ${PHONE_MAX}px)`;

export type Pane = 'accounts' | 'notes' | 'note';

/** What a history entry remembers: the pane it shows and the pane it was opened from. */
export interface PaneState {
  pane?: Pane;
  from?: Pane;
}

/** The pane of an address: what its history entry says, else what the link names. */
export function paneOf(state: PaneState | null | undefined, search: string): Pane {
  if (state?.pane) return state.pane;
  const params = new URLSearchParams(search);
  if (params.has('note')) return 'note';
  return params.has('account') ? 'notes' : 'accounts';
}

/** The list the Back button goes to; null on the first pane. */
export function paneBefore(pane: Pane): Pane | null {
  return pane === 'note' ? 'notes' : pane === 'notes' ? 'accounts' : null;
}
