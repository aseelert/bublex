import { NOTE_TITLE_MAX, titleCounterState } from '../../utils/editor/noteTitle';

/** "37 / 200" beside the title field; amber near the limit, red at it. */
export default function NoteTitleCounter({ length, max = NOTE_TITLE_MAX, className = '' }: { length: number; max?: number; className?: string }) {
  const state = titleCounterState(length, max);
  return (
    <span
      className={`note-title-counter is-${state} ${className}`}
      aria-live={state === 'ok' ? 'off' : 'polite'}
      title={state === 'full' ? `Titles are limited to ${max} characters` : `${max - length} characters left`}
    >
      {length} / {max}
    </span>
  );
}
