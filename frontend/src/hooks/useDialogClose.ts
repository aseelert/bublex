/**
 * Shared dialog closing rules (#156).
 *
 * - `useEscapeClose` registers a dialog on one shared stack. Esc only reaches the TOP-MOST dialog,
 *   so a confirm box opened over an editor closes first, then the editor on the next Esc.
 * - `useBeforeUnload` warns when the page is left or reloaded while a dialog holds unsaved input.
 * - `useDialogClose` combines both with a dirty check: clean dialogs close at once, dirty ones ask
 *   (Keep editing / Discard / Save and close, see UnsavedChangesDialog).
 *
 * Esc inside a text field with the editor key bindings is first used to free Tab and stops
 * propagation, so it does not reach this listener; the second Esc closes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

type Entry = { current: () => void };
const stack: Entry[] = [];
let listening = false;

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
  const top = stack[stack.length - 1];
  if (!top) return;
  e.preventDefault();
  top.current();
}

/** Exposed for tests. */
export function escapeStackSize(): number {
  return stack.length;
}

export function useEscapeClose(handler: () => void, active: boolean = true): void {
  const ref = useRef<Entry>({ current: handler });
  ref.current.current = handler;
  useEffect(() => {
    if (!active) return;
    const entry = ref.current;
    stack.push(entry);
    if (!listening) {
      window.addEventListener('keydown', onKeyDown);
      listening = true;
    }
    return () => {
      const i = stack.indexOf(entry);
      if (i >= 0) stack.splice(i, 1);
      if (stack.length === 0 && listening) {
        window.removeEventListener('keydown', onKeyDown);
        listening = false;
      }
    };
  }, [active]);
}

export function useBeforeUnload(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
}

interface Options {
  dirty: boolean;
  onClose: () => void;
  /** Save and then close. Without it the dialog offers only Keep editing / Discard. */
  onSave?: () => Promise<void> | void;
  /** False while the dialog is not shown (default true). */
  active?: boolean;
  /** Lets inner popups of the dialog take Esc first: return true when it was used. */
  onEscape?: () => boolean;
}

export function useDialogClose({ dirty, onClose, onSave, active = true, onEscape }: Options) {
  const [confirming, setConfirming] = useState(false);

  const requestClose = useCallback(() => {
    if (dirty) setConfirming(true);
    else onClose();
  }, [dirty, onClose]);

  // The confirm box has its own Esc (ModalDialog) and sits above this one on the stack.
  useEscapeClose(() => {
    if (onEscape?.()) return;
    requestClose();
  }, active);
  useBeforeUnload(active && dirty);

  const discard = useCallback(() => {
    setConfirming(false);
    onClose();
  }, [onClose]);
  const saveAndClose = useCallback(async () => {
    setConfirming(false);
    await onSave?.();
  }, [onSave]);

  return {
    requestClose,
    confirming,
    keepEditing: () => setConfirming(false),
    discard,
    saveAndClose: onSave ? saveAndClose : undefined,
  };
}
