/**
 * useEditorKeybindings
 * ====================
 * Writing-field keyboard behaviour for plain <textarea> markdown editors:
 *
 *   Tab / Shift+Tab        indent / outdent the line(s) instead of moving focus
 *   Esc, then Tab          release the Tab key so keyboard users can leave the field
 *   Enter                  continue "-", "*", "1." and "[ ]" lists; empty item ends the list
 *   Cmd/Ctrl+B / I / K     bold / italic / link
 *   Cmd/Ctrl+Shift+X       toggle a "[ ]" checkbox on the line(s)
 *   Cmd/Ctrl+Enter         save (when onSave is given)
 *   paste URL over text    makes a markdown link
 *
 * The text logic is in utils/editor/textTransforms (pure, unit tested); this
 * hook is only DOM glue. IME composition is ignored. Returns handlers to
 * spread on the textarea plus `released` (Tab currently moves focus).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import { applyTextEdit, readTextState } from '../utils/editor/applyTextEdit';
import {
  indent,
  makeLink,
  onEnter,
  outdent,
  pasteOverSelection,
  toggleCheckbox,
  wrapSelection,
} from '../utils/editor/textTransforms';
import type { TextEdit } from '../utils/editor/textTransforms';

interface Options {
  /** Cmd/Ctrl+Enter. Omit when the field has no save action. */
  onSave?: () => void;
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);

export function useEditorKeybindings({ onSave }: Options = {}) {
  const [released, setReleased] = useState(false);
  const releasedRef = useRef(false);
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  const setReleasedBoth = useCallback((value: boolean) => {
    releasedRef.current = value;
    setReleased(value);
  }, []);

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.defaultPrevented) return;
      // IME composition (keyCode 229 covers Safari, which reports isComposing late).
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;

      const el = e.currentTarget;
      const mod = e.metaKey || e.ctrlKey;

      if (e.key === 'Escape') {
        // First Esc stays in the field and frees Tab; a second Esc reaches the
        // surrounding editor, which closes on Esc as before.
        if (!releasedRef.current) {
          e.stopPropagation();
          setReleasedBoth(true);
        }
        return;
      }

      if (e.key === 'Tab') {
        if (mod || e.altKey) return;
        if (releasedRef.current) {
          setReleasedBoth(false);
          return; // let focus move
        }
        const state = readTextState(el);
        if (e.shiftKey) {
          const edit = outdent(state);
          if (!edit) return; // nothing to outdent: Shift+Tab walks focus back
          e.preventDefault();
          applyTextEdit(el, edit);
          return;
        }
        e.preventDefault();
        applyTextEdit(el, indent(state));
        return;
      }

      if (releasedRef.current && !MODIFIER_KEYS.has(e.key)) setReleasedBoth(false);

      let edit: TextEdit | null = null;
      if (e.key === 'Enter') {
        if (mod) {
          if (onSaveRef.current) {
            e.preventDefault();
            onSaveRef.current();
          }
          return;
        }
        if (e.shiftKey || e.altKey) return;
        edit = onEnter(readTextState(el));
      } else if (mod && !e.altKey) {
        const key = e.key.toLowerCase();
        const state = readTextState(el);
        if (e.shiftKey) {
          if (key === 'x') edit = toggleCheckbox(state);
        } else if (key === 'b') edit = wrapSelection(state, 'bold');
        else if (key === 'i') edit = wrapSelection(state, 'italic');
        else if (key === 'k') edit = makeLink(state);
      }

      if (edit) {
        e.preventDefault();
        applyTextEdit(el, edit);
      }
    },
    [setReleasedBoth],
  );

  const onPaste = useCallback((e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.defaultPrevented) return;
    const data = e.clipboardData;
    if (!data || Array.from(data.items ?? []).some((item) => item.type.startsWith('image/'))) return;
    const edit = pasteOverSelection(readTextState(e.currentTarget), data.getData('text/plain'));
    if (!edit) return;
    e.preventDefault();
    applyTextEdit(e.currentTarget, edit);
  }, []);

  const onBlur = useCallback(() => setReleasedBoth(false), [setReleasedBoth]);

  return { handlers: { onKeyDown, onPaste, onBlur }, released };
}
