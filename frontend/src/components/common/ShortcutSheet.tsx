/** Keyboard shortcut cheat-sheet (opened with ?). Lists every binding that is active on the current page. */
import { useMemo, useRef } from 'react';
import { X } from 'lucide-react';
import { useHotkeyList } from '../../hooks/useHotkeys';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { comboKeys } from '../../utils/hotkeys/hotkeys';

export default function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const entries = useHotkeyList();
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEscapeClose(onClose);
  useFocusTrap(rootRef, true, closeRef);

  const groups = useMemo(() => {
    const byGroup = new Map<string, Map<string, string[][]>>();
    for (const e of entries) {
      if (!e.enabled) continue;
      const g = byGroup.get(e.group) ?? new Map<string, string[][]>();
      g.set(e.description, [...(g.get(e.description) ?? []), ...e.combos.map((c) => comboKeys(c))]);
      byGroup.set(e.group, g);
    }
    const order = ['Everywhere', 'General', 'Lists'];
    return [...byGroup.entries()].sort((a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99));
  }, [entries]);

  return (
    <div className="cp-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cp cp-sheet" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" ref={rootRef} tabIndex={-1}>
        <div className="cp-sh-h"><h2>Keyboard shortcuts</h2><button type="button" className="cp-x" ref={closeRef} onClick={onClose} aria-label="Close"><X /></button></div>
        <div className="cp-sh-b">
          {groups.map(([name, rows]) => (
            <section key={name} aria-label={name}>
              <h3>{name}</h3>
              <dl>
                {[...rows.entries()].map(([desc, combos]) => (
                  <div key={desc} className="cp-row">
                    <dt>{desc}</dt>
                    <dd>{combos.map((keys, i) => <span key={i} className="cp-combo">{keys.map((k, j) => <kbd key={j}>{k}</kbd>)}</span>)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <p className="cp-sh-f"><kbd>Tab</kbd> in an empty field takes its grey suggested text where the Tab key is shown.<br />Single-key shortcuts pause while you type in a field or a dialog is open.</p>
      </div>
    </div>
  );
}
