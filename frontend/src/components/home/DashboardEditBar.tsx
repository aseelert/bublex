/**
 * The bar under the Home header while "Edit dashboard" is on: card count, layout templates, Add card, free or
 * packed placement, Reset and Done. Replacing the board (template, Reset) always offers Undo. Esc leaves edit mode
 * (a dialog, the card settings or the templates menu on top take the first Esc).
 */
import { useRef, useState } from 'react';
import { Check, LayoutGrid, LayoutTemplate, Move, Plus, RotateCcw } from 'lucide-react';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { showUndoToast } from '../common/UndoToast';
import { TEMPLATES, applyTemplate, setFree, type Dashboard } from '../../utils/home/dashboard';

export default function DashboardEditBar({ dash, onChange, onAdd, onDone }: {
  dash: Dashboard; onChange: (d: Dashboard) => void; onAdd: () => void; onDone: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const latest = useRef(dash);
  latest.current = dash;
  useEscapeClose(onDone);
  useEscapeClose(() => setMenu(false), menu);

  // replace the whole board, with a way back
  const replace = (next: Dashboard, message: string) => {
    const before = dash;
    onChange(next);
    showUndoToast({ message, onUndo: () => onChange(before) });
  };
  const n = dash.cards.length;
  return (
    <div className="bx-editbar" role="toolbar" aria-label="Edit dashboard">
      <span className="bx-editbar-t">
        <LayoutGrid className="w-4 h-4" aria-hidden="true" /><b>Editing the dashboard</b>
        <span className="bx-editbar-n" data-testid="home-card-count">{n} {n === 1 ? 'card' : 'cards'}</span>
        <small>Drag a card by its grip, pull an edge to resize; the gear sets view, filters and size.</small>
      </span>
      <span className="bx-editbar-a">
        <span className="bx-editbar-menu">
          <button type="button" className="bx-pill bx-pill-ghost" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)} data-testid="home-templates"><LayoutTemplate className="w-4 h-4" />Layouts</button>
          {menu && (
            <>
              <div role="presentation" className="bx-editbar-veil" onMouseDown={() => setMenu(false)} />
              <div className="bx-editbar-pop" role="menu" aria-label="Layouts">
                {TEMPLATES.map((t) => (
                  <button key={t.id} type="button" role="menuitem" onClick={() => { setMenu(false); replace(applyTemplate(dash, t.id), `Layout "${t.label}" applied.`); }}>
                    <b>{t.label}</b><small>{t.hint}</small>
                  </button>
                ))}
              </div>
            </>
          )}
        </span>
        <button type="button" className="bx-pill bx-pill-ghost" onClick={onAdd} data-testid="home-add-card"><Plus className="w-4 h-4" />Add card</button>
        <button type="button" className={`bx-pill bx-pill-ghost${dash.free ? ' is-on' : ''}`} aria-pressed={dash.free === true} onClick={() => onChange(setFree(dash, !dash.free))}
          title={dash.free ? 'Cards stay where you drop them. Click to pack them upwards again.' : 'Cards are packed upwards. Click to place them freely, with gaps.'} data-testid="home-free"><Move className="w-4 h-4" />{dash.free ? 'Free placement' : 'Packed'}</button>
        <button type="button" className="bx-pill bx-pill-ghost" onClick={() => replace(applyTemplate(dash, 'standard'), 'Back to the standard cards.')} title="Back to the standard cards (you can undo it)"><RotateCcw className="w-4 h-4" />Reset</button>
        <button type="button" className="bx-pill bx-pill-pri" onClick={onDone} data-testid="home-edit-done"><Check className="w-4 h-4" />Done</button>
      </span>
    </div>
  );
}
