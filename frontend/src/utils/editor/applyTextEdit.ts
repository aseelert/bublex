import type { TextEdit, TextState } from './textTransforms';

export function readTextState(el: HTMLTextAreaElement): TextState {
  return { value: el.value, selStart: el.selectionStart, selEnd: el.selectionEnd };
}

/**
 * Applies a TextEdit to a textarea or a text input.
 *
 * Primary path: select the range and run document.execCommand('insertText' |
 * 'delete'). The browser then records the change in the native undo stack
 * (Cmd/Ctrl+Z keeps working, one step per edit) and fires a real `input`
 * event, so React's onChange and the existing autosave see it as typing.
 *
 * Fallback: execCommand is deprecated and can be disabled or unsupported
 * (older Firefox, some embedded webviews). If it fails or the resulting text
 * is not what we expected, use setRangeText plus a synthetic `input` event.
 * That still updates React state, but the browser drops the undo history for
 * that edit - the one tradeoff of this approach.
 */
export function applyTextEdit(el: HTMLTextAreaElement | HTMLInputElement, edit: TextEdit): void {
  const before = el.value;
  const expected = before.slice(0, edit.from) + edit.insert + before.slice(edit.to);

  el.focus();
  el.setSelectionRange(edit.from, edit.to);

  let ok = false;
  try {
    if (edit.insert === '') {
      ok = edit.from === edit.to ? true : document.execCommand('delete');
    } else {
      ok = document.execCommand('insertText', false, edit.insert);
    }
  } catch {
    ok = false;
  }

  if (!ok || el.value !== expected) {
    el.value = before; // reset any partial result before the fallback
    el.setRangeText(edit.insert, edit.from, edit.to, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  el.setSelectionRange(edit.selStart, edit.selEnd);
}
