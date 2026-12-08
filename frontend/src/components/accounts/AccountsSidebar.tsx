import { useEffect, useState, useMemo, useRef } from 'react';
import { rowButtonProps } from '../../utils/a11y';
import AiBubbles from '../common/AiBubbles';
import { Lock, Search, ChevronDown, ChevronRight, Check, ArrowDownUp, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { getAccounts, getUserPreferences } from '../../services/api';
import { getAccountsHealth } from '../../services/api/accounts.api';
import { healthBadge, healthClass, healthTooltip, type AccountHealth } from '../../utils/account/accountHealth';
import HealthPopover, { type HealthTarget } from './HealthPopover';
import { personalGroupLast, PERSONAL_GROUP, sidebarGroupKey, useHidePersonalAccounts } from '../../utils/account/personalAccounts';
import { getAccountBrand } from '../../utils/account';
import { ACCOUNT_ORDER_LABELS, activityTime, arrangeAccounts, orderDate, parseAccountSort, type AccountGroupMode, type AccountOrder, type AccountSortPref } from '../../utils/account/accountSort';
import type { Account } from '../../types';
import { flattenGroups, shouldVirtualize } from '../../utils/layout/listWindow';
import VirtualAccountList from './VirtualAccountList';
import { pastelAvatar, isDarkMode } from '../../utils/bubbleAvatar';
import { useLayoutContext } from '../../contexts/LayoutContext';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { useNotifications } from '../../hooks/useNotifications';
import { staleOpportunityCount } from '../../utils/opportunity/accountStale';
import { staleOpportunitiesTooltip } from '../../utils/opportunity/staleBadge';
import { DEFAULT_STALE_DAYS } from '../../utils/opportunity/pipeline';
import { getString, setString } from '../../utils/storage';

// Fixed row heights (px) of the windowed variant; they match the plain markup.
const HEADER_HEIGHT = 40;
const ACCOUNT_ROW_HEIGHT = 56;
// Bubble: a 10px gap + 34px header, rows of 50px (the last one of a cluster is 56px: it closes the card)
const BX_HEADER_HEIGHT = 44;
const BX_ROW_HEIGHT = 50;
const RAIL_ROW_HEIGHT = 46;

interface AccountsSidebarProps {
  selectedAccountId: number | null;
  onAccountSelect: (account: Account) => void;
  filters: {
    personIds: number[];
    search: string;
    onlyWithNotes: boolean;
    maskNames: boolean;
  };
  onFiltersChange: (filters: any) => void;
  refreshTrigger: number;
  onAccountCountsChange?: (total: number, filtered: number) => void;
}

function AccountsSidebar({
  selectedAccountId,
  onAccountSelect,
  filters,
  onFiltersChange,
  refreshTrigger,
  onAccountCountsChange,
}: AccountsSidebarProps) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<Record<string, AccountHealth>>({});
  const [healthTarget, setHealthTarget] = useState<HealthTarget | null>(null);
  const [collapsedRegions, setCollapsedRegions] = useState<Set<string>>(new Set());
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    getString('sidebarCollapsed') === 'true'
  );
  // Which account icon is being hovered in collapsed mode (for flyout)
  const [hoveredAccountId, setHoveredAccountId] = useState<number | null>(null);
  const hoverTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Account ordering within each cluster, persisted so it survives reloads.
  // Stored as JSON {group, order}; the old single-word values are still understood.
  const [accountSort, setAccountSort] = useState<AccountSortPref>(() => parseAccountSort(getString('accountSort')));
  const [orderMenuOpen, setOrderMenuOpen] = useState(false);

  useEffect(() => {
    setString('accountSort', JSON.stringify(accountSort));
  }, [accountSort]);

  useEffect(() => {
    if (!orderMenuOpen) return;
    const close = () => setOrderMenuOpen(false);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, [orderMenuOpen]);

  useEffect(() => {
    setString('sidebarCollapsed', String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  const { layout } = useLayoutContext();
  // Stale threshold: same source as the dock badge (Today feed), else 14 days
  const todayEnabled = useFeatureFlags()('today_digest');
  const { feed: todayFeed } = useNotifications(todayEnabled);
  const staleDays = todayFeed?.thresholds.stale_opportunity_days ?? DEFAULT_STALE_DAYS;
  const setGroupMode = (group: AccountGroupMode) => setAccountSort((s) => ({ ...s, group }));
  const setOrder = (order: AccountOrder) => { setAccountSort((s) => ({ ...s, order })); setOrderMenuOpen(false); };
  const formatShortDate = (value: string) => {
    const t = activityTime(value);
    return t === null ? '' : new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' }).format(new Date(t));
  };
  /** "updated 01.12." / "created 26.11." for the order in use (activity date unless sorted by created). */
  const orderDateLabel = (account: Account) => {
    const d = orderDate(account, accountSort.order);
    return d ? `${d.kind} ${formatShortDate(d.value)}` : '';
  };

  /** Just the date ("01.12."), for the narrow Bubble row. */
  const orderDateShort = (account: Account) => {
    const d = orderDate(account, accountSort.order);
    return d ? formatShortDate(d.value) : '';
  };

  const hidePersonal = useHidePersonalAccounts();
  useEffect(() => {
    loadAccounts();
    loadUserPreferences();
  }, [refreshTrigger, hidePersonal]);

  // Keep the open-activities badges current (same 30 s rhythm as the top bar badge, not while hidden).
  useEffect(() => {
    const interval = setInterval(() => { if (!document.hidden) loadAccounts(); }, 30000);
    return () => clearInterval(interval);
  }, []);

  const loadAccounts = async () => {
    try {
      const data = await getAccounts({});
      setAccounts(data);
      getAccountsHealth().then(setHealth).catch(() => undefined);
    } catch (error) {
      console.error('Failed to load accounts:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadUserPreferences = async () => {
    try {
      const prefs = await getUserPreferences();
      onFiltersChange({
        ...filters,
        maskNames: prefs.mask_account_names,
        onlyWithNotes: prefs.only_accounts_with_notes,
      });
    } catch (error) {
      console.error('Failed to load user preferences:', error);
    }
  };

  const filteredAccounts = useMemo(() => {
    let filtered = accounts;

    // Filter by the selected people: accounts with ANY of them assigned (via person_accounts)
    if (filters.personIds.length > 0) {
      const wanted = new Set(filters.personIds);
      filtered = filtered.filter((account) =>
        (account.assigned_persons ?? []).some((p) => wanted.has(p.id))
      );
    }

    // Filter by search - search both account name and assigned person names
    if (filters.search.trim()) {
      const query = filters.search.toLowerCase();
      filtered = filtered.filter((account) => {
        if (account.name.toLowerCase().includes(query)) return true;
        return (account.assigned_persons ?? []).some((p) =>
          p.name.toLowerCase().includes(query)
        );
      });
    }

    // Filter by only with notes
    if (filters.onlyWithNotes) {
      filtered = filtered.filter((account) => (account.notes_count ?? 0) >= 1);
    }

    return filtered;
  }, [accounts, filters]);

  // Notify parent of account count changes
  useEffect(() => {
    if (onAccountCountsChange) {
      onAccountCountsChange(accounts.length, filteredAccounts.length);
    }
  }, [accounts.length, filteredAccounts.length, onAccountCountsChange]);

  const groupedAccounts = useMemo(() => {
    return filteredAccounts.reduce((groups: Record<string, Account[]>, account) => {
      const region = account.regional_zuordnung
        ? account.regional_zuordnung
        : 'Unassigned';
      const key = sidebarGroupKey(account, region); // personal accounts: their own group at the bottom
      groups[key] = groups[key] || [];
      groups[key].push(account);
      return groups;
    }, {});
  }, [filteredAccounts]);

  const toggleRegion = (region: string) => {
    const newCollapsed = new Set(collapsedRegions);
    if (newCollapsed.has(region)) newCollapsed.delete(region);
    else newCollapsed.add(region);
    setCollapsedRegions(newCollapsed);
  };

  const getTransparentBg = (account: Account) => {
    // On the dark background (dark mode / Bento rail) a 10% tint is hard to see: use a stronger one.
    const root = document.documentElement;
    const alpha = root.getAttribute('data-mode') === 'dark' || root.getAttribute('data-chrome') === 'dark' ? 0.35 : 0.1;
    const brand = getAccountBrand(account);
    const bgColorMatch = brand.bg.match(/bg-\[([^\]]+)\]/);
    if (bgColorMatch) {
      const hex = bgColorMatch[1].replace('#', '');
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    return `rgba(59, 130, 246, ${alpha})`;
  };

  // Debounced hover handlers for the flyout in collapsed mode
  const handleMouseEnter = (id: number) => {
    if (hoverTimeout.current) clearTimeout(hoverTimeout.current);
    setHoveredAccountId(id);
  };
  const handleMouseLeave = () => {
    hoverTimeout.current = setTimeout(() => setHoveredAccountId(null), 120);
  };

  const renderRailItem = (account: Account) => {
    const brand = getAccountBrand(account);
    const Icon = brand.Icon;
    const isSelected = account.id === selectedAccountId;
    const notesCount = account.notes_count ?? 0;
    const openCount = account.open_action_items_count ?? 0;
    const isHovered = hoveredAccountId === account.id;

    return (
      <div
        key={account.id}
        className="relative w-full flex justify-center"
        onMouseEnter={() => handleMouseEnter(account.id)}
        onMouseLeave={handleMouseLeave}
      >
        <button
          onClick={() => onAccountSelect(account)}
          title={account.name}
          className={`relative p-2 rounded-lg transition-all ${
            isSelected
              ? 'shadow-sm ring-1 ring-apple-gray-300'
              : 'hover:bg-apple-gray-100'
          }`}
          style={isSelected ? { backgroundColor: getTransparentBg(account) } : undefined}
        >
          <div
            className="p-1.5 rounded-lg"
            style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined }}
          >
            <Icon
              className={`w-4 h-4 ${brand.text}`}
              style={{ color: brand.iconColor || brand.bgColor || undefined }}
            />
          </div>
          {/* Open activities badge (only when there are some) */}
          {openCount > 0 && (
            <span title={`${openCount} open activities`} className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 text-[10px] font-bold bg-error text-white rounded-full flex items-center justify-center shadow-sm">
              {openCount > 99 ? '99+' : openCount}
            </span>
          )}
          {/* Notes count badge */}
          {notesCount > 0 && (
            <span className="absolute -bottom-0.5 -right-0.5 min-w-[16px] h-4 px-0.5 text-[10px] font-bold bg-apple-blue-500 text-white rounded-full flex items-center justify-center leading-none">
              {notesCount > 99 ? '99+' : notesCount}
            </span>
          )}
        </button>

        {/* Hover flyout — shows account name to the right */}
        {isHovered && (
          <div
            className="absolute left-full ml-2 top-1/2 -translate-y-1/2 z-50 pointer-events-none"
          >
            <div
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg shadow-lg border border-apple-gray-200 whitespace-nowrap text-xs font-medium text-apple-gray-900"
              style={{ backgroundColor: 'var(--color-bg-primary)' }}
            >
              <span className={filters.maskNames ? 'blur-sm select-none' : ''}>
                {account.name}
              </span>
              {account.is_personal && <><Lock className="personal-lock" aria-hidden="true" /><span className="sr-only">Personal account</span></>}
              {notesCount > 0 && (
                <span className="text-[11px] text-apple-gray-500">{notesCount} notes</span>
              )}
              {openCount > 0 && (
                <span className="text-[11px] text-error">{openCount} open</span>
              )}
            </div>
            {/* Tiny left arrow */}
            <div className="absolute left-0 top-1/2 -translate-y-1/2 -translate-x-full border-4 border-transparent border-r-apple-gray-200" />
          </div>
        )}
      </div>
    );
  };

  const renderBubbleRow = (account: Account, isLast: boolean) => {
    const brand = getAccountBrand(account);
    const Icon = brand.Icon;
    const sel = account.id === selectedAccountId;
    const open = account.open_action_items_count ?? 0;
    const pal = pastelAvatar(account.name, isDarkMode());
    const hasIcon = !!Icon;
    const n = account.notes_count ?? 0;
    const stale = staleOpportunityCount(account, staleDays);
    return (
      <div key={account.id} className={`bx-crow${isLast ? ' is-last' : ''}`}>
        <div className={`bx-arow${sel ? ' on' : ''}`} {...rowButtonProps(() => onAccountSelect(account))} aria-current={sel ? 'true' : undefined} title={account.name}>
          <span className="bub" style={hasIcon ? { background: brand.bgColor ? `${brand.bgColor}26` : pal.background, color: brand.iconColor || brand.bgColor || pal.color } : pal}>
            {hasIcon ? <Icon style={{ color: brand.iconColor || brand.bgColor || pal.color }} /> : account.name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
          </span>
          <span className={`nm${filters.maskNames ? ' blur-sm select-none' : ''}`}>
            <span>{account.name}{account.is_personal && <><Lock className="personal-lock" aria-hidden="true" /><span className="sr-only">Personal account</span></>}</span>
            {/* the short date fits the narrow row; the tooltip says what it is (updated / created) */}
            <small title={orderDateLabel(account) || undefined}>{n} {n === 1 ? 'note' : 'notes'}{orderDateShort(account) ? ` · ${orderDateShort(account)}` : ''}</small>
          </span>
          {!account.is_personal && health[String(account.id)] && (
            <button type="button" className="bx-hdot-btn" title={`${healthTooltip(health[String(account.id)])} (click to adjust)`} aria-label={`Health settings: ${healthTooltip(health[String(account.id)])}`}
              onClick={(e) => { e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setHealthTarget({ id: account.id, name: filters.maskNames ? 'Account' : account.name, health: health[String(account.id)], x: r.right + 6, y: r.top }); }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setHealthTarget({ id: account.id, name: filters.maskNames ? 'Account' : account.name, health: health[String(account.id)], x: e.clientX, y: e.clientY }); }}>
              <i className={`bx-hdot ${healthClass(health[String(account.id)])}`} />
              {healthBadge(health[String(account.id)]) && <span className="bx-hmini" aria-hidden="true">{healthBadge(health[String(account.id)]) === 'snoozed' ? '\u{1F319}' : '\u{1F4CC}'}</span>}
            </button>
          )}
          {(stale > 0 || open > 0) && (
            // One overlapping pair, like the avatar stack on a note card
            <span className="bx-badgestack">
              {stale > 0 && <span className="st" title={staleOpportunitiesTooltip(stale, staleDays)}>{stale > 99 ? '99+' : stale}</span>}
              {open > 0 && <span className="od" title={`${open} open activities`}>{open > 99 ? '99+' : open}</span>}
            </span>
          )}
        </div>
      </div>
    );
  };

  const renderAccountCard = (account: Account, fixedHeight: boolean) => {
    if (layout === 'bubble') return renderBubbleRow(account, lastInGroup.has(account.id));
    const brand = getAccountBrand(account);
    const Icon = brand.Icon;
    const isSelected = account.id === selectedAccountId;
    const openCount = account.open_action_items_count ?? 0;

    return (
      <div
        key={account.id}
        className={`px-3 py-1.5 mx-3 my-0.5 rounded-lg cursor-pointer transition-all ${
          isSelected ? 'shadow-sm' : 'hover:bg-apple-gray-50'
        } ${fixedHeight ? 'h-[52px] overflow-hidden' : ''}`}
        style={isSelected ? { backgroundColor: getTransparentBg(account) } : undefined}
        {...rowButtonProps(() => onAccountSelect(account))}
      >
        <div className="flex items-start gap-3">
          <div
            className="relative p-2 rounded-lg flex-shrink-0"
            style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined }}
          >
            <Icon
              className={`w-5 h-5 ${brand.text}`}
              style={{ color: brand.iconColor || brand.bgColor || undefined }}
            />
            {/* Open activities badge on the icon's top-right corner (only when there are some) */}
            {openCount > 0 && (
              <span title={`${openCount} open activities`} className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 text-[10px] font-bold bg-error text-white rounded-full flex items-center justify-center shadow-sm">
                {openCount > 99 ? '99+' : openCount}
              </span>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div
              className={`text-sm font-medium truncate ${
                filters.maskNames ? 'blur-sm select-none' : ''
              } text-apple-gray-900`}
            >
              {account.name}{account.is_personal && <><Lock className="personal-lock" aria-hidden="true" /><span className="sr-only">Personal account</span></>}
            </div>
            <div className="flex items-center gap-2 mt-1">

              {(account.notes_count ?? 0) > 0 && (
                <span className="text-xs text-apple-gray-600">
                  {account.notes_count} notes
                </span>
              )}
              {orderDateLabel(account) && (
                <span className="text-xs text-apple-gray-500">
                  {orderDateLabel(account)}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderRegionHeader = (region: string, count: number, collapsed: boolean, fixedHeight: boolean) => layout === 'bubble' ? (
    <div className={`bx-chead${collapsed ? ' is-folded' : ''}`} {...rowButtonProps(() => toggleRegion(region))} aria-expanded={!collapsed} title={collapsed ? 'Expand' : 'Fold'}>
      <span>{region}{region === PERSONAL_GROUP && <><Lock className="personal-lock" aria-hidden="true" /><span className="sr-only">Private space</span></>}</span>
      {collapsed ? <ChevronRight /> : <ChevronDown />}
      <span className="n">{count}</span>
    </div>
  ) : (
    <div
      className={`sticky top-0 bg-apple-gray-50 px-4 py-2.5 flex items-center justify-between cursor-pointer hover:bg-apple-gray-100 transition-colors z-10 ${fixedHeight ? 'h-10' : ''}`}
      {...rowButtonProps(() => toggleRegion(region))}
      aria-expanded={!collapsed}
    >
      <div className="flex items-center gap-2">
        {collapsed ? (
          <ChevronRight className="w-4 h-4 text-apple-gray-600" />
        ) : (
          <ChevronDown className="w-4 h-4 text-apple-gray-600" />
        )}
        <span className="text-sm font-semibold text-apple-gray-700">{region}{region === PERSONAL_GROUP && <><Lock className="personal-lock" aria-hidden="true" /><span className="sr-only">Private space</span></>}</span>
      </div>
      <span className="text-sm text-apple-gray-500">{count}</span>
    </div>
  );

  // Windowed rendering for big workspaces (see utils/layout/listWindow.ts).
  const sortedGroups = personalGroupLast(arrangeAccounts(groupedAccounts, accountSort, 'All accounts', [PERSONAL_GROUP]));
  const virtualize = shouldVirtualize(filteredAccounts.length);
  const lastInGroup = new Set<number>(sortedGroups.flatMap(([, accs]) => (accs.length ? [accs[accs.length - 1].id] : [])));
  const flatRows = virtualize ? flattenGroups(sortedGroups, collapsedRegions, (account: Account) => account.id) : [];
  const renderVirtualHeader = (row: { group: string; count: number; collapsed: boolean }) =>
    renderRegionHeader(row.group, row.count, row.collapsed, true);
  const renderVirtualCard = (account: Account) => renderAccountCard(account, true);

  if (loading) {
    return (
      <div
        className="bg-surface border-r border-apple-gray-200 flex items-center justify-center transition-all duration-200"
        style={{ width: sidebarCollapsed ? 48 : 256 }}
      >
        {!sidebarCollapsed && <AiBubbles label="Loading accounts" />}
      </div>
    );
  }

  // ── COLLAPSED: narrow icon rail ────────────────────────────────────────────
  if (sidebarCollapsed) {
    // Flat sorted list of all filtered accounts for the icon rail
    const allSorted = personalGroupLast(arrangeAccounts(groupedAccounts, accountSort, 'All accounts', [PERSONAL_GROUP])).flatMap(([, list]) => list);

    return (
      <div
        data-sidebar
        className="flex flex-col border-r border-apple-gray-200 overflow-hidden transition-all duration-200"
        style={{ width: 48, backgroundColor: 'var(--color-bg-primary)' }}
      >
        {/* Expand toggle */}
        <div className="flex items-center justify-center border-b border-apple-gray-200 h-[57px]">
          <button
            onClick={() => setSidebarCollapsed(false)}
            title="Expand sidebar"
            className="p-1.5 rounded-lg text-apple-gray-500 hover:text-apple-gray-900 hover:bg-apple-gray-100 transition-colors"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>

        {/* Icon list */}
        {virtualize ? (
          <div className="flex-1 min-h-0 flex flex-col py-1">
            <VirtualAccountList
              rows={allSorted.map(account => ({ kind: 'item' as const, key: `i:${account.id}`, group: '', item: account }))}
              headerHeight={HEADER_HEIGHT}
              itemHeight={RAIL_ROW_HEIGHT}
              renderItem={renderRailItem}
            />
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto py-1 flex flex-col items-center gap-0.5">
            {allSorted.map((account) => renderRailItem(account))}
          </div>
        )}
      </div>
    );
  }

  // ── EXPANDED: full sidebar ─────────────────────────────────────────────────
  return (
    <div
      data-sidebar
      className="flex flex-col border-r border-apple-gray-200 overflow-hidden transition-all duration-200"
      style={{ width: 256, backgroundColor: 'var(--color-bg-primary)' }}
    >
      {/* Header with Search + collapse toggle */}
      <div className="border-b border-apple-gray-200 p-4">
        <div className="flex items-center gap-2 mb-2">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-apple-gray-400" />
            <input
              type="text"
              placeholder={layout === 'bubble' ? 'Accounts' : 'Search accounts...'}
              className="w-full pl-8 pr-2 py-1.5 text-xs border border-apple-gray-200 rounded focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              value={filters.search}
              onChange={(e) => onFiltersChange({ ...filters, search: e.target.value })}
            />
          </div>
          {/* Collapse button */}
          <button
            onClick={() => setSidebarCollapsed(true)}
            title="Collapse sidebar"
            className="p-1.5 rounded-lg text-apple-gray-400 hover:text-apple-gray-700 hover:bg-apple-gray-100 transition-colors flex-shrink-0"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        {/* Grouping (clusters or one flat list) + order menu */}
        <div className="bx-sortrow" onMouseDown={(e) => e.stopPropagation()}>
          <div role="group" aria-label="Group accounts" className={layout === 'bubble' ? 'bx-seg' : 'flex flex-1 rounded border border-apple-gray-200 overflow-hidden text-[11px] font-medium'}>
            {([['clusters', 'Clusters'], ['none', 'Flat']] as [AccountGroupMode, string][]).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={accountSort.group === k}
                className={layout === 'bubble' ? (accountSort.group === k ? 'on' : '') : `flex-1 py-1.5 ${accountSort.group === k ? 'bg-apple-blue-50 text-apple-blue-700' : 'text-apple-gray-600 hover:bg-apple-gray-50'}`}
                title={k === 'clusters' ? 'Group accounts by cluster' : 'One flat list for all accounts, without clusters'} onClick={() => setGroupMode(k)}>{l}</button>
            ))}
          </div>
          <div className="bx-ordermenu">
            <button type="button" className={layout === 'bubble' ? 'bx-ordbtn' : 'flex items-center gap-1 px-2 py-1.5 rounded border border-apple-gray-200 text-[11px] text-apple-gray-700 hover:bg-apple-gray-50'}
              aria-haspopup="menu" aria-expanded={orderMenuOpen} title={`Order: ${ACCOUNT_ORDER_LABELS[accountSort.order]}`}
              onClick={() => setOrderMenuOpen((o) => !o)}>
              <ArrowDownUp className="w-3.5 h-3.5" /><ChevronDown className="w-3 h-3" />
            </button>
            {orderMenuOpen && (
              <div role="menu" className="bx-ordpop">
                {(Object.keys(ACCOUNT_ORDER_LABELS) as AccountOrder[]).map((k) => (
                  <button key={k} type="button" role="menuitemradio" aria-checked={accountSort.order === k} onClick={() => setOrder(k)}>
                    <span>{ACCOUNT_ORDER_LABELS[k]}</span>{accountSort.order === k && <Check className="w-3.5 h-3.5" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Accounts List */}
      {virtualize ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <VirtualAccountList
            rows={flatRows}
            headerHeight={layout === 'bubble' ? BX_HEADER_HEIGHT : HEADER_HEIGHT}
            itemHeight={layout === 'bubble' ? BX_ROW_HEIGHT : ACCOUNT_ROW_HEIGHT}
            renderHeader={renderVirtualHeader}
            renderItem={renderVirtualCard}
          />
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          {sortedGroups.map(([region, regionAccounts]) => {
            const isCollapsed = collapsedRegions.has(region);
            return (
              <div key={region}>
                {/* Region Header */}
                {renderRegionHeader(region, regionAccounts.length, isCollapsed, false)}

                {/* Region Accounts */}
                {!isCollapsed && (
                  <div className="pb-1">
                    {regionAccounts.map((account) => renderAccountCard(account, false))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {healthTarget && <HealthPopover target={healthTarget} onClose={() => setHealthTarget(null)} onChanged={(id, nh) => setHealth((prev) => ({ ...prev, [String(id)]: nh }))} />}
    </div>
  );
}

export default AccountsSidebar;
