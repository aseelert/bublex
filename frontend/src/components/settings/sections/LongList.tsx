/**
 * Building blocks for the long lists in Settings (Product highlights, Images, Customers, People,
 * Accounts, Backup): foldable groups that remember their state, "Show more", the A–Z jump and
 * windowed rows for big lists. Grouping and paging logic: `utils/settings/longLists.ts`.
 * Styles: `styles/bubble/pages-settings-lists.css`.
 */
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import WindowedItem, { WindowRootContext } from '../../notes/WindowedItem';
import { getJSON, setJSON } from '../../../utils/storage';
import { ALPHABET, isGroupOpen, withAllGroups, withGroupOpen } from '../../../utils/settings/longLists';
import { VIRTUALIZE_THRESHOLD } from '../../../utils/layout/listWindow';
import { getAccountBrand } from '../../../utils/account';
import type { Account } from '../../../types';

const FOLD_KEY = 'bublex.settingsFold.';

function readOverrides(listKey: string): Record<string, boolean> {
  const raw = getJSON<unknown>(FOLD_KEY, {}, listKey);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'boolean') out[k] = v;
  return out;
}

/**
 * Fold state of the groups of one list, kept on this device (`bublex.settingsFold.<listKey>`).
 * Groups nobody touched follow the default (`openFirst`); a search opens every group with a hit.
 */
export function useFoldState(listKey: string, opts: { openFirst: number; forceOpen?: boolean }) {
  const [overrides, setOverrides] = useState<Record<string, boolean>>(() => readOverrides(listKey));
  const save = useCallback(
    (next: Record<string, boolean>) => {
      setOverrides(next);
      setJSON(FOLD_KEY, next, listKey);
    },
    [listKey],
  );
  const { openFirst, forceOpen } = opts;
  return {
    isOpen: (group: string, index: number) => isGroupOpen(group, index, overrides, { openFirst, forceOpen }),
    setOpen: (group: string, open: boolean) => save(withGroupOpen(overrides, group, open)),
    setAll: (groups: readonly string[], open: boolean) => save(withAllGroups(overrides, groups, open)),
  };
}

interface FoldGroupProps {
  /** Prefix of the element ids (header `${id}-h`, body `${id}-body`). */
  id: string;
  title: ReactNode;
  count: ReactNode;
  open: boolean;
  onToggle: (open: boolean) => void;
  /** Small icon or avatar before the title. */
  icon?: ReactNode;
  /** Text at the right end of the header (size, date range, ...). */
  meta?: ReactNode;
  tone?: 'warn';
  /** Inside another card: no card of its own, only the header line. */
  flat?: boolean;
  testId?: string;
  children: ReactNode;
}

/** A card with a header button that folds its rows (aria-expanded; Enter and Space fold, as every button). */
export function FoldGroup({ id, title, count, open, onToggle, icon, meta, tone, flat, testId, children }: FoldGroupProps) {
  return (
    <section className={`bx-ll-group${open ? ' is-open' : ''}${tone ? ` is-${tone}` : ''}${flat ? ' is-flat' : ''}`} data-testid={testId} aria-labelledby={`${id}-h`}>
      <h3 className="bx-ll-h" id={`${id}-h`}>
        <button type="button" className="bx-ll-hbtn" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => onToggle(!open)}>
          <ChevronRight className="bx-ll-chev" aria-hidden="true" />
          {icon}
          <span className="bx-ll-title">{title}</span>
          <span className="bx-ll-n">{count}</span>
          {meta && <span className="bx-ll-meta">{meta}</span>}
        </button>
      </h3>
      {open && (
        <div id={`${id}-body`} className="bx-ll-body">
          {children}
        </div>
      )}
    </section>
  );
}

/** "Open all" and "Fold all" for the groups of a list. */
export function FoldAllButtons({ onOpenAll, onFoldAll, label }: { onOpenAll: () => void; onFoldAll: () => void; label: string }) {
  return (
    <div className="bx-ll-foldall" role="group" aria-label={label}>
      <button type="button" onClick={onOpenAll}>Open all</button>
      <button type="button" onClick={onFoldAll}>Fold all</button>
    </div>
  );
}

/** "Show 12 more" (and "Show all 40" when more than one step is left). Nothing when all rows show. */
export function ShowMore({ rest, next, onMore, onAll, noun, testId }: { rest: number; next: number; onMore: () => void; onAll?: () => void; noun: string; testId?: string }) {
  if (rest <= 0) return null;
  return (
    <div className="bx-ll-more" data-testid={testId}>
      <button type="button" onClick={onMore}>Show {next} more {noun}</button>
      {onAll && rest > next && <button type="button" onClick={onAll}>Show all {rest}</button>}
    </div>
  );
}

/** A–Z jump: one button per letter, letters without entries are disabled. */
export function AlphaJump({ available, onJump, label }: { available: ReadonlySet<string>; onJump: (letter: string) => void; label: string }) {
  return (
    <nav className="bx-az" aria-label={label} data-testid="alpha-jump">
      {ALPHABET.map((l) => (
        <button
          key={l}
          type="button"
          disabled={!available.has(l)}
          onClick={() => onJump(l)}
          aria-label={l === '#' ? 'Jump to names that start with a digit or sign' : `Jump to ${l}`}
        >
          {l}
        </button>
      ))}
    </nav>
  );
}

/** The nearest ancestor that scrolls (null: the page itself scrolls, as Settings does today). */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/**
 * Root of a windowed list inside the Settings page: rows far outside the visible area are replaced by
 * spacers of their measured height (`WindowedItem`, the same windowing as the notes list). The scroll
 * root (the page, or a scrolling ancestor) is found in a layout effect, before the rows start observing.
 */
export function WindowRoot({ children, className }: { children: ReactNode; className?: string }) {
  const rootRef = useRef<HTMLElement | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    rootRef.current = scrollParent(anchor.current);
  }, []);
  return (
    <WindowRootContext.Provider value={rootRef}>
      <div ref={anchor} className={className}>
        {children}
      </div>
    </WindowRootContext.Provider>
  );
}

/** Windowed from `VIRTUALIZE_THRESHOLD` (60) visible rows; smaller lists keep the plain markup. */
export function shouldWindow(visibleRows: number): boolean {
  return visibleRows >= VIRTUALIZE_THRESHOLD;
}

/** One row of a windowed list (`forced` keeps it rendered, for example while it is being edited). */
export function WindowedRow({ index, enabled, forced = false, children }: { index: number; enabled: boolean; forced?: boolean; children: ReactNode }) {
  return (
    <WindowedItem index={index} enabled={enabled} forced={forced}>
      {children}
    </WindowedItem>
  );
}

/** The round 28 px icon of an account (its own icon and colour, else the brand fallback). */
export function AccountBadge({ account, size = 28 }: { account: Pick<Account, 'name'> & Partial<Account>; size?: number }) {
  const brand = getAccountBrand(account as Account);
  const Icon = brand.Icon;
  const hex = brand.bgColor && /^#[0-9a-f]{6}$/i.test(brand.bgColor) ? brand.bgColor : null;
  return (
    <span
      className={`bx-ll-acc ${hex ? '' : brand.bg}`}
      style={{ width: size, height: size, ...(hex ? { background: `${hex}33` } : {}) }}
      aria-hidden="true"
    >
      <Icon className={brand.iconColor ? '' : brand.text} style={{ width: size * 0.55, height: size * 0.55, ...(brand.iconColor ? { color: brand.iconColor } : {}) }} />
    </span>
  );
}
