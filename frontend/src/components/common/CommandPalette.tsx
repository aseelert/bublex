/**
 * Command palette (Cmd+K on a Mac, Ctrl+K elsewhere).
 *
 * One search box for everything: jump to an account, note, activity or page, or run an action (new note,
 * new activity, light/dark, layout). With an empty box it lists the recent items first. Matching is fuzzy
 * (utils/hotkeys/paletteItems). Keyboard: Up/Down, Enter, Esc; Tab stays inside the dialog and the focus
 * goes back to where it was when the palette closes.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2, ChartColumn, CircleCheck, Clock, FileText, Home, LayoutGrid, ListChecks, Moon, NotebookPen, Plus, Search, Settings, Sun, X,
} from 'lucide-react';
import { getAccounts, getActionItems, searchNotes } from '../../services/api';
import type { Account, ActionItem } from '../../types';
import AiBubbles from './AiBubbles';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { useNewsEnabled, usePersonalSourcesEnabled, usePresalesLoopEnabled } from '../personal-sources/usePersonalSourcesEnabled';
import { ADD_ACCOUNT_PATH } from './NoAccountYet';
import { useLayoutContext } from '../../contexts/LayoutContext';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../utils/account/accountMask';
import { comboKeys } from '../../utils/hotkeys/hotkeys';
import { filterPaletteItems, loadRecent, pushRecent, type PaletteItem, type RecentEntry } from '../../utils/hotkeys/paletteItems';

type Cmd = PaletteItem & { run: () => void; recent?: RecentEntry };

const KIND_LABEL: Record<PaletteItem['kind'], string> = { recent: 'Recent', account: 'Account', note: 'Note', activity: 'Activity', page: 'Page', action: 'Action' };
const ICON: Record<PaletteItem['kind'], React.ReactNode> = {
  recent: <Clock />, account: <Building2 />, note: <FileText />, activity: <CircleCheck />, page: <Home />, action: <Plus />,
};

interface Props { onClose: () => void }

export default function CommandPalette({ onClose }: Props) {
  const navigate = useNavigate();
  const flag = useFeatureFlags();
  const wikiOn = usePersonalSourcesEnabled();
  const newsOn = useNewsEnabled();
  const loopOn = usePresalesLoopEnabled();
  const { toggleMode, resolvedMode } = useLayoutContext();
  const masked = useAccountMask();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [accountsFailed, setAccountsFailed] = useState(false);
  const [activities, setActivities] = useState<ActionItem[]>([]);
  const [noteHits, setNoteHits] = useState<Cmd[]>([]);
  const [searching, setSearching] = useState(false);
  const [pick, setPick] = useState<null | 'note' | 'activity'>(null);
  const [recent, setRecent] = useState<RecentEntry[]>(() => loadRecent());
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEscapeClose(onClose);
  useFocusTrap(rootRef, true, inputRef);

  useEffect(() => {
    let alive = true;
    getAccounts().then((a) => alive && setAccounts(a)).catch(() => { if (alive) { setAccounts([]); setAccountsFailed(true); } });
    getActionItems({}).then((a) => alive && setActivities(a)).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const go = (path: string, remember?: Omit<RecentEntry, 'path'>) => {
    if (remember) setRecent(pushRecent({ ...remember, path }));
    onClose();
    navigate(path);
  };

  // Notes come from the search endpoint (words and meaning), only when something is typed
  useEffect(() => {
    const q = query.trim();
    if (pick || q.length < 2) { setNoteHits([]); setSearching(false); return; }
    let alive = true;
    setSearching(true);
    const t = window.setTimeout(() => {
      searchNotes({ query: q, search_type: 'fulltext', limit: 8 })
        .then((rows) => {
          if (!alive) return;
          setNoteHits(rows.map((r) => ({
            key: `note:${r.note_id}`, kind: 'note' as const, title: r.title, subtitle: r.account_name, weight: 1,
            run: () => go(`/notes/${r.note_id}`, { key: `note:${r.note_id}`, kind: 'note', title: r.title, subtitle: r.account_name }),
          })));
        })
        .catch(() => alive && setNoteHits([]))
        .finally(() => alive && setSearching(false));
    }, 250);
    return () => { alive = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, pick]);

  const sortedAccounts = useMemo(() => [...(accounts ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [accounts]);
  const accountTitle = (name: string) => maskAccountText(name, masked);

  const actions: Cmd[] = [
    { key: 'a:new-note', kind: 'action', title: 'New note', subtitle: 'Choose the account first', keywords: 'create write add', run: () => { setPick('note'); setQuery(''); setActive(0); inputRef.current?.focus(); } },
    { key: 'a:new-activity', kind: 'action', title: 'New activity', subtitle: 'Choose the account first', keywords: 'task todo create add action item', run: () => { setPick('activity'); setQuery(''); setActive(0); inputRef.current?.focus(); } },
    { key: 'a:mode', kind: 'action', title: resolvedMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode', keywords: 'theme appearance dark light night', run: () => { toggleMode(); onClose(); } },
    { key: 'a:shortcuts', kind: 'action', title: 'Show keyboard shortcuts', keywords: 'help keys hotkeys cheat sheet', hint: '?', run: () => { onClose(); window.dispatchEvent(new CustomEvent('bublex:show-shortcuts')); } },
  ];
  const pages: Array<[string, string, string, boolean?]> = [
    ['Home', '/home', 'dashboard board'], ['Notes', '/', 'workspace accounts'], ['Today', '/today', 'overdue due digest', flag('today_digest')],
    ['Activities', '/activity', 'tasks todo action items'], ['Search', '/search', 'find'], ['Opportunities', '/opportunities', 'pipeline deals'],
    ['Goals', '/goals', 'targets achievements year', flag('goals')], ['Wiki', '/wiki', 'knowledge pages', !!wikiOn], ['News', '/news', 'headlines feeds', !!newsOn],
    ['PreSales Loop', '/presales-loop', 'presales', !!loopOn], ['LinkedIn outreach', '/linkedin', 'linkedin messages contacts', flag('linkedin_outreach')],
    ['Statistics', '/statistics', 'numbers charts'], ['Manager report', '/manager-report', 'report'], ['Clean-up', '/cleanup', 'tidy duplicates'], ['Settings', '/settings', 'preferences admin'],
  ];
  const pageItems: Cmd[] = pages.filter((p) => p[3] !== false).map(([title, path, keywords]) => ({
    key: `p:${path}`, kind: 'page' as const, title: `Go to ${title}`, keywords: `${title} ${keywords}`,
    run: () => go(path, { key: `p:${path}`, kind: 'page', title: `Go to ${title}`, subtitle: undefined }),
  }));
  const accountItems: Cmd[] = sortedAccounts.map((a) => ({
    key: `acc:${a.id}`, kind: 'account' as const, title: accountTitle(a.name), subtitle: `${a.notes_count ?? 0} notes`, isAccount: true,
    run: () => {
      if (pick === 'note') return go(`/?account=${a.id}&new=1`);
      if (pick === 'activity') return go(`/activity?new=1&account=${a.id}`);
      go(`/?account=${a.id}`, { key: `acc:${a.id}`, kind: 'account', title: accountTitle(a.name), subtitle: `${a.notes_count ?? 0} notes` });
    },
  }));
  const accountName = (id: number) => accounts?.find((a) => a.id === id)?.name ?? '';
  const activityItems: Cmd[] = activities.filter((i) => !i.is_archived).map((i) => ({
    key: `act:${i.id}`, kind: 'activity' as const, title: i.title, subtitle: accountTitle(accountName(i.account_id)), isAccount: false,
    run: () => go(`/activity?edit=${i.id}`, { key: `act:${i.id}`, kind: 'activity', title: i.title, subtitle: accountTitle(accountName(i.account_id)) }),
  }));
  const recentItems: Cmd[] = recent.map((r) => ({
    key: `recent:${r.key}`, kind: 'recent' as const, title: r.title, subtitle: r.subtitle ?? KIND_LABEL[r.kind], isAccount: r.kind === 'account', recent: r,
    run: () => go(r.path, r),
  }));

  const q = query.trim();
  const addAccount: Cmd = { key: 'a:add-account', kind: 'action', title: 'Add account', subtitle: 'There is no account to choose', run: () => go(ADD_ACCOUNT_PATH) };
  const items: Cmd[] = pick
    ? accounts?.length === 0 && !accountsFailed ? [addAccount] : filterPaletteItems(accountItems, q, 50)
    : q
      ? filterPaletteItems([...actions, ...pageItems, ...accountItems, ...activityItems], q, 25).concat(noteHits)
      : [...recentItems, ...actions, ...pageItems];

  useEffect(() => { setActive(0); }, [query, pick]);
  useEffect(() => { listRef.current?.children[active]?.scrollIntoView?.({ block: 'nearest' }); }, [active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); items[active]?.run(); }
    else if (e.key === 'Backspace' && pick && query === '') { setPick(null); }
  };

  const loading = accounts === null || searching;
  const placeholder = pick === 'note' ? 'New note: which account?' : pick === 'activity' ? 'New activity: which account?' : 'Search accounts, notes, activities, pages and actions';
  const modKeys = comboKeys('mod+k');

  return (
    <div className="cp-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cp" role="dialog" aria-modal="true" aria-label="Command palette" ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="cp-in">
          <Search aria-hidden="true" />
          <input
            ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={placeholder}
            role="combobox" aria-expanded="true" aria-controls="cp-list" aria-autocomplete="list" aria-label={placeholder}
            aria-activedescendant={items[active] ? `cp-opt-${active}` : undefined} autoComplete="off" spellCheck={false}
          />
          <button type="button" className="cp-x" onClick={onClose} aria-label="Close"><X /></button>
        </div>
        {loading && <div className="cp-wait"><AiBubbles variant="dots" label="Loading" /><span>Searching</span></div>}
        <ul className="cp-list" id="cp-list" role="listbox" aria-label="Results" ref={listRef}>
          {!q && !pick && recentItems.length > 0 && <li className="cp-h" role="presentation">Recent</li>}
          {items.map((it, i) => (
            <li
              key={it.key} id={`cp-opt-${i}`} role="option" aria-selected={i === active}
              className={`cp-opt${i === active ? ' is-on' : ''}`}
              onMouseMove={() => i !== active && setActive(i)} onClick={() => it.run()}
            >
              <span className={`cp-ico cp-${it.kind}`} aria-hidden="true">{it.title.startsWith('Go to Settings') ? <Settings /> : it.key === 'a:mode' ? (resolvedMode === 'dark' ? <Sun /> : <Moon />) : it.key === 'a:layout' ? <LayoutGrid /> : it.key === 'p:/activity' ? <ListChecks /> : it.key === 'p:/statistics' ? <ChartColumn /> : it.key === 'p:/' ? <NotebookPen /> : ICON[it.kind]}</span>
              <span className="cp-t">
                <b className={it.isAccount ? ACCOUNT_NAME_CLASS : undefined}>{it.title}</b>
                {it.subtitle && <small>{it.subtitle}</small>}
              </span>
              {it.hint && <kbd>{it.hint}</kbd>}
              <span className="cp-k">{KIND_LABEL[it.kind]}</span>
            </li>
          ))}
          {!loading && items.length === 0 && <li className="cp-none" role="presentation">{pick && accountsFailed ? 'Could not load the accounts. Close this and try again.' : pick ? 'No account found' : 'Nothing found'}</li>}
        </ul>
        <div className="cp-f" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span>
          <span className="cp-sp">{modKeys.map((k) => <kbd key={k}>{k}</kbd>)} palette · <kbd>?</kbd> shortcuts</span>
        </div>
      </div>
    </div>
  );
}
