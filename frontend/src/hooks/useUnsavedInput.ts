/**
 * Unsaved input on a page (#190). A form reports it with `useUnsavedInput` or `useUnsavedForm`; whoever takes the form
 * away (Settings, when another section is chosen) asks `mayLeave` first. Leaving the page warns too.
 * Dialogs use `useDialogClose` instead.
 */
import { useEffect, useRef } from 'react';
import { confirmDialog } from '../components/common/confirmDialog';
import { useBeforeUnload } from './useDialogClose';

const forms = new Set<symbol>();

export function useUnsavedInput(dirty: boolean): void {
  useBeforeUnload(dirty);
  useEffect(() => {
    if (!dirty) return;
    const form = Symbol('unsaved');
    forms.add(form);
    return () => { forms.delete(form); };
  }, [dirty]);
}

/** A form that opens and closes in a list: `which` names the open one ("new", an id) or is null, `values` are its
 * fields. Unsaved = the fields differ from what they were when it opened. */
export function useUnsavedForm(which: string | number | null, values: unknown): void {
  const now = JSON.stringify(values);
  const start = useRef<{ which: string | number | null; json: string }>({ which: null, json: now });
  if (start.current.which !== which) start.current = { which, json: now };
  useUnsavedInput(which !== null && now !== start.current.json);
}

export const hasUnsavedInput = () => forms.size > 0;

/** True when nothing is unsaved, or the user chose to discard it. */
export async function mayLeave(): Promise<boolean> {
  return !hasUnsavedInput() || confirmDialog({
    title: 'Unsaved changes',
    message: 'You have unsaved changes. Discard them, or keep editing.',
    confirmLabel: 'Discard changes',
    cancelLabel: 'Keep editing',
  });
}
