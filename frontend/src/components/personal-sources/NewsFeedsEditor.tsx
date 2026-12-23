import { useRef, useState } from 'react';
import { CheckCircle2, Globe, Plus, Trash2, XCircle } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import { checkNewsFeed, type FeedCheckResult, type NewsFeed } from '../../services/api';
import { errorText } from './shared';
import { feedAddressHint, newGoogleFeeds } from './googleNews';
import type { SaveState } from './useAutosave';

/** Accounts of a feed as text ("*" = all accounts) and back. */
export const accountsToText = (accounts?: string[]) => (accounts && accounts.length ? accounts : ['*']).join(', ');
export const textToAccounts = (text: string): string[] => {
  const list = text.split(',').map((a) => a.trim()).filter(Boolean);
  return list.length ? list : ['*'];
};

/** A name taken from the address when none was typed: "https://www.example.com/blog/rss" -> "example.com". */
export function feedNameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const isHttps = (url: string) => /^https:\/\/\S+$/i.test(url.trim());

type Check = { state: 'idle' } | { state: 'checking' } | FeedCheckResult & { state: 'done' };

/**
 * News feeds as rows: name, https address, accounts (* = all). A new address is tried before it is added (reachable?
 * readable as RSS/Atom? how many items, what is the newest one?), and every row has a Check button to try it again.
 * The address of a web page is replaced by the feed that page names.
 * The check is one request to that address, made by the backend with the same rules as the sync.
 */
