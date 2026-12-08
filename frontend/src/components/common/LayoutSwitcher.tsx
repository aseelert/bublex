import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { anchorPanel, type PanelPos } from '../../utils/layout/anchorPanel';
import { LayoutGrid, Check, Moon, Sun, X } from 'lucide-react';
import { LAYOUTS } from '../../utils/layout/layoutManager';
import { useLayoutContext } from '../../contexts/LayoutContext';
import ModeToggle, { ChromeToggle } from './ModeToggle';

export default function LayoutSwitcher() {
  const { layout, setLayout, mode, setMode, resolvedMode, toggleMode, chromes, setChrome } = useLayoutContext();
  const activeLabel = LAYOUTS.find((l) => l.id === layout)?.label.replace(' (current)', '') ?? 'Layout';
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [panelPos, setPanelPos] = useState<PanelPos | null>(null);

  // Recompute position on open or resize
  useEffect(() => {
    if (!open) return;
    const compute = () => {
      if (!btnRef.current) return;
      setPanelPos(anchorPanel(btnRef.current));
    };
    compute();
    window.addEventListener('resize', compute);
    return () => window.removeEventListener('resize', compute);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [open]);

  const isDark = resolvedMode === 'dark';

  return (
    <div className="relative flex items-center gap-0.5">
      <button
        onClick={toggleMode}
        title={isDark ? `Switch ${activeLabel} to light` : `Switch ${activeLabel} to dark`}
        aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        className="topnav-tool"
      >
        {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        <span className="bx-tool-label">{isDark ? 'Light mode' : 'Dark mode'}</span>
      </button>
      <button
        ref={btnRef}
        onClick={() => setOpen((o) => !o)}
        title="Workspace layout"
        aria-label="Change workspace layout"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`topnav-tool${open ? ' is-open' : ''}`}
      >
        <LayoutGrid className="w-4 h-4" />
        <span className="bx-tool-label">Layout</span>
      </button>

      {open && panelPos && createPortal(
        <>
          {/* backdrop */}
          <div role="presentation"
            className="fixed inset-0"
            style={{ zIndex: 110 }}
            onClick={() => setOpen(false)}
          />
          {/* panel — same shell as the notification / filter popups */}
          <div role="menu" className="notif-panel layout-panel" style={{ zIndex: 111, ...panelPos }}>
            <div className="notif-head">
              <div className="notif-title">
                <span className="notif-title-icon"><LayoutGrid className="w-4 h-4" /></span>
                <h3>Workspace</h3>
              </div>
              <button onClick={() => setOpen(false)} className="notif-iconbtn" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="layout-list">
              <div className="layout-label">Layout</div>
              {LAYOUTS.map((l) => {
                const on = layout === l.id;
                return (
                  <button
                    key={l.id}
                    role="menuitemradio"
                    aria-checked={on}
                    onClick={() => setLayout(l.id)}
                    className={`layout-row ${on ? 'is-on' : ''}`}
                  >
                    <LayoutGlyph id={l.id} active={on} />
                    <span className="flex-1 min-w-0 text-left">
                      <span className="layout-row-name">{l.label}</span>
                      <span className="layout-row-desc">{l.description}</span>
                    </span>
                    {on && <Check className="w-4 h-4 text-primary shrink-0" />}
                  </button>
                );
              })}
            </div>

            {/* Light / dark is remembered separately for each layout */}
            <div className="layout-foot">
              <div className="layout-label">{activeLabel} appearance</div>
              <ModeToggle size="sm" label={`${activeLabel} appearance`} value={mode} onChange={(m) => setMode(layout, m)} className="w-full [&>button]:flex-1" />
              {layout !== 'bubble' && (
                <>
                  <div className="layout-label mt-3 mb-2">Side &amp; top navigation</div>
                  <ChromeToggle
                    size="sm"
                    value={chromes[layout]}
                    onChange={(c) => setChrome(layout, c)}
                    disabled={resolvedMode === 'dark'}
                    className="w-full [&>button]:flex-1"
                  />
                  {resolvedMode === 'dark' && (
                    <p className="mt-1.5 text-[11px] text-apple-gray-400">Applies in light mode — dark mode is dark throughout.</p>
                  )}
                </>
              )}
            </div>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}

function LayoutGlyph({ id, active }: { id: string; active: boolean }) {
  const bar = active ? 'bg-primary' : 'bg-apple-gray-300';
  const frame =
    'flex items-stretch gap-[2px] w-7 h-5 rounded-[3px] overflow-hidden border border-apple-gray-200 shrink-0 p-[2px]';
  const cell = (w: number, key: number) => (
    <span key={key} className={`${bar} rounded-[1px]`} style={{ flexGrow: w }} />
  );

  if (id === 'bubble') {
    return (
      <span className={frame}>
        <span className="flex flex-col items-center gap-[2px]" style={{ flexGrow: 1 }}>
          {[0, 1, 2].map((i) => <span key={i} className={`${bar} rounded-full w-[3px] h-[3px]`} />)}
        </span>
        {cell(2, 0)}
        {cell(5, 1)}
        <span className="flex flex-col gap-[1.5px]" style={{ flexGrow: 2 }}>
          {[0, 1, 2].map((i) => <span key={i} className={`${bar} rounded-[2px] flex-1`} />)}
        </span>
      </span>
    );
  }

  return <span className={frame}>{[2, 3, 7, 2].map((w, i) => cell(w, i))}</span>;
}
