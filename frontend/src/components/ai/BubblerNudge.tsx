import { useEffect, useRef, useState } from 'react';
import { useAiEnabled } from '../../hooks/useAiEnabled';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  FIRST_LINE_MS, MOVE_MS, NEXT_LINE_MS, nudgesEnabled, pickLine, pickMove, randomBetween, setNudgesEnabled, shouldStayQuiet,
  type NudgeMove,
} from './bubblerNudges';

const LAUNCHER = 'button[aria-label="Open My AI Bubbler"]';

const MOVE_CLASS: Record<NudgeMove, string> = {
  'nudge-left': 'bx-nudge-left',
  'nudge-up': 'bx-nudge-up',
  jump: 'bx-nudge-jump',
  freeze: 'bx-nudge-freeze',
  wobble: 'bx-nudge-wobble',
};

function launcher(): HTMLElement | null {
  return document.querySelector<HTMLElement>(LAUNCHER);
}

function quietNow(lastInputAt: number): boolean {
  const el = document.activeElement as HTMLElement | null;
  const typing = !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
  const dialogOpen = !!document.querySelector('[role="dialog"], .bx-bubbler, .modal-content, .bento-preview-overlay')
    || !launcher();               // the launcher hides while the Bubbler panel is open
  return shouldStayQuiet({ now: Date.now(), lastInputAt, hidden: document.hidden, dialogOpen, typing });
}

/**
 * Makes the floating Bubbler button come alive now and then: a small move
 * (nudge left, up, a jump, a freeze, a wobble) every few minutes and, more
 * rarely, a speech bubble with a hand-written line. Never while the person is
 * typing, a dialog is open or the tab is in the background; respects reduced
 * motion; "Not now" mutes it (remembered in this browser).
 */
export default function BubblerNudge() {
  const [line, setLine] = useState<string | null>(null);
  const [pos, setPos] = useState<{ right: number; bottom: number } | null>(null);
  const lastLine = useRef<string | null>(null);
  const lastInputAt = useRef(Date.now());
  const [enabled, setEnabled] = useState(nudgesEnabled);
  const aiOn = useAiEnabled(); // AI switched off: the Bubbler is hidden, so is its nudge

  // Any keyboard or pointer use counts as "busy"
  useEffect(() => {
    const mark = () => { lastInputAt.current = Date.now(); };
    window.addEventListener('keydown', mark, true);
    window.addEventListener('pointerdown', mark, true);
    return () => { window.removeEventListener('keydown', mark, true); window.removeEventListener('pointerdown', mark, true); };
  }, []);

  // Small moves
  useEffect(() => {
    if (!enabled) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    let timer: number;
    const schedule = () => {
      timer = window.setTimeout(() => {
        const btn = launcher();
        if (btn && !quietNow(lastInputAt.current)) {
          const cls = MOVE_CLASS[pickMove()];
          btn.classList.remove(...Object.values(MOVE_CLASS));
          void btn.offsetWidth; // restart the animation
          btn.classList.add(cls);
          window.setTimeout(() => btn.classList.remove(cls), 1600);
        }
        schedule();
      }, randomBetween(MOVE_MS));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [enabled]);

  // Speech bubble
  useEffect(() => {
    if (!enabled) return;
    let timer: number;
    let first = true;
    const schedule = () => {
      timer = window.setTimeout(() => {
        const btn = launcher();
        if (btn && !quietNow(lastInputAt.current)) {
          const r = btn.getBoundingClientRect();
          setPos({ right: window.innerWidth - r.right, bottom: window.innerHeight - r.top + 12 });
          const next = pickLine(lastLine.current);
          lastLine.current = next;
          setLine(next);
          btn.classList.add('bx-nudge-jump');
          window.setTimeout(() => btn.classList.remove('bx-nudge-jump'), 1600);
          window.setTimeout(() => setLine(null), 9000);
        }
        first = false;
        schedule();
      }, randomBetween(first ? FIRST_LINE_MS : NEXT_LINE_MS));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [enabled]);

  if (!aiOn || !enabled || !line || !pos) return null;
  return createPortal(
    <div className="bx-nudge-bubble" role="status" style={{ right: pos.right, bottom: pos.bottom }}>
      <button type="button" className="bx-nudge-text" onClick={() => { setLine(null); launcher()?.click(); }}>{line}</button>
      <div className="bx-nudge-actions">
        <button type="button" onClick={() => setLine(null)} aria-label="Close"><X className="w-3 h-3" /></button>
        <button type="button" className="bx-nudge-mute" onClick={() => { setNudgesEnabled(false); setEnabled(false); setLine(null); }}>Not now</button>
      </div>
    </div>,
    document.body,
  );
}