export default function NewsFeedsEditor({ feeds, onChange, accountListId, enabled, accountNames = [], saveState = 'idle' }: {
  feeds: NewsFeed[];
  /** Called with the new list on every change; the parent saves it right away. */
  onChange: (feeds: NewsFeed[]) => void;
  accountListId?: string;
  /** Bublex accounts, for "Google News for accounts". */
  accountNames?: string[];
  /** What the automatic save is doing, shown next to the title. */
  saveState?: SaveState;
  /** Feature flag personal_sources_news: the check (and the download) only work while it is on. */
  enabled: boolean;
}) {
  const [draft, setDraft] = useState({ name: '', url: '', accounts: '*' });
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [adding, setAdding] = useState(false);
  const [draftInfo, setDraftInfo] = useState('');
  const current = useRef(feeds); // the list as it is when a check answers
  current.current = feeds;
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [pickInfo, setPickInfo] = useState('');
  const withFeed = new Set(feeds.flatMap((f) => (f.accounts ?? []).filter((a) => a !== '*')));
  const freeAccounts = accountNames.filter((n) => !withFeed.has(n) && n !== 'General Activities');
  const toggleChosen = (name: string) => setChosen((c) => (c.includes(name) ? c.filter((n) => n !== name) : [...c, name]));
  const addGoogle = async (names: string[]) => {
    const { add, skipped } = newGoogleFeeds(names, feeds);
    if (add.length === 0) { setPickInfo(skipped.length ? 'These accounts already have a feed.' : 'Choose at least one account.'); return; }
    // all at once, then every new address is tried (a few at a time) so a bad one is visible on its row
    onChange([...feeds, ...add]);
    setChosen([]);
    setPickInfo(`Added ${add.length} Google News feed${add.length === 1 ? '' : 's'}${skipped.length ? `; ${skipped.length} already had one` : ''}.`);
    if (enabled) {
      const queue = [...add];
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) await check(next.url);
      }));
    }
  };

  const check = async (url: string): Promise<FeedCheckResult> => {
    setChecks((c) => ({ ...c, [url]: { state: 'checking' } }));
    try {
      const r = await checkNewsFeed(url);
      // a web page: the result belongs to the feed it names
      setChecks((c) => ({ ...c, [url]: { state: 'idle' }, [r.feed_url ?? url]: { ...r, state: 'done' } }));
      return r;
    } catch (error) {
      const r = { ok: false, error: errorText(error, 'Could not check the feed.') };
      setChecks((c) => ({ ...c, [url]: { ...r, state: 'done' } }));
      return r;
    }
  };

  const update = (i: number, patch: Partial<NewsFeed>) => onChange(feeds.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const checkRow = async (i: number) => {
    const { url } = feeds[i];
    const { feed_url } = await check(url);
    if (!feed_url) return;
    if (current.current.some((f) => f.url === feed_url)) {
      setChecks((c) => ({ ...c, [url]: { ok: false, error: 'This is a web page, and its feed is already in the list. You can remove this row.', state: 'done' } }));
    } else {
      onChange(current.current.map((f) => (f.url === url ? { ...f, url: feed_url } : f)));
    }
  };
  const remove = (i: number) => onChange(feeds.filter((_, j) => j !== i));
  const draftUrl = draft.url.trim();
  const draftOk = isHttps(draftUrl) && !feeds.some((f) => f.url === draftUrl);

  const add = async () => {
    if (!draftOk || adding) return;
    setAdding(true);
    const result: FeedCheckResult = enabled ? await check(draftUrl) : { ok: true };
    setAdding(false);
    const url = result.feed_url ?? draftUrl;
    if (current.current.some((f) => f.url === url)) { setDraftInfo(`The feed of this page (${url}) is already in the list.`); return; }
    // Added either way (the user may know better, or be offline), but a failed check stays visible on the row.
    onChange([...current.current, { name: draft.name.trim() || feedNameFromUrl(draftUrl), url, accounts: textToAccounts(draft.accounts) }]);
    setDraft({ name: '', url: '', accounts: '*' });
  };

  const status = (url: string) => {
    const c = checks[url];
    if (!c || c.state === 'idle') return null;
    if (c.state === 'checking') return <span className="inline-flex items-center gap-1 text-xs text-apple-gray-500"><AiBubbles variant="dots" label="Checking" /> Checking…</span>;
    return c.ok
      ? <span className="inline-flex items-start gap-1 text-xs text-green-700"><CheckCircle2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" /> Reachable · {c.items} items{c.latest_title ? ` · newest: “${c.latest_title}”` : ''}{c.latest_date ? ` (${c.latest_date})` : ''}</span>
      : <span className="inline-flex items-start gap-1 text-xs text-amber-700"><XCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" /> {c.error}</span>;
  };

  const box = 'rounded-lg border border-apple-gray-300 bg-surface px-2 py-1.5 text-sm';
  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="block text-sm font-medium text-apple-gray-700">Feeds: name, https address, accounts (* for all, or account names separated by commas)</span>
        <span className="text-xs whitespace-nowrap" role="status" aria-live="polite">
          {saveState === 'saving' && <span className="text-apple-gray-500">Saving…</span>}
          {saveState === 'saved' && <span className="text-green-700">Saved</span>}
          {saveState === 'error' && <span className="text-error">Not saved</span>}
          {saveState === 'idle' && <span className="text-apple-gray-400">Changes are saved automatically</span>}
        </span>
      </div>
      <ul className="space-y-3" aria-label="News feeds">
        {feeds.map((f, i) => (
          <li key={`${f.url}-${i}`} className="rounded-lg border border-apple-gray-200 bg-apple-gray-50 p-3" data-testid="feed-row">
            <div className="grid grid-cols-1 lg:grid-cols-[10rem_1fr_14rem_auto] gap-2 items-center">
              <input aria-label={`Name of feed ${i + 1}`} className={box} defaultValue={f.name} key={`n${i}-${f.name}`}
                onBlur={(e) => { if (e.target.value !== f.name) update(i, { name: e.target.value }); }} />
              <input aria-label={`Address of feed ${i + 1}`} className={`${box} font-mono`} defaultValue={f.url} key={`u${i}-${f.url}`} spellCheck={false}
                onBlur={(e) => { const v = e.target.value.trim(); if (v !== f.url) { update(i, { url: v }); setChecks((c) => { const n = { ...c }; delete n[f.url]; return n; }); } }} />
              <input aria-label={`Accounts of feed ${i + 1}`} className={box} list={accountListId} defaultValue={accountsToText(f.accounts)}
                key={`${i}-${accountsToText(f.accounts)}`} onBlur={(e) => update(i, { accounts: textToAccounts(e.target.value) })} />
              <div className="flex gap-2">
                <button type="button" disabled={!enabled || !isHttps(f.url) || checks[f.url]?.state === 'checking'} onClick={() => void checkRow(i)}
                  title={enabled ? 'Try this feed now' : 'Switch on “News feeds for accounts” in Settings → Admin → Features to check feeds'}
                  className="rounded-lg bg-apple-gray-100 px-2.5 py-1.5 text-sm font-medium text-apple-gray-800 hover:bg-apple-gray-200 disabled:opacity-50">Check</button>
                <button type="button" onClick={() => remove(i)} aria-label={`Remove feed ${f.name}`}
                  className="rounded-lg p-1.5 text-apple-gray-400 hover:bg-apple-gray-200 hover:text-apple-gray-700"><Trash2 className="w-4 h-4" /></button>
              </div>
            </div>
            <div className="mt-1.5 min-h-[1rem]">
              {!/^https:\/\//i.test(f.url) && <span className="text-xs text-amber-700">Not an https address: it will not be fetched.</span>}
              {status(f.url)}
            </div>
          </li>
        ))}
        {feeds.length === 0 && <li className="text-sm text-apple-gray-500">No feeds yet. Add one below.</li>}
      </ul>

      <div className="mt-3 rounded-lg border border-dashed border-apple-gray-300 p-3">
        <div className="grid grid-cols-1 lg:grid-cols-[10rem_1fr_14rem_auto] gap-2 items-center">
          <input aria-label="New feed name" className={box} placeholder="name (optional)" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <input aria-label="New feed address" className={`${box} font-mono`} placeholder="https://… (feed or website)" value={draft.url} spellCheck={false}
            onChange={(e) => { setDraft({ ...draft, url: e.target.value }); setDraftInfo(''); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }} />
          <input aria-label="New feed accounts" className={box} list={accountListId} value={draft.accounts} onChange={(e) => setDraft({ ...draft, accounts: e.target.value })} />
          <button type="button" disabled={!draftOk || adding} onClick={() => void add()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50">
            {adding ? <AiBubbles variant="dots" label="Checking" /> : <Plus className="w-4 h-4" />} Check and add
          </button>
        </div>
        {feedAddressHint(draftUrl) && <p className="mt-1.5 text-xs text-amber-700">{feedAddressHint(draftUrl)}</p>}
        {draftInfo && <p className="mt-1.5 text-xs text-amber-700" role="status">{draftInfo}</p>}
        {draftUrl && isHttps(draftUrl) && feeds.some((f) => f.url === draftUrl) && <p className="mt-1.5 text-xs text-amber-700">This feed is already in the list.</p>}
      </div>

      {accountNames.length > 0 && (
        <div className="mt-3 rounded-lg border border-apple-gray-200 p-3" data-testid="google-news-picker">
          <button type="button" onClick={() => setPicking(!picking)} aria-expanded={picking}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-apple-gray-800">
            <Globe className="w-4 h-4 text-apple-gray-400" /> Google News for accounts
            <span className="font-normal text-apple-gray-500">· one feed per account, one click ({freeAccounts.length} without a feed)</span>
          </button>
          {picking && (
            <div className="mt-3">
              <div className="flex flex-wrap items-center gap-2 mb-2 text-xs">
                <button type="button" className="rounded-md bg-apple-gray-100 px-2 py-1 hover:bg-apple-gray-200" onClick={() => setChosen(freeAccounts)}>Select all without a feed</button>
                <button type="button" className="rounded-md bg-apple-gray-100 px-2 py-1 hover:bg-apple-gray-200" onClick={() => setChosen([])}>Clear</button>
                <span className="text-apple-gray-500">{chosen.length} selected</span>
              </div>
              <div className="max-h-56 overflow-y-auto rounded-lg border border-apple-gray-200 p-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1">
                {freeAccounts.length === 0 && <span className="text-sm text-apple-gray-500">Every account already has a feed.</span>}
                {freeAccounts.map((n) => (
                  <label key={n} className="flex items-center gap-2 text-sm text-apple-gray-800">
                    <input type="checkbox" checked={chosen.includes(n)} onChange={() => toggleChosen(n)} /> <span className="truncate" title={n}>{n}</span>
                  </label>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-3">
                <button type="button" disabled={chosen.length === 0} onClick={() => void addGoogle(chosen)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50">
                  <Plus className="w-4 h-4" /> Add Google News for {chosen.length || 'the selected'} account{chosen.length === 1 ? '' : 's'}
                </button>
                {pickInfo && <span className="text-xs text-apple-gray-600" role="status">{pickInfo}</span>}
              </div>
              <p className="mt-2 text-xs text-apple-gray-500">Each feed is a Google News search for the account's name (German edition). It is a normal RSS feed: you can edit the address or name below afterwards.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
