/**
 * Tab takes the grey suggested text of an empty field.
 *
 * A field takes part when it carries `data-suggest`:
 *   <input placeholder="e.g. Weekly status call" data-suggest />     Tab writes "Weekly status call"
 *   <textarea placeholder="Follow up: …" data-suggest="Make it…" />  Tab writes the given text
 *
 * It is opt-in on purpose: labels ("Full name"), search boxes, formats ("https://…"), secrets and facts about people
 * or money must not be filled by someone who only tabs through a form.
 *
 * Tab moves on as usual when the field has text, and also when the suggestion was already taken since the field got
 * the focus (so a cleared field does not hold the keyboard). Shift+Tab always moves back.
 */
import { applyTextEdit } from '../editor/applyTextEdit';

type Field = HTMLInputElement | HTMLTextAreaElement;

/** The usable part of a placeholder: the text after "e.g." or "For example:", else all of it. */
export function suggestionFromPlaceholder(placeholder: string): string {
  const example = /(?:\be\.g\.,?|\bfor example:?)\s+/i.exec(placeholder);
  if (!example) return placeholder.trim();
  const text = placeholder.slice(example.index + example[0].length).trim();
  // "Product name (e.g. Nimbus)": the bracket belongs to the label
  return placeholder.slice(0, example.index).trimEnd().endsWith('(') ? text.replace(/\)$/, '') : text;
}

/** The text Tab would write into this element now, or null when Tab should do what it always does. */
export function suggestionFor(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return null;
  const given = target.dataset.suggest;
  if (given === undefined || target.value !== '' || target.disabled || target.readOnly || target.type === 'password') return null;
  return (given === '' || given === 'true' ? suggestionFromPlaceholder(target.placeholder) : given) || null;
}

/** Starts listening; returns the function that stops it. */
export function installSuggestTab(): () => void {
  let taken: Field | null = null;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return;
    const text = suggestionFor(e.target);
    if (text === null || e.target === taken) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // a dialog's focus trap must not move the focus as well
    taken = e.target as Field;
    applyTextEdit(taken, { from: 0, to: 0, insert: text, selStart: text.length, selEnd: text.length });
  };
  const onFocusOut = () => { taken = null; };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('focusout', onFocusOut, true);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('focusout', onFocusOut, true);
  };
}
