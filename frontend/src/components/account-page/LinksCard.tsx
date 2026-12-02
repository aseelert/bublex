import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, CheckCheck, ExternalLink, Link2, Pencil, Plus, Target, X } from 'lucide-react';
import { createOpportunity, deleteOpportunity, getAccount, markOpportunityChecked, updateOpportunity } from '../../services/api';
import type { Account, SalesforceOpportunity } from '../../types';
import { detectLinkType, getLinkIcon, getLinkIconInfo, type LinkType } from '../../utils/ui';
import { PipelineSummaryBar } from '../opportunities/PipelineSummaryBar';
import { StatusPill } from '../opportunities/StatusPill';
import { DEFAULT_STALE_DAYS, formatMoney, isStale, newOpportunityDefaults, summarize } from '../../utils/opportunity/pipeline';
import { isOpportunityLink } from '../../utils/account/accountPanel';
import { Card, ConfirmRemove, EmptyState, SearchField, ShowMore, buttonGhost, buttonPrimary, firstPage, inputClass, usePaged } from './ui';

interface LinksCardProps {
  account: Account;
  onAccountChange: (account: Account) => void;
  onError: (message: string) => void;
  /** Workspace: open the opportunity in place (by its id). Without it, the opportunity page route is used. */
  onOpenOpportunity?: (id: number) => void;
  /**
   * Bubble account panel: show only the opportunities (Salesforce links) or only the other links.
   * Without it the card shows everything, as on the account page.
   */
  filter?: 'opportunities' | 'links';
}

type TypeFilter = 'all' | LinkType;

// Order and wording of the filter chips. Salesforce links are the opportunities (OI).
const TYPE_ORDER: Array<{ type: LinkType; label: string }> = [
  { type: 'salesforce', label: 'Opportunities' },
  { type: 'box', label: 'Box' },
  { type: 'sharepoint', label: 'SharePoint' },
  { type: 'mural', label: 'Mural' },
  { type: 'monday', label: 'monday.com' },
  { type: 'sizing', label: 'Sizing' },
  { type: 'internal', label: 'Internal' },
  { type: 'other', label: 'Other links' },
];

const hostOf = (url: string) => {
  try { return new URL(url).host; } catch { return url; }
};

function OpportunityRowBody({ link }: { link: SalesforceOpportunity }) {
  return (
    <>
      <span className="flex items-center gap-2 min-w-0">
        <span className="text-sm font-medium text-apple-gray-900 group-hover:text-primary truncate">{link.title}</span>
        <StatusPill pipeline={link} className="flex-shrink-0" />
      </span>
      <span className="block text-xs text-apple-gray-500 truncate">
        {link.amount != null && <>{formatMoney(link.amount, link.currency)} · </>}
        {isStale(link) && <span className="text-amber-700">Not checked recently · </span>}
        {getLinkIconInfo(link.link).name} · {hostOf(link.link)}
      </span>
    </>
  );
}

