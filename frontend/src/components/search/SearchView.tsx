import { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Tag, Calendar, Users, X, Building2, Clock, Layers, Sparkles, FileText, Plus, SlidersHorizontal, Eye, EyeOff, ArrowRight, Archive, Lock } from 'lucide-react';
import { searchNotesWithMeta, getAllTags, getProductHighlights, getUserPreferences, updateUserPreferences, type ProductHighlight } from '../../services/api';
import IncludePrivateChip from '../common/IncludePrivateChip';
import AiBubbles from '../common/AiBubbles';
import VectorPauseBanner from '../common/VectorPauseBanner';
import { useAiEnabled } from '../../hooks/useAiEnabled';
import { AI_OFF_SEARCH_TEXT, wordsOnlyText } from '../../utils/search/searchEmpty';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import { useAccountsQuery } from '../../hooks/queries/useAccountsQuery';
import type { SearchResult, MeetingType } from '../../types';
import TopNav from '../common/TopNav';
import { useHotkey } from '../../hooks/useHotkeys';
import { useIsActiveTab } from '../../contexts/PageTabsContext';
import AccountPickerModal from '../common/AccountPickerModal';
import { searchDate, searchTextHtml } from '../../utils/search/searchHighlight';
import { getAccountBrand } from '../../utils/account';
import { clampQuery, emptyKind, MAX_QUERY_LENGTH } from '../../utils/search/searchEmpty';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import CompanySearch from './CompanySearch';
import WikiSearchHits from './WikiSearchHits';

const NOTE_TYPES: { id: MeetingType; label: string }[] = [
  { id: 'customer', label: 'Customer' },
  { id: 'onsite', label: 'On-site' },
  { id: 'email', label: 'E-mail' },
  { id: 'partner', label: 'Partner' },
  { id: 'internal', label: 'Internal' },
  { id: 'generic', label: 'Generic' },
];

const TAG_LIMIT = 12;

type SearchMode = 'hybrid' | 'semantic' | 'fulltext';
type SortMode = 'relevance' | 'newest';
const MODES: SearchMode[] = ['hybrid', 'fulltext', 'semantic'];
const TYPE_LABEL: Record<string, string> = { customer: 'Customer', onsite: 'On-site', email: 'E-mail', partner: 'Partner', internal: 'Internal', generic: 'Generic' };

/** Why a result is in the list, in the user's words. */
function matchLabel(result: SearchResult): { text: string; tone: string; title: string } | null {
  const pct = result.score != null ? ` ${Math.round(result.score * 100)}%` : '';
  switch (result.match) {
    case 'both':
      return { text: `Words + meaning${pct}`, tone: 'both', title: 'Contains your words and is close in meaning' };
    case 'keyword':
      return { text: 'Words', tone: 'keyword', title: 'Contains your words' };
    case 'meaning':
      return { text: `Meaning${pct}`, tone: 'meaning', title: 'Close in meaning, without your exact words' };
    default:
      return null;
  }
}

const UPDATED_RANGES: { days: number | null; label: string }[] = [
  { days: null, label: 'Any time' },
  { days: 7, label: 'Past week' },
  { days: 30, label: 'Past month' },
  { days: 90, label: 'Past 3 months' },
  { days: 365, label: 'Past year' },
];

/** Longest search text: more is never a search, and the field would grow past the card. */
export const SEARCH_MAX_CHARS = MAX_QUERY_LENGTH;

