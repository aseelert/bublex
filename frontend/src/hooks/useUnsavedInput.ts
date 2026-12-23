/**
 * Unsaved input on a page (#190). A form reports it with `useUnsavedInput` or `useUnsavedForm`; whoever takes the form
 * away (Settings, when another section is chosen) asks `mayLeave` first. Leaving the page warns too.
 * Dialogs use `useDialogClose` instead.
 */
import { useEffect, useRef } from 'react';
import { confirmDialog } from '../components/common/confirmDialog';
import { useBeforeUnload } from './useDialogClose';

/** The unsaved forms; true = the form also goes away with its Settings tab. */
const forms = new Map<symbol, boolean>();

export function useUnsavedInput(dirty: boolean, inTab = false): void {
  useBeforeUnload(dirty);
  useEffect(() => {
    if (!dirty) return;
    const form = Symbol('unsaved');
    forms.set(form, inTab);
    return () => { forms.delete(form); };
  }, [dirty, inTab]);
}

/** A form that opens and closes in a list: `which` names the open one ("new", an id) or is null, `values` are its
 * fields. Unsaved = the fields differ from what they were when it opened. */
export function useUnsavedForm(which: string | number | null, values: unknown, inTab = false): void {
  const now = JSON.stringify(values);
  const start = useRef<{ which: string | number | null; json: string }>({ which: null, json: now });
  if (start.current.which !== which) start.current = { which, json: now };
  useUnsavedInput(which !== null && now !== start.current.json, inTab);
}

export const hasUnsavedInput = () => forms.size > 0;
export const hasUnsavedInTab = () => [...forms.values()].includes(true);

/** True when nothing is unsaved, or the user chose to discard it. */
export async function mayLeave(): Promise<boolean> {
  return !hasUnsavedInput() || confirmDialog({
    title: 'Unsaved changes',
    message: 'You have unsaved changes. Discard them, or keep editing.',
    confirmLabel: 'Discard changes',
    cancelLabel: 'Keep editing',
  });
}
