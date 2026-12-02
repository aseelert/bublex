/**
 * Toast with an Undo button. Mounts itself on first use (no host component needed), so any code can call
 * `showUndoToast({ message, onUndo })`. Used after every archive (8 seconds to take it back).
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Undo2, X } from 'lucide-react';

interface UndoToastItem {
  id: number;
  message: string;
  onUndo: () => void | Promise<void>;
  duration: number;
}

let nextId = 1;
let items: UndoToastItem[] = [];
const listeners = new Set<() => void>();
let mounted = false;

const emit = () => listeners.forEach((l) => l());

function ensureMounted() {
  if (mounted || typeof document === 'undefined') return;
  mounted = true;
  const host = document.createElement('div');
  host.id = 'undo-toast-host';
  document.body.appendChild(host);
  createRoot(host).render(<UndoToastHost />);
}

export function dismissUndoToast(id: number) {
  items = items.filter((i) => i.id !== id);
  emit();
}

/** Shows `message` with an Undo button for `duration` ms (default 8 s). Returns the toast id. */
export function showUndoToast(opts: { message: string; onUndo: () => void | Promise<void>; duration?: number }): number {
  ensureMounted();
  const id = nextId++;
  items = [...items, { id, message: opts.message, onUndo: opts.onUndo, duration: opts.duration ?? 8000 }];
  emit();
  return id;
}

function UndoToastRow({ item }: { item: UndoToastItem }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => dismissUndoToast(item.id), item.duration);
    return () => window.clearTimeout(t);
  }, [item.id, item.duration]);
  const undo = async () => {
    setBusy(true);
    try { await item.onUndo(); } finally { dismissUndoToast(item.id); }
  };
  return (
    <div className="undo-toast" role="status">
      <span className="undo-toast-msg">{item.message}</span>
      <button type="button" className="undo-toast-btn" onClick={() => void undo()} disabled={busy}>
        <Undo2 className="w-3.5 h-3.5" /> Undo
      </button>
      <button type="button" className="undo-toast-x" onClick={() => dismissUndoToast(item.id)} aria-label="Close">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export function UndoToastHost() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  if (items.length === 0) return null;
  return (
    <div className="undo-toast-stack" aria-live="polite">
      {items.map((i) => <UndoToastRow key={i.id} item={i} />)}
    </div>
  );
}