export default function LinksCard({ account, onAccountChange, onError, onOpenOpportunity, filter }: LinksCardProps) {
  const allLinks: SalesforceOpportunity[] = account.salesforce_opportunities ?? [];
  // Entries keep their stored index in the full list, so edits and removals hit the right one.
  const links: SalesforceOpportunity[] = useMemo(
    () => (filter ? allLinks.filter((l) => isOpportunityLink(l) === (filter === 'opportunities')) : allLinks),
    [allLinks, filter],
  );
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ title: '', link: '' });
  const [editIndex, setEditIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');

  // Each change goes through the opportunity endpoints by stable id (not a whole-list write),
  // so another tab's additions are never overwritten; then the account is reloaded.
  const save = async (change: () => Promise<unknown>, failure: string) => {
    setSaving(true);
    try {
      await change();
      onAccountChange(await getAccount(account.id));
      return true;
    } catch (error) {
      console.error(failure, error);
      onError(failure);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const validUrl = (value: string) =>
    /^https?:\/\/\S+$/i.test(value.trim()) && (!filter || isOpportunityLink({ link: value.trim() }) === (filter === 'opportunities'));
  const urlHint =
    filter === 'opportunities' ? 'A Salesforce opportunity link (…force.com / salesforce.com)' : filter === 'links' ? 'Other links only: Salesforce links belong under Opportunities' : '';

  const markChecked = (link: SalesforceOpportunity) =>
    link.id !== undefined && save(() => markOpportunityChecked(link.id as number), 'Could not mark the opportunity as checked');

  const add = async () => {
    if (!draft.title.trim() || !validUrl(draft.link)) return;
    const link = draft.link.trim();
    const defaults = newOpportunityDefaults(detectLinkType(link) === 'salesforce');
    const ok = await save(
      () => createOpportunity({ account_id: account.id, title: draft.title.trim(), link, ...defaults }),
      'Could not add the link',
    );
    if (ok) { setDraft({ title: '', link: '' }); setAdding(false); }
  };

  const saveEdit = async () => {
    if (editIndex === null || !draft.title.trim() || !validUrl(draft.link)) return;
    const id = links[editIndex]?.id;
    if (id === undefined) return;
    const ok = await save(() => updateOpportunity(id, { title: draft.title.trim(), link: draft.link.trim() }), 'Could not save the link');
    if (ok) { setEditIndex(null); setDraft({ title: '', link: '' }); }
  };

  const startEdit = (index: number) => {
    setAdding(false);
    setEditIndex(index);
    setDraft({ title: links[index].title, link: links[index].link });
  };

  const form = (onSubmit: () => void, onCancel: () => void, submitLabel: string) => (
    <div className="rounded-lg border border-apple-gray-200 bg-apple-gray-50 p-3 space-y-2">
      <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Title, e.g. Renewal 2027" className={inputClass} autoFocus />
      <input
        value={draft.link}
        onChange={(e) => setDraft({ ...draft, link: e.target.value })}
        onKeyDown={(e) => { if (e.key === 'Enter') onSubmit(); }}
        placeholder={filter === 'opportunities' ? 'Salesforce link https://…' : 'https://…'}
        className={`${inputClass} ${draft.link && !validUrl(draft.link) ? 'border-error focus:ring-error' : ''}`}
      />
      {urlHint && draft.link && !validUrl(draft.link) && /^https?:\/\/\S+$/i.test(draft.link.trim()) && <p className="text-xs text-error">{urlHint}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={onCancel} className={buttonGhost}><X className="w-4 h-4" /> Cancel</button>
        <button onClick={onSubmit} disabled={saving || !draft.title.trim() || !validUrl(draft.link)} className={buttonPrimary}>
          <Check className="w-4 h-4" /> {submitLabel}
        </button>
      </div>
    </div>
  );

  // Keep the original index so edits/removals hit the right entry after filtering and paging.
  const indexed = useMemo(() => links.map((link, index) => ({ link, index, type: detectLinkType(link.link) })), [links]);
  // Only offer the types that exist on this account.
  const typeCounts = useMemo(() => {
    const counts = new Map<LinkType, number>();
    indexed.forEach((x) => counts.set(x.type, (counts.get(x.type) ?? 0) + 1));
    return counts;
  }, [indexed]);
  // After removing the last link of a type its chip disappears: fall back to "All".
  const activeFilter: TypeFilter = typeFilter === 'all' || typeCounts.has(typeFilter) ? typeFilter : 'all';
  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return indexed
      .filter((x) => activeFilter === 'all' || x.type === activeFilter)
      .filter((x) => !q || `${x.link.title} ${x.link.link}`.toLowerCase().includes(q))
      // Opportunities first, then the rest, each in stored order.
      .sort((a, b) => Number(b.type === 'salesforce') - Number(a.type === 'salesforce') || a.index - b.index);
  }, [indexed, query, activeFilter]);
  const paged = usePaged(matching, firstPage(10), 25, `${activeFilter}|${query}`);
  const pipeline = useMemo(() => summarize(links), [links]);

  return (
    <Card
      id={filter === 'opportunities' ? 'opportunities' : 'links'}
      title={filter === 'opportunities' ? 'Opportunities' : filter === 'links' ? 'Links' : 'Links & opportunities'}
      icon={filter === 'opportunities' ? <Target className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
      count={links.length}
      action={
        <button onClick={() => { setEditIndex(null); setDraft({ title: '', link: '' }); setAdding(true); }} className={buttonPrimary}>
          <Plus className="w-4 h-4" /> {filter === 'opportunities' ? 'Add opportunity' : 'Add link'}
        </button>
      }
    >
      <div className={links.length === 0 && !adding ? 'bx-solo' : 'space-y-4'}>
        {adding && form(add, () => setAdding(false), 'Add')}

        {filter !== 'links' && <PipelineSummaryBar summary={pipeline} staleDays={DEFAULT_STALE_DAYS} />}

        {links.length === 0 && !adding && (
          <EmptyState
            icon={<Link2 className="w-8 h-8" />}
            text={filter === 'opportunities' ? 'No opportunities yet' : 'No links yet'}
            hint={filter === 'opportunities' ? 'Add a Salesforce opportunity link to track its stage and amount.' : filter === 'links' ? 'Box folders, SharePoint, Mural boards… all in one place.' : 'Salesforce opportunities, Box folders, Mural boards… all in one place.'}
          />
        )}

        {links.length > 0 && (!filter || (filter === 'links' && typeCounts.size > 1) || links.length > 8) && (
          <div className="flex flex-wrap items-center gap-3">
            {filter !== 'opportunities' && (!filter || typeCounts.size > 1) && <div role="group" aria-label="Filter by link type" className="flex flex-wrap items-center gap-1.5">
              {([{ type: 'all' as const, label: 'All' }, ...TYPE_ORDER.filter((t) => typeCounts.has(t.type))]).map(({ type, label }) => {
                const on = activeFilter === type;
                const count = type === 'all' ? indexed.length : typeCounts.get(type) ?? 0;
                return (
                  <button
                    key={type}
                    onClick={() => setTypeFilter(type)}
                    aria-pressed={on}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-xs font-medium transition-colors ${
                      on
                        ? 'bg-primary-light text-primary border-primary'
                        : 'bg-surface text-apple-gray-600 border-apple-gray-200 hover:border-apple-gray-300'
                    }`}
                  >
                    {type !== 'all' && <span className="flex-shrink-0">{getLinkIcon(type, 'w-3.5 h-3.5')}</span>}
                    {label}
                    <span className={on ? 'text-primary/70' : 'text-apple-gray-400'}>{count}</span>
                  </button>
                );
              })}
            </div>}
            {links.length > 8 && <SearchField value={query} onChange={setQuery} placeholder={`Search ${links.length} links…`} className="flex-1 min-w-[12rem]" />}
          </div>
        )}

        {links.length > 0 && matching.length === 0 && (
          <p className="py-6 text-center text-sm text-apple-gray-500">{query ? `Nothing matches “${query}”.` : 'Nothing of this type.'}</p>
        )}

        {matching.length > 0 && (
          <ul className="divide-y divide-apple-gray-100">
            {paged.visible.map(({ link, index, type }) =>
              editIndex === index ? (
                <li key={index} className="py-2">{form(saveEdit, () => setEditIndex(null), 'Save')}</li>
              ) : (
                <li key={index} className="flex items-center gap-3 py-2">
                  <span className="flex-shrink-0 text-apple-gray-500">{getLinkIconInfo(link.link).icon}</span>
                  {type === 'salesforce' ? (
                    // Opportunities open in the workspace (or their page); the Open icon still goes to Salesforce.
                    onOpenOpportunity ? (
                      <button type="button" onClick={() => link.id !== undefined && onOpenOpportunity(link.id)} className="flex-1 min-w-0 group text-left">
                        <OpportunityRowBody link={link} />
                      </button>
                    ) : (
                      <Link to={`/opportunities/${link.id}`} className="flex-1 min-w-0 group">
                        <OpportunityRowBody link={link} />
                      </Link>
                    )
                  ) : (
                    <a href={link.link} target="_blank" rel="noreferrer" className="flex-1 min-w-0 group">
                      <span className="block text-sm font-medium text-apple-gray-900 group-hover:text-primary truncate">{link.title}</span>
                      <span className="block text-xs text-apple-gray-500 truncate">{getLinkIconInfo(link.link).name} · {hostOf(link.link)}</span>
                    </a>
                  )}
                  {filter === 'opportunities' && link.stage && link.stage !== 'closed' && link.id !== undefined && (
                    <button onClick={() => markChecked(link)} disabled={saving} title="Mark checked today" aria-label={`Mark ${link.title} as checked today`} className="p-1.5 rounded-lg text-apple-gray-400 hover:text-primary hover:bg-apple-gray-100">
                      <CheckCheck className="w-4 h-4" />
                    </button>
                  )}
                  <a href={link.link} target="_blank" rel="noreferrer" title="Open" className="p-1.5 rounded-lg text-apple-gray-400 hover:text-primary hover:bg-apple-gray-100">
                    <ExternalLink className="w-4 h-4" />
                  </a>
                  <button onClick={() => startEdit(index)} title="Edit" className="p-1.5 rounded-lg text-apple-gray-400 hover:text-apple-gray-800 hover:bg-apple-gray-100">
                    <Pencil className="w-4 h-4" />
                  </button>
                  <ConfirmRemove
                    label={`Remove ${link.title}`}
                    busy={saving}
                    onConfirm={() => link.id !== undefined && save(() => deleteOpportunity(link.id as number), 'Could not remove the link')}
                  />
                </li>
              )
            )}
          </ul>
        )}
        <ShowMore paged={paged} noun="more" />
      </div>
    </Card>
  );
}