function SearchView() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const aiOn = useAiEnabled(); // AI switched off: words only, and the page says so
  const [refineOpen, setRefineOpen] = useState(false); // narrow window: the Refine card is folded above the results
  const [query, setQuery] = useState(() => clampQuery(searchParams.get('q') ?? ''));
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [closestAvailable, setClosestAvailable] = useState(false);
  // why the last search found words only (search by meaning off, #114); shown once above the results
  const [wordsOnly, setWordsOnly] = useState<string | null>(null);
  const [relaxed, setRelaxed] = useState(false);
  // the search as it was submitted, for the wiki pages above the notes
  const [wikiSearch, setWikiSearch] = useState<{ query: string; run: number; accountIds: number[] }>({ query: '', run: 0, accountIds: [] });
  const { data: accounts = [] } = useAccountsQuery();
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [tagCounts, setTagCounts] = useState<Record<string, number>>({});
  const [showAllTags, setShowAllTags] = useState(false);
  const [loadingTags, setLoadingTags] = useState(false);
  const [productHighlights, setProductHighlights] = useState<ProductHighlight[]>([]);
  
  // Filters - now support multiple account selections
  const [filterAccountIds, setFilterAccountIds] = useState<number[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<MeetingType[]>([]);
  const [updatedWithinDays, setUpdatedWithinDays] = useState<number | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [searchType, setSearchType] = useState<SearchMode>(() => {
    const mode = searchParams.get('mode') as SearchMode | null;
    return mode && MODES.includes(mode) ? mode : 'hybrid';
  });
  const [sort, setSort] = useState<SortMode>(() => (searchParams.get('sort') === 'newest' ? 'newest' : 'relevance'));
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [includePrivate, setIncludePrivate] = useIncludePrivate('search');
  const searchSeq = useRef(0);
  
  // Privacy mode
  const [maskAccountNames, setMaskAccountNames] = useState(false);
  
  // Multi-select popup
  const [showAccountPopup, setShowAccountPopup] = useState(false);

  useEffect(() => {
    loadTags();
    loadProductNames();
    loadUserPreferences();
  }, []);

  useEffect(() => {
    loadTags();
  }, [filterAccountIds]);

  // Tags, note types or a date range alone are enough to search: show matching notes immediately (no accounts = all accounts).
  // Once a search has run, changing account/archive filters re-runs it.
  useEffect(() => {
    if (selectedTags.length > 0 || selectedTypes.length > 0 || updatedWithinDays || hasSearched || query.trim()) handleSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTags, selectedTypes, updatedWithinDays, filterAccountIds, includeArchived, includePrivate, searchType, sort]);

  // Search as you type: a short pause after typing runs the search (Enter runs it at once).
  const firstQuery = useRef(true);
  useEffect(() => {
    if (firstQuery.current) {
      firstQuery.current = false;
      return;
    }
    const text = query.trim();
    if (text.length > 0 && text.length < 2) return;
    const timer = window.setTimeout(() => handleSearch(), 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  // "/" jumps to the search field (shortcut registry; ignored while typing)
  const tabActive = useIsActiveTab();
  useHotkey({
    combo: '/', description: 'Focus the search field', group: 'This page', scope: 'page', enabled: tabActive,
    handler: () => { inputRef.current?.focus(); inputRef.current?.select(); },
  });

  const loadProductNames = async () => {
    try {
      const highlights = await getProductHighlights();
      setProductHighlights(highlights);
    } catch (error) {
      console.error('Failed to load product names:', error);
    }
  };

  const loadUserPreferences = async () => {
    try {
      const prefs = await getUserPreferences();
      setMaskAccountNames(prefs.mask_account_names);
    } catch (error) {
      console.error('Failed to load user preferences:', error);
    }
  };

  const handleMaskToggle = async () => {
    const newValue = !maskAccountNames;
    setMaskAccountNames(newValue);
    try {
      await updateUserPreferences({ mask_account_names: newValue });
    } catch (error) {
      console.error('Failed to update mask preference:', error);
    }
  };

  const loadTags = async () => {
    setLoadingTags(true);
    try {
      // Tags of the selected accounts, or of all accounts if none selected
      const response = await getAllTags(filterAccountIds);
      setAvailableTags(response.tags);
      setTagCounts(response.counts ?? {});
    } catch (error) {
      console.error('Failed to load tags:', error);
      setAvailableTags([]);
      setTagCounts({});
    } finally {
      setLoadingTags(false);
    }
  };
  
  const toggleAccountFilter = (accountId: number) => {
    setFilterAccountIds(prev =>
      prev.includes(accountId)
        ? prev.filter(id => id !== accountId)
        : [...prev, accountId]
    );
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const toggleType = (type: MeetingType) => {
    setSelectedTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    );
  };

  const hasCriteria = () =>
    !!query.trim() || selectedTags.length > 0 || selectedTypes.length > 0 || updatedWithinDays !== null;

  const handleSearch = async (opts?: { relaxed?: boolean }) => {
    const useRelaxed = !!opts?.relaxed;
    setRelaxed(useRelaxed);
    const seq = ++searchSeq.current;
    // Allow search with only filters (no query text needed)
    if (!hasCriteria()) {
      setResults([]);
      setWikiSearch({ query: '', run: seq, accountIds: [] });
      setHasSearched(false);
      setLoading(false);
      setSearchParams(new URLSearchParams(), { replace: true });
      return;
    }

    setLoading(true);
    setHasSearched(true);
    setWikiSearch({ query: query.trim(), run: seq, accountIds: filterAccountIds });
    // Keep the search in the address, so Back from a note returns to the same results.
    const next = new URLSearchParams();
    if (query.trim()) next.set('q', query.trim());
    if (searchType !== 'hybrid') next.set('mode', searchType);
    if (sort !== 'relevance') next.set('sort', sort);
    setSearchParams(next, { replace: true });
    try {
      const params: any = {
        limit: 50,
        search_type: searchType,
        sort,
        include_archived: includeArchived,
        ...(includePrivate ? { include_private: true } : {}),
        ...(useRelaxed ? { relaxed: true } : {}),
      };
      if (query.trim()) params.query = query.trim();
      // No accounts selected = search all accounts
      if (filterAccountIds.length > 0) params.account_ids = filterAccountIds.join(',');
      if (selectedTypes.length > 0) params.meeting_types = selectedTypes.join(',');
      if (updatedWithinDays) params.updated_within_days = updatedWithinDays;
      if (selectedTags.length > 0) params.tags = selectedTags.join(',');

      const { results: searchResults, closestAvailable: closest, wordsOnly: words } = await searchNotesWithMeta(params);
      if (seq !== searchSeq.current) return; // a newer search superseded this one
      setResults(searchResults);
      setClosestAvailable(closest);
      setWordsOnly(words);
    } catch (error) {
      if (seq !== searchSeq.current) return;
      console.error('Search failed:', error);
      setResults([]);
      setClosestAvailable(false);
    } finally {
      if (seq === searchSeq.current) setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleSearch();
    } else if (e.key === 'ArrowDown' && results.length > 0) {
      e.preventDefault();
      focusResult(0);
    } else if (e.key === 'Escape' && query) {
      setQuery('');
    }
  };

  /** Arrow keys move between results; Enter opens one. */
  const focusResult = (index: number) => {
    const items = listRef.current?.querySelectorAll<HTMLElement>('article.sv-result');
    if (!items || items.length === 0) return;
    items[Math.max(0, Math.min(items.length - 1, index))].focus();
  };

  const filterCount =
    filterAccountIds.length + selectedTags.length + selectedTypes.length + (updatedWithinDays ? 1 : 0) + (includeArchived ? 1 : 0) + (includePrivate ? 1 : 0);

  const clearFilters = () => {
    setFilterAccountIds([]);
    setSelectedTypes([]);
    setUpdatedWithinDays(null);
    setSelectedTags([]);
    setIncludeArchived(false);
    setIncludePrivate(false);
  };

  // The active filters as removable chips above the results (one click takes one filter away)
  const activeChips: { key: string; label: string; remove: () => void }[] = [
    ...filterAccountIds.map((id) => ({
      key: `a${id}`,
      label: maskAccountNames ? 'Account' : accounts.find((a) => a.id === id)?.name ?? `Account ${id}`,
      remove: () => setFilterAccountIds((ids) => ids.filter((x) => x !== id)),
    })),
    ...selectedTags.map((t) => ({ key: `t${t}`, label: `#${t}`, remove: () => setSelectedTags((ts) => ts.filter((x) => x !== t)) })),
    ...selectedTypes.map((t) => ({ key: `m${t}`, label: TYPE_LABEL[t] ?? t, remove: () => setSelectedTypes((ts) => ts.filter((x) => x !== t)) })),
    ...(updatedWithinDays ? [{ key: 'u', label: UPDATED_RANGES.find((r) => r.days === updatedWithinDays)?.label ?? `${updatedWithinDays} days`, remove: () => setUpdatedWithinDays(null) }] : []),
    ...(includeArchived ? [{ key: 'arch', label: 'With archived', remove: () => setIncludeArchived(false) }] : []),
    ...(includePrivate ? [{ key: 'priv', label: 'With private', remove: () => setIncludePrivate(false) }] : []),
  ];

  // Selected tags first, then the rest by usage (the API already orders by most used)
  const orderedTags = [...selectedTags, ...availableTags.filter((t) => !selectedTags.includes(t))];
  const visibleTags = showAllTags ? orderedTags : orderedTags.slice(0, Math.max(TAG_LIMIT, selectedTags.length));
  const hiddenTagCount = orderedTags.length - visibleTags.length;

  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const personalAccountIds = new Set(accounts.filter((a) => a.is_personal).map((a) => a.id));

  return (
    <div className="sv-page min-h-screen bg-apple-gray-50">
      <TopNav />

      <div className="sv-body flex">
        {/* Filter sidebar */}
        <aside className={`sv-side ${refineOpen ? 'is-open' : ''} w-72 flex-shrink-0 min-h-[calc(100vh-64px)] bg-surface border-r border-apple-gray-200 overflow-y-auto`}>
          <div className="px-5 py-4 border-b border-apple-gray-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-apple-gray-600" />
              <h2 className="text-sm font-semibold text-apple-gray-900">Refine</h2>
              {filterCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-primary text-white text-[11px] font-semibold leading-none">
                  {filterCount}
                </span>
              )}
            </div>
            {filterCount > 0 && (
              <button
                onClick={clearFilters}
                className="text-xs font-medium text-apple-gray-500 hover:text-error-dark transition-colors"
              >
                Reset
              </button>
            )}
            <button type="button" className="bx-fold-btn" aria-expanded={refineOpen} onClick={() => setRefineOpen((v) => !v)}>
              {refineOpen ? 'Hide' : 'Show'}
            </button>
          </div>

          <div className="p-5 space-y-6">
            {/* Accounts */}
            <section>
              <h3 className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-apple-gray-500 uppercase mb-2.5">
                <Building2 className="w-3.5 h-3.5" /> Accounts
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {filterAccountIds.map((id) => {
                  const account = accountsById.get(id);
                  if (!account) return null;
                  const brand = getAccountBrand(account);
                  return (
                    <button
                      key={id}
                      onClick={() => toggleAccountFilter(id)}
                      className="group inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-full text-xs font-medium bg-primary-light text-primary hover:bg-apple-gray-100 hover:text-apple-gray-700 transition-colors"
                    >
                      <brand.Icon className="w-3 h-3" style={{ color: brand.iconColor || brand.bgColor || undefined }} />
                      {account.name}
                      <X className="w-3 h-3 opacity-60 group-hover:opacity-100" />
                    </button>
                  );
                })}
                <button
                  onClick={() => setShowAccountPopup(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border border-dashed border-apple-gray-300 text-apple-gray-600 hover:border-primary hover:text-primary transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  {filterAccountIds.length === 0 ? 'All accounts' : 'Add'}
                </button>
              </div>
            </section>

            {/* Tags */}
            <section>
              <h3 className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-apple-gray-500 uppercase mb-2.5">
                <Tag className="w-3.5 h-3.5" /> Tags
                {loadingTags && <span className="normal-case tracking-normal font-normal text-apple-gray-400">loading…</span>}
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {visibleTags.map((tag) => {
                  const on = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      onClick={() => toggleTag(tag)}
                      aria-pressed={on}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                        on
                          ? 'bg-apple-gray-900 text-white'
                          : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                      }`}
                    >
                      {tag}
                      {on ? (
                        <X className="w-3 h-3" />
                      ) : (
                        tagCounts[tag] !== undefined && (
                          <span className="text-[10px] text-apple-gray-400">{tagCounts[tag]}</span>
                        )
                      )}
                    </button>
                  );
                })}
                {(hiddenTagCount > 0 || showAllTags) && orderedTags.length > TAG_LIMIT && (
                  <button
                    onClick={() => setShowAllTags((v) => !v)}
                    className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium text-primary hover:bg-primary-light transition-colors"
                  >
                    {showAllTags ? 'Show less' : `Show ${hiddenTagCount} more`}
                  </button>
                )}
                {availableTags.length === 0 && !loadingTags && (
                  <span className="text-xs text-apple-gray-500">No tags available</span>
                )}
              </div>
            </section>

            {/* Note type */}
            <section>
              <h3 className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-apple-gray-500 uppercase mb-2.5">
                <Layers className="w-3.5 h-3.5" /> Note type
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {NOTE_TYPES.map(({ id, label }) => {
                  const on = selectedTypes.includes(id);
                  return (
                    <button
                      key={id}
                      onClick={() => toggleType(id)}
                      aria-pressed={on}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                        on
                          ? 'bg-apple-gray-900 text-white'
                          : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                      }`}
                    >
                      {label}
                      {on && <X className="w-3 h-3" />}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Updated */}
            <section>
              <h3 className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-apple-gray-500 uppercase mb-2.5">
                <Clock className="w-3.5 h-3.5" /> Updated
              </h3>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Updated within">
                {UPDATED_RANGES.map(({ days, label }) => {
                  const on = updatedWithinDays === days;
                  return (
                    <button
                      key={label}
                      role="radio"
                      aria-checked={on}
                      onClick={() => setUpdatedWithinDays(days)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                        on
                          ? 'bg-apple-gray-900 text-white'
                          : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Archived */}
            <section>
              <button
                type="button"
                role="switch"
                aria-checked={includeArchived}
                onClick={() => setIncludeArchived(!includeArchived)}
                className="w-full flex items-center gap-3 text-left"
              >
                <Archive className="w-4 h-4 text-apple-gray-500 flex-shrink-0" />
                <span className="flex-1">
                  <span className="block text-sm font-medium text-apple-gray-800">Include archived</span>
                  <span className="block text-xs text-apple-gray-500">Search archived notes too</span>
                </span>
                <span
                  className={`relative w-[26px] h-[15px] rounded-full transition-colors flex-shrink-0 ${
                    includeArchived ? 'bg-primary' : 'bg-apple-gray-300'
                  }`}
                >
                  <span
                    className={`absolute top-[2px] left-[2px] w-[11px] h-[11px] rounded-full bg-white shadow transition-transform ${
                      includeArchived ? 'translate-x-[11px]' : ''
                    }`}
                  />
                </span>
              </button>
            </section>

            {/* Private: the same toggle as everywhere, as a row like "Include archived" */}
            <section className="sv-private-row">
              <IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} className="incl-private-row" title="Search the notes of personal accounts too" />
              <span className="block text-xs text-apple-gray-500 mt-1 pl-1">Personal accounts are left out unless this is on</span>
            </section>
          </div>
        </aside>

        {showAccountPopup && (
          <AccountPickerModal
            accounts={accounts}
            selectedIds={filterAccountIds}
            onToggle={toggleAccountFilter}
            onClear={() => setFilterAccountIds([])}
            onSelectAll={() => setFilterAccountIds(accounts.map((a) => a.id))}
            onClose={() => setShowAccountPopup(false)}
          />
        )}

        {/* Main */}
        <main className="sv-main flex-1 min-w-0 overflow-auto">
          <div className="sv-col max-w-4xl mx-auto px-8 py-8">
            {/* Search hero */}
            <div className="mb-6">
              <h1 className="text-2xl font-semibold text-apple-gray-900">Search notes</h1>
              <p className="text-sm text-apple-gray-500 mt-1 mb-4">
                Find anything across your accounts by words, meaning or tag. Results appear while you type.
              </p>
              <VectorPauseBanner className="mb-4" />
              {(!aiOn || wordsOnly) && (
                <div role="status" data-testid="search-words-only" className="mb-4 rounded-xl border border-apple-gray-200 bg-apple-gray-50 px-4 py-3 text-sm text-apple-gray-700">
                  {!aiOn ? AI_OFF_SEARCH_TEXT : wordsOnlyText(wordsOnly)}
                </div>
              )}

              <div className="sv-field sv-sticky flex items-center gap-2 p-1.5 bg-surface rounded-2xl border border-apple-gray-200 shadow-sm focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 transition-all">
                <Search className="w-5 h-5 text-apple-gray-400 ml-3 flex-shrink-0" />
                <input
                  ref={inputRef}
                  type="search"
                  aria-label="Search notes"
                  autoFocus
                  className="flex-1 min-w-0 px-2 py-2.5 bg-transparent text-base text-apple-gray-900 placeholder:text-apple-gray-400 focus:outline-none"
                  value={query}
                  onChange={(e) => setQuery(clampQuery(e.target.value))}
                  maxLength={MAX_QUERY_LENGTH}
                  onKeyDown={handleKeyDown}
                  placeholder={selectedTags.length > 0 ? 'Add keywords (optional, tags selected)' : 'Search notes, decisions, people…'}
                />
                {query.length >= SEARCH_MAX_CHARS - 20 && (
                  <span className={`text-xs tabular-nums ${query.length >= SEARCH_MAX_CHARS ? 'text-warning' : 'text-apple-gray-400'}`} aria-live="polite">{query.length}/{SEARCH_MAX_CHARS}</span>
                )}
                {query && (
                  <button
                    onClick={() => setQuery('')}
                    aria-label="Clear search text"
                    className="p-1.5 rounded-lg text-apple-gray-400 hover:text-apple-gray-700 hover:bg-apple-gray-100 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <div className="flex p-0.5 bg-apple-gray-100 rounded-xl" role="radiogroup" aria-label="Search type">
                  {([
                    { id: 'hybrid', label: 'Hybrid', icon: Layers, hint: 'Keywords and meaning combined (SQLite FTS5 + Milvus)' },
                    { id: 'fulltext', label: 'Full text', icon: FileText, hint: 'Keyword match (SQLite)' },
                    { id: 'semantic', label: 'Semantic', icon: Sparkles, hint: 'Meaning-based match (Milvus)' },
                  ] as const).map(({ id, label, icon: Icon, hint }) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={searchType === id}
                      title={hint}
                      onClick={() => setSearchType(id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                        searchType === id
                          ? 'bg-surface text-apple-gray-900 shadow-sm'
                          : 'text-apple-gray-500 hover:text-apple-gray-800'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => handleSearch()}
                  disabled={loading || !hasCriteria()}
                  className="px-5 py-2.5 bg-primary text-white rounded-xl hover:bg-primary-hover transition-colors disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium whitespace-nowrap"
                >
                  Search
                </button>
              </div>
            </div>

            {activeChips.length > 0 && (
              <div className="sv-active" aria-label="Active filters">
                <span className="sv-active-lbl">Filters</span>
                {activeChips.map((c) => (
                  <button key={c.key} type="button" className="sv-active-chip" onClick={c.remove} title={`Remove the filter ${c.label}`}>
                    <span className={/^a\d/.test(c.key) ? ACCOUNT_NAME_CLASS : undefined}>{c.label}</span><X className="w-3 h-3" aria-hidden="true" />
                  </button>
                ))}
                {activeChips.length > 1 && <button type="button" className="sv-active-clear" onClick={clearFilters}>Clear all</button>}
              </div>
            )}

            <WikiSearchHits
              query={wikiSearch.query}
              run={wikiSearch.run}
              accountIds={wikiSearch.accountIds}
              includePrivate={includePrivate}
              maskAccountNames={maskAccountNames}
              personalAccountIds={personalAccountIds}
            />

            <CompanySearch query={wikiSearch.query} run={wikiSearch.run} />

            {/* Loading skeleton */}
            {loading && (
              <div className="space-y-3" aria-busy="true" aria-label="Searching">
                <AiBubbles variant="field" label="Searching" />
                {[0, 1, 2].map((i) => (
                  <div key={i} className="bg-surface rounded-xl border border-apple-gray-200 p-5 animate-pulse">
                    <div className="h-4 w-1/3 bg-apple-gray-200 rounded mb-3" />
                    <div className="h-3 w-full bg-apple-gray-100 rounded mb-2" />
                    <div className="h-3 w-4/5 bg-apple-gray-100 rounded mb-4" />
                    <div className="flex gap-2">
                      <div className="h-5 w-20 bg-apple-gray-100 rounded-full" />
                      <div className="h-5 w-14 bg-apple-gray-100 rounded-full" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Results */}
            {!loading && results.length > 0 && (
              <div>
                <div className="sv-resbar flex items-center justify-between gap-3 mb-3">
                  <p className="text-sm text-apple-gray-600" aria-live="polite">
                    <span className="font-semibold text-apple-gray-900">{results.length}</span>{' '}
                    {results.length === 1 ? 'note' : 'notes'}
                    {query.trim() && (
                      <>
                        {' '}for <span className="font-medium text-apple-gray-900">“{query.trim()}”</span>
                      </>
                    )}
                  </p>
                  <div className="flex items-center gap-2">
                    {query.trim() && (
                      <div className="sv-sort flex p-0.5 bg-apple-gray-100 rounded-lg" role="radiogroup" aria-label="Sort results">
                        {([
                          { id: 'relevance', label: 'Best match' },
                          { id: 'newest', label: 'Newest' },
                        ] as const).map(({ id, label }) => (
                          <button
                            key={id}
                            type="button"
                            role="radio"
                            aria-checked={sort === id}
                            onClick={() => setSort(id)}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium ${sort === id ? 'bg-surface text-apple-gray-900 shadow-sm' : 'text-apple-gray-500 hover:text-apple-gray-800'}`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      className={`sv-privacy inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        maskAccountNames
                          ? 'bg-apple-gray-800 text-white hover:bg-apple-gray-900'
                          : 'text-apple-gray-600 hover:bg-apple-gray-100'
                      }`}
                      onClick={handleMaskToggle}
                      aria-pressed={maskAccountNames}
                      title={maskAccountNames ? 'Show account names' : 'Hide account names (privacy mode)'}
                    >
                      {maskAccountNames ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      {maskAccountNames ? 'Names hidden' : 'Privacy'}
                    </button>
                  </div>
                </div>

                {query.trim() && results.every((r) => r.match === 'meaning') && (
                  <p className="sv-hint mb-3 text-xs text-apple-gray-500">
                    <Sparkles className="inline w-3.5 h-3.5 mr-1 -mt-0.5" />
                    {relaxed ? 'No note contains these words and nothing is clearly similar. These are the closest notes by meaning.' : 'No note contains these words. These are the closest notes by meaning.'}
                  </p>
                )}

                <div className="space-y-3" ref={listRef}>
                  {results.map((result, index) => {
                    const account = accountsById.get(result.account_id);
                    const brand = account ? getAccountBrand(account) : null;
                    const terms = result.matched_terms ?? [];
                    const badge = matchLabel(result);
                    const snippet = result.snippet ?? result.content;
                    const day = result.meeting_date ? searchDate(result.meeting_date) : searchDate(result.updated_at);
                    const open = () => navigate(`/?account=${result.account_id}&note=${result.note_id}`);
                    return (
                      <article
                        key={result.note_id}
                        tabIndex={0}
                        aria-label={result.title}
                        className="sv-result group bg-surface rounded-xl border border-apple-gray-200 p-5 hover:border-primary hover:shadow-md focus:outline-none focus:ring-2 focus:ring-primary/40 transition-all cursor-pointer"
                        onClick={open}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') open();
                          else if (e.key === 'ArrowDown') { e.preventDefault(); focusResult(index + 1); }
                          else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            if (index === 0) inputRef.current?.focus();
                            else focusResult(index - 1);
                          }
                        }}
                      >
                        <div className="flex items-start gap-3">
                          {brand && (
                            <div
                              className={`sv-avatar p-2 rounded-lg flex-shrink-0 ${maskAccountNames ? 'blur-sm' : ''}`}
                              style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined }}
                            >
                              <brand.Icon className="w-4 h-4" style={{ color: brand.iconColor || brand.bgColor || undefined }} />
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-3">
                              <h3
                                className="text-[15px] font-semibold text-apple-gray-900 group-hover:text-primary transition-colors line-clamp-1"
                                dangerouslySetInnerHTML={{ __html: searchTextHtml(result.title, terms) }}
                              />
                              <ArrowRight className="w-4 h-4 text-apple-gray-300 group-hover:text-primary group-hover:translate-x-0.5 transition-all flex-shrink-0 mt-0.5" />
                            </div>
                            <div className="sv-meta flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5 text-xs text-apple-gray-500">
                              <span className={`sv-acct ${ACCOUNT_NAME_CLASS} ${maskAccountNames ? 'blur-sm select-none' : ''}`}>
                                {maskAccountNames ? '••••••••' : result.account_name}
                              </span>
                              {result.meeting_type && TYPE_LABEL[result.meeting_type] && (
                                <span className="sv-type">{TYPE_LABEL[result.meeting_type]}</span>
                              )}
                              {day && (
                                <span className="sv-date inline-flex items-center gap-1" title={result.meeting_date ? 'Note date' : 'Last changed'}>
                                  <Calendar className="w-3 h-3" />
                                  {day}
                                </span>
                              )}
                              {result.is_archived && (
                                <span className="sv-flag inline-flex items-center gap-1"><Archive className="w-3 h-3" />Archived</span>
                              )}
                              {account?.is_personal && (
                                <span className="sv-flag sv-private inline-flex items-center gap-1" title="A note of a personal account"><Lock className="w-3 h-3" />Private</span>
                              )}
                              {badge && (
                                <span className={`sv-match sv-match-${badge.tone}`} title={badge.title}>
                                  {badge.tone === 'keyword' ? <FileText className="w-3 h-3" /> : <Sparkles className="w-3 h-3" />}
                                  {badge.text}
                                </span>
                              )}
                            </div>

                            {result.is_sensitive ? (
                              <p className="sv-locked mt-2.5 inline-flex items-center gap-1.5 text-[13px] text-apple-gray-500">
                                <Lock className="w-3.5 h-3.5" /> Sensitive note: content hidden in search. Open it to read.
                              </p>
                            ) : (
                              snippet && (
                                <div
                                  className="sv-snippet text-[13px] text-apple-gray-600 mt-2.5 line-clamp-3 leading-relaxed"
                                  dangerouslySetInnerHTML={{ __html: searchTextHtml(snippet, terms, productHighlights) }}
                                />
                              )
                            )}

                            {(result.tags.length > 0 || result.assigned_persons.length > 0) && (
                              <div className="flex flex-wrap items-center gap-1.5 mt-3">
                                {result.tags.slice(0, 5).map((tag) => (
                                  <span
                                    key={tag}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                                      selectedTags.includes(tag) || terms.some((t) => tag.toLowerCase().includes(t)) ? 'sv-tag-on bg-primary-light text-primary' : 'bg-info-light text-info-dark'
                                    }`}
                                  >
                                    <Tag className="w-2.5 h-2.5" />
                                    {tag}
                                  </span>
                                ))}
                                {result.tags.length > 5 && (
                                  <span className="px-2 py-0.5 rounded-full bg-info-light text-info-dark text-xs font-medium">
                                    +{result.tags.length - 5}
                                  </span>
                                )}
                                {result.assigned_persons.length > 0 && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-techsales-light text-techsales-dark text-xs font-medium">
                                    <Users className="w-3 h-3" />
                                    {result.assigned_persons.slice(0, 2).join(', ')}
                                    {result.assigned_persons.length > 2 && ` +${result.assigned_persons.length - 2}`}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            )}

            {/* No results */}
            {!loading && hasSearched && results.length === 0 && (
              <div className="text-center py-16 bg-surface rounded-2xl border border-dashed border-apple-gray-300">
                <div className="w-14 h-14 bg-apple-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
                  <Search className="w-6 h-6 text-apple-gray-400" />
                </div>
                <p className="text-base font-semibold text-apple-gray-900 mb-1">No results</p>
                <p className="text-sm text-apple-gray-500 mb-3">
                  {filterCount > 0 ? 'Your filters may be too narrow.' : 'No note matches your search.'}
                </p>
                <ul className="sv-tips text-xs text-apple-gray-500 mb-4 space-y-0.5">
                  <li>Check the spelling or try fewer, simpler words.</li>
                  <li>Try a synonym, a name or a product.</li>
                  {searchType === 'fulltext' && <li>Switch to Hybrid or Semantic to search by meaning.</li>}
                </ul>
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  {emptyKind(results.length, closestAvailable, relaxed) === 'closest' && (
                    <button
                      onClick={() => handleSearch({ relaxed: true })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium text-primary hover:bg-primary-light transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Search anyway (show closest by meaning)
                    </button>
                  )}
                  {filterCount > 0 && (
                    <button
                      onClick={clearFilters}
                      className="px-3 py-1.5 rounded-lg text-sm font-medium text-primary hover:bg-primary-light transition-colors"
                    >
                      Reset filters
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Empty state */}
            {!loading && !hasSearched && (
              <div className="text-center py-16 bg-surface rounded-2xl border border-apple-gray-200">
                <div className="w-14 h-14 bg-primary-light rounded-2xl flex items-center justify-center mx-auto mb-4">
                  <Search className="w-6 h-6 text-primary" />
                </div>
                <p className="text-base font-semibold text-apple-gray-900 mb-1">Start searching</p>
                <p className="text-sm text-apple-gray-500 max-w-sm mx-auto">
                  Type a few words, or pick tags, note types and accounts on the left. Hybrid finds both your words and notes that mean the same; press / to jump here.
                </p>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

export default SearchView;
