/**
 * Promise-based replacement for window.confirm(), built on ModalDialog.
 * Mounts itself on first use (like showUndoToast), so any code can do:
 *   if (!(await confirmDialog({ title: 'Delete note?', message: '...', confirmLabel: 'Delete' }))) return;
 * Esc, the close button and the backdrop cancel (the safe choice).
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ModalDialog from './ModalDialog';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

interface Pending extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

let pending: Pending | null = null;
const listeners = new Set<() => void>();
let mounted = false;
const emit = () => listeners.forEach((l) => l());

function ensureMounted() {
  if (mounted || typeof document === 'undefined') return;
  mounted = true;
  const host = document.createElement('div');
  host.id = 'confirm-dialog-host';
  document.body.appendChild(host);
  createRoot(host).render(<ConfirmDialogHost />);
}

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  ensureMounted();
  pending?.resolve(false);
  return new Promise<boolean>((resolve) => {
    pending = { ...opts, resolve };
    emit();
  });
}

function settle(ok: boolean) {
  const p = pending;
  pending = null;
  p?.resolve(ok);
  emit();
}

export function ConfirmDialogHost() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  if (!pending) return null;
  return (
    <ModalDialog
      title={pending.title}
      message={pending.message}
      confirmLabel={pending.confirmLabel ?? 'Confirm'}
      cancelLabel={pending.cancelLabel ?? 'Cancel'}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  );
}
