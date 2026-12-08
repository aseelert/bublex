import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useAgentDataChanged } from '../../utils/agent/dataChanged';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Contact,
  FileText,
  Link2,
  Linkedin,
  Target,
  ListChecks,
  Pencil,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import {
  getAccount,
  getAccounts,
  getActionItems,
  getAllImages,
  getClusters,
  getCustomers,
  getPersons,
  getRoles,
  getUserPreferences,
  updateAccount,
  type ImageInfo,
} from '../../services/api';
import type { Account, ActionItem, Cluster, Customer, Note, Person, Role } from '../../types';
import { getAccountBrand } from '../../utils/account';
import { isOverdue, isClosed } from '../activities/activityUtils';
import TopNav from '../common/TopNav';
import { PersonalLock } from '../common/IncludePrivateChip';
import { hideEmptySectionOnPersonal } from '../../utils/account/personalAccounts';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { showToast } from '../common/Toast';
import ActivitiesCard from './ActivitiesCard';
import CustomersCard from './CustomersCard';
import DetailsCard from './DetailsCard';
import type { AccountLifecycleEvent } from './AccountLifecycleDialog';
import ArchivedBanner from '../archive/ArchivedBanner';
import ExportImportCard from './ExportImportCard';
import WikiCard from './WikiCard';
import AccountOverviewCard from './AccountOverviewCard';
import ImagesCard from './ImagesCard';
import LinksCard from './LinksCard';
import NotesCard from './NotesCard';
import TimelineCard from './TimelineCard';
import OpportunityPage from '../opportunities/OpportunityPage';
import { useAccountExportEnabled } from '../account-export';
import TeamCard from './TeamCard';
import { inputClass } from './ui';
import { useNotifications } from '../../hooks/useNotifications';
import { usePersonalSourcesEnabled } from '../personal-sources/usePersonalSourcesEnabled';
import { DEFAULT_STALE_DAYS, formatCompactTotals, summarize } from '../../utils/opportunity/pipeline';
import { staleOpportunityCount } from '../../utils/opportunity/accountStale';
import { splitAccountLinks } from '../../utils/account/accountPanel';
import { useLayoutContext } from '../../contexts/LayoutContext';
import { Download, Upload } from 'lucide-react';
import { getAccountsHealth } from '../../services/api/accounts.api';
import HealthPopover, { type HealthTarget } from '../accounts/HealthPopover';
import HistoryPopover from '../common/HistoryPopover';
import { HEALTH_LABEL, healthBadge, healthClass, healthTooltip, type AccountHealth } from '../../utils/account/accountHealth';

function StatTile({ onClick, icon, value, label, tone, bx, sub }: { onClick: () => void; icon: ReactNode; value: number | string; label: string; tone?: 'warn'; bx?: string; sub?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`bx-stat ${bx ?? ''} group flex items-center gap-3 rounded-xl border border-apple-gray-200 bg-surface px-4 py-3 text-left hover:border-[var(--acct)] hover:shadow-sm transition-all min-w-0`}
    >
      <span
        className="flex-shrink-0 w-9 h-9 rounded-lg flex items-center justify-center"
        style={tone === 'warn' ? { backgroundColor: '#fee2e2', color: '#dc2626' } : { backgroundColor: 'color-mix(in srgb, var(--acct) 14%, transparent)', color: 'var(--acct)' }}
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span className={`block text-xl font-semibold leading-tight ${tone === 'warn' ? 'text-red-600' : 'text-apple-gray-900'}`}>{value}</span>
        <span className="block text-xs text-apple-gray-500 truncate">{label}</span>
        {sub && <span className="bx-sub block truncate">{sub}</span>}
      </span>
    </button>
  );
}

interface AccountPageProps {
  /** Rendered inside the workspace (no top bar, no breadcrumb, follows its container). */
  embedded?: boolean;
  accountId?: number;
  focusSection?: string | null;
  onClose?: () => void;
  onOpenNote?: (note: Note) => void;
  onAccountChanged?: (account: Account) => void;
}

export default function AccountPage({ embedded = false, accountId: accountIdProp, focusSection, onClose, onOpenNote, onAccountChanged }: AccountPageProps = {}) {
  const { id } = useParams<{ id: string }>();
  const accountId = accountIdProp ?? Number(id);
  const navigate = useNavigate();
  const bubble = useLayoutContext().layout === 'bubble';

  const linkedInEnabled = useFeatureFlags()('linkedin_outreach');
  const intelligenceOn = usePersonalSourcesEnabled();
  const { feed: todayFeed } = useNotifications(true);
  const staleDays = todayFeed?.thresholds.stale_opportunity_days ?? DEFAULT_STALE_DAYS;
  const [account, setAccount] = useState<Account | null>(null);
  const [items, setItems] = useState<ActionItem[]>([]);
  const [images, setImages] = useState<ImageInfo[]>([]);
  const [persons, setPersons] = useState<Person[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [maskNames, setMaskNames] = useState(false);
  const [health, setHealth] = useState<AccountHealth | null>(null);
  const [healthTarget, setHealthTarget] = useState<HealthTarget | null>(null);
  useEffect(() => {
    let live = true;
    getAccountsHealth([accountId]).then((m) => { if (live) setHealth(m[String(accountId)] ?? null); }).catch(() => { if (live) setHealth(null); });
    return () => { live = false; };
  }, [accountId]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Workspace only: id of the opportunity shown in place of the account page
  const [openOppId, setOpenOppId] = useState<number | null>(null);

  const [renaming, setRenaming] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  // Layout follows the width of this view, not the window: embedded it only gets the content area.
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!rootEl) return;
    setWidth(rootEl.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(rootEl);
    return () => observer.disconnect();
  }, [rootEl]);
  const twoColumns = width >= 980;
  const bubbleColumns = width >= 820;
  const statColumns = width >= 980 ? 6 : width >= 560 ? 3 : 2;

  const scrollToSection = useCallback(
    (sectionId: string) => rootEl?.querySelector(`#${sectionId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    [rootEl]
  );
  const applyAccount = useCallback(
    (updated: Account) => {
      setAccount(updated);
      onAccountChanged?.(updated);
    },
    [onAccountChanged]
  );
  const applyAccountRef = useRef(applyAccount);
  applyAccountRef.current = applyAccount;

  const exportOn = useAccountExportEnabled();
  const openExport = (tab: 'export' | 'import') => {
    window.dispatchEvent(new CustomEvent('bx-export-tab', { detail: tab }));
    scrollToSection('export-import');
  };
  const onError = useCallback((message: string) => showToast(message, 'error'), []);

  const loadAccount = useCallback(async () => {
    const fresh = await getAccount(accountId);
    setAccount(fresh);
    applyAccountRef.current?.(fresh);
  }, [accountId]);
  // Activities come in pages of 500 (the API maximum); an account can have hundreds.
  const fetchAllItems = useCallback(async () => {
    const all: ActionItem[] = [];
    for (let skip = 0; skip < 5000; skip += 500) {
      const page = await getActionItems({ account_id: accountId, order_by: 'due_date', limit: 500, skip, include_archived: true });
      all.push(...page);
      if (page.length < 500) break;
    }
    return all;
  }, [accountId]);
  const loadItems = useCallback(async () => setItems(await fetchAllItems()), [fetchAllItems]);
  const loadImages = useCallback(async () => setImages(await getAllImages({ account_id: accountId })), [accountId]);
  const loadPersons = useCallback(async () => setPersons(await getPersons()), []);
  const loadCustomers = useCallback(async () => setCustomers(await getCustomers()), []);
  useAgentDataChanged((change) => {
    if (change.accountIds.length && !change.accountIds.includes(accountId)) return;
    if (change.kinds.includes('activity')) void loadItems().catch(() => {});
    if (change.kinds.includes('note') || change.kinds.includes('account')) void loadAccount().catch(() => {});
    if (change.kinds.includes('person')) void loadPersons().catch(() => {});
    if (change.kinds.includes('customer')) void loadCustomers().catch(() => {});
  });
  const loadClusters = useCallback(async () => {
    const [list, updated] = await Promise.all([getClusters().catch(() => [] as Cluster[]), getAccount(accountId)]);
    setClusters(list);
    applyAccountRef.current?.(updated);
  }, [accountId]);

  useEffect(() => {
    if (!Number.isFinite(accountId)) {
      setLoadError('Invalid account');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    (async () => {
      try {
        const [acc, actionItems, imageList, personList, customerList, roleList, clusterList, accountList, prefs] = await Promise.all([
          getAccount(accountId),
          fetchAllItems(),
          getAllImages({ account_id: accountId }),
          getPersons(),
          getCustomers(),
          getRoles(),
          getClusters().catch(() => [] as Cluster[]),
          getAccounts(),
          getUserPreferences().catch(() => null),
        ]);
        if (cancelled) return;
        setAccount(acc);
        setItems(actionItems);
        setImages(imageList);
        setPersons(personList);
        setCustomers(customerList);
        setRoles(roleList);
        setClusters(clusterList);
        setAccounts(accountList);
        setMaskNames(!!prefs?.mask_account_names);
      } catch (error) {
        console.error('Failed to load account page', error);
        if (!cancelled) setLoadError('This account could not be loaded. It may have been deleted.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [accountId, fetchAllItems]);

  useEffect(() => {
    if (renaming) { nameRef.current?.focus(); nameRef.current?.select(); }
  }, [renaming]);

  useEffect(() => {
    if (focusSection && account && !loading) {
      const t = setTimeout(() => scrollToSection(focusSection), 60);
      return () => clearTimeout(t);
    }
  }, [focusSection, account, loading, scrollToSection]);

  const stats = useMemo(() => {
    const open = items.filter((i) => !i.is_archived && !isClosed(i.status));
    return {
      notes: account?.notes_count ?? 0,
      open: open.length,
      overdue: open.filter(isOverdue).length,
      links: (account?.salesforce_opportunities ?? []).length,
      otherLinks: splitAccountLinks(account?.salesforce_opportunities).links.length,
      pipeline: summarize(account?.salesforce_opportunities ?? []),
      stale: staleOpportunityCount(account, staleDays),
    };
  }, [items, account, staleDays]);

  const saveName = async () => {
    const name = nameInput.trim();
    setRenaming(false);
    if (!account || !name || name === account.name) return;
    try {
      applyAccount(await updateAccount(account.id, { name }));
    } catch (error) {
      console.error('Failed to rename account', error);
      onError('Could not rename the account');
    }
  };

  if (loading) {
    return (
      <div className={embedded ? 'flex-1 min-w-0 bg-apple-gray-50' : 'min-h-screen bg-apple-gray-50'}>
        {!embedded && <TopNav />}
        <div className="flex items-center justify-center h-64"><RefreshCw className="w-6 h-6 animate-spin text-apple-gray-400" /></div>
      </div>
    );
  }

  if (loadError || !account) {
    return (
      <div className={embedded ? 'flex-1 min-w-0 bg-apple-gray-50' : 'min-h-screen bg-apple-gray-50'}>
        {!embedded && <TopNav />}
        <div className="max-w-xl mx-auto mt-24 text-center bg-surface rounded-xl border border-apple-gray-200 p-8">
          <AlertTriangle className="w-8 h-8 mx-auto text-warning-dark mb-3" />
          <p className="text-sm text-apple-gray-700 mb-4">{loadError ?? 'Account not found.'}</p>
          <button onClick={() => (embedded && onClose ? onClose() : navigate('/'))} className="px-4 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover">{embedded ? 'Back to notes' : 'Back to accounts'}</button>
        </div>
      </div>
    );
  }

  const brand = getAccountBrand(account);
  const BrandIcon = brand.Icon;
  const team = account.assigned_persons ?? [];
  const contacts = account.assigned_customers ?? [];

  const accent = brand.bgColor || brand.iconColor || '#3b82f6';
  const rootStyle = { ['--acct' as string]: accent } as CSSProperties;

  // A personal account hides the sections that are empty (team, customers, opportunities, links, LinkedIn)
  const personal = !!account.is_personal;
  const hideEmpty = (section: Parameters<typeof hideEmptySectionOnPersonal>[1], count: number) => hideEmptySectionOnPersonal(personal, section, count);
  const noTeam = hideEmpty('team', team.length);
  const noCustomers = hideEmpty('customers', contacts.length);
  const noOpps = hideEmpty('opportunities', stats.links - stats.otherLinks);
  const noLinks = hideEmpty('links', stats.otherLinks);
  const noAllLinks = hideEmpty('links', stats.links);
  const noLinkedIn = personal;

  const teamCard = noTeam ? null : (
    <TeamCard
      account={account}
      allPersons={persons}
      roles={roles}
      onAccountChange={applyAccount}
      onReload={async () => { await Promise.all([loadAccount(), loadPersons()]); }}
      onPersonsChanged={loadPersons}
      onError={onError}
    />
  );
  const customersCard = noCustomers ? null : (
    <CustomersCard
      account={account}
      allCustomers={customers}
      onAccountChange={applyAccount}
      onCustomersChanged={loadCustomers}
      onReload={async () => { await loadAccount(); }}
      onError={onError}
    />
  );
  // Archive / restore / remove content / delete from the lifecycle dialog: reload, or leave after a delete
  const onLifecycleChanged = async (event: AccountLifecycleEvent) => {
    if (event === 'deleted') { if (embedded && onClose) onClose(); else navigate('/'); return; }
    await loadAccount();
  };
  const detailsCard = <DetailsCard account={account} clusters={clusters} onAccountChange={applyAccount} onClustersChanged={loadClusters} onError={onError} onLifecycleChanged={onLifecycleChanged} />;
  const activitiesCard = <ActivitiesCard account={account} accounts={accounts} items={items} onChanged={loadItems} onError={onError} />;
  const exportImportCard = (
    <ExportImportCard
      account={account}
      accounts={accounts}
      counts={{ notes: stats.notes, activities: items.length, customers: contacts.length, people: team.length }}
      onImported={() => {
        // An import can change the team, contacts, activities, files and counts of this account
        Promise.all([loadAccount(), loadItems(), loadPersons(), loadCustomers(), loadImages()]).catch((error) =>
          console.error('Could not refresh the account after the import', error)
        );
      }}
    />
  );
  const notesCard = <NotesCard account={account} onOpenNote={onOpenNote} />;
  const timelineCard = <TimelineCard account={account} onOpenNote={onOpenNote} onOpenSection={scrollToSection} />;
  const overviewCard = <AccountOverviewCard key={account.id} account={account} />;
  const wikiCard = <WikiCard key={account.id} account={account} />;
  const opportunitiesCard = noOpps ? null : <LinksCard account={account} filter="opportunities" onAccountChange={applyAccount} onError={onError} onOpenOpportunity={embedded ? setOpenOppId : undefined} />;
  const otherLinksCard = noLinks ? null : <LinksCard account={account} filter="links" onAccountChange={applyAccount} onError={onError} />;
  const linksCard = noAllLinks ? null : <LinksCard account={account} onAccountChange={applyAccount} onError={onError} onOpenOpportunity={embedded ? setOpenOppId : undefined} />;

  if (embedded && openOppId !== null) {
    return (
      <OpportunityPage
        embedded
        opportunityId={openOppId}
        onClose={() => {
          setOpenOppId(null);
          // The opportunity page saves through its own API: pick up the changes
          loadAccount().catch((error) => console.error('Could not refresh the account', error));
        }}
      />
    );
  }

  return (
    <div
      ref={setRootEl}
      style={rootStyle}
      className={`bx-acctpage ${embedded ? 'flex-1 min-w-0 min-h-0 h-full overflow-y-auto bg-apple-gray-50' : 'min-h-screen bg-apple-gray-50'}`}
    >
      {!embedded && <TopNav />}

      <main className={`mx-auto space-y-5 ${embedded ? 'px-5 py-5 max-w-[1400px]' : 'max-w-7xl px-6 py-6'}`}>
        {!embedded && (
          <nav className="flex items-center gap-1.5 text-sm text-apple-gray-500" aria-label="Breadcrumb">
            <Link to="/" className="hover:text-primary">Accounts</Link>
            <ChevronRight className="w-3.5 h-3.5" />
            <span className={`text-apple-gray-800 font-medium ${maskNames ? 'blur-sm select-none' : ''}`}>{account.name}</span>
          </nav>
        )}

        {account.archived_at && (
          <ArchivedBanner accountId={account.id} accountName={account.name} archivedAt={account.archived_at} onChanged={onLifecycleChanged} />
        )}

        {/* Hero, tinted with the account colour */}
        <section className="bx-hero relative overflow-hidden bg-surface rounded-2xl border border-apple-gray-200 shadow-sm">
          <div className="absolute inset-x-0 top-0 h-1.5" style={{ backgroundColor: 'var(--acct)' }} />
          <div className="p-5 pt-6" style={{ background: 'linear-gradient(180deg, color-mix(in srgb, var(--acct) 9%, transparent), transparent 75%)' }}>
            <div className="flex flex-wrap items-start gap-4">
              <div className="bx-hero-icon p-3.5 rounded-2xl flex-shrink-0" style={{ backgroundColor: 'color-mix(in srgb, var(--acct) 18%, transparent)' }}>
                <BrandIcon className="w-9 h-9" style={{ color: brand.iconColor || 'var(--acct)' }} />
              </div>
              <div className="flex-1 min-w-[14rem]">
                {renaming ? (
                  <div className="flex items-center gap-2 max-w-md">
                    <input
                      ref={nameRef}
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setRenaming(false); }}
                      className={`${inputClass} text-xl font-semibold`}
                    />
                    <button onClick={saveName} aria-label="Save name" className="p-2 rounded-lg bg-primary text-white hover:bg-primary-hover"><Check className="w-4 h-4" /></button>
                    <button onClick={() => setRenaming(false)} aria-label="Cancel" className="p-2 rounded-lg bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200"><X className="w-4 h-4" /></button>
                  </div>
                ) : (
                  <h1 className="group flex items-center gap-2 text-2xl font-semibold text-apple-gray-900">
                    <span className={maskNames ? 'blur-sm select-none' : ''}>{account.name}</span>
                    {personal && <PersonalLock className="!w-4 !h-4" />}
                    <button
                      onClick={() => { setNameInput(account.name); setRenaming(true); }}
                      title="Rename account"
                      aria-label="Rename account"
                      className="p-1 rounded-md text-apple-gray-400 bx-pencil opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-apple-gray-800 hover:bg-apple-gray-100"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                  </h1>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {account.regional_zuordnung && (
                    <span className="text-sm text-apple-gray-500">{account.regional_zuordnung}</span>
                  )}
                  {(account.clusters ?? []).map((c) => (
                    <span
                      key={c.id}
                      className="px-2 py-0.5 rounded-full text-xs font-medium"
                      style={{ backgroundColor: 'color-mix(in srgb, var(--acct) 14%, transparent)', color: 'color-mix(in srgb, var(--acct) 80%, black)' }}
                    >
                      {c.name}
                    </span>
                  ))}
                </div>
              </div>
              {embedded && onClose ? (
                <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
                {linkedInEnabled && !noLinkedIn && (
                  <Link
                    to={`/accounts/${account.id}/linkedin`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-surface border border-apple-gray-200 text-apple-gray-800 text-sm font-medium shadow-sm hover:border-apple-gray-300 hover:bg-apple-gray-50 transition-colors"
                  >
                    <Linkedin className="w-4 h-4" /> {bubble ? 'LinkedIn' : 'LinkedIn outreach'}
                  </Link>
                )}
                <HistoryPopover entityType="account" entityId={account.id} scope="account" />
                {bubble && exportOn && (
                  <>
                    <button type="button" onClick={() => openExport('export')} className="inline-flex items-center gap-1.5 rounded-lg"><Download className="w-4 h-4" /> Export</button>
                    <button type="button" onClick={() => openExport('import')} className="inline-flex items-center gap-1.5 rounded-lg"><Upload className="w-4 h-4" /> Import</button>
                  </>
                )}
                <button
                  onClick={onClose}
                  className="bx-dark inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-surface border border-apple-gray-200 text-apple-gray-800 text-sm font-medium shadow-sm hover:border-apple-gray-300 hover:bg-apple-gray-50 transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" /> {bubble ? 'Notes' : 'Back to notes'}
                </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
                {linkedInEnabled && !noLinkedIn && (
                  <Link
                    to={`/accounts/${account.id}/linkedin`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-surface border border-apple-gray-200 text-apple-gray-800 text-sm font-medium shadow-sm hover:border-apple-gray-300 hover:bg-apple-gray-50 transition-colors"
                  >
                    <Linkedin className="w-4 h-4" /> {bubble ? 'LinkedIn' : 'LinkedIn outreach'}
                  </Link>
                )}
                <HistoryPopover entityType="account" entityId={account.id} scope="account" />
                {bubble && exportOn && (
                  <>
                    <button type="button" onClick={() => openExport('export')} className="inline-flex items-center gap-1.5 rounded-lg"><Download className="w-4 h-4" /> Export</button>
                    <button type="button" onClick={() => openExport('import')} className="inline-flex items-center gap-1.5 rounded-lg"><Upload className="w-4 h-4" /> Import</button>
                  </>
                )}
                <Link
                  to={`/?account=${account.id}`}
                  className="bx-dark inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors"
                >
                  {bubble ? <><ArrowLeft className="w-4 h-4" /> Notes</> : <>Open notes <ArrowUpRight className="w-4 h-4" /></>}
                </Link>
                </div>
              )}
            </div>

            {health && !personal && (
              <div className="mt-4">
                <button type="button" className={`bx-hpill ${healthClass(health)}`} title={`${healthTooltip(health)} (click to adjust)`} aria-label="Health settings"
                  onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setHealthTarget({ id: accountId, name: maskNames ? 'Account' : account.name, health, x: r.left, y: r.bottom + 6 }); }}>
                  Health: {HEALTH_LABEL[health.level]}{healthBadge(health) === 'snoozed' ? ' \u{1F319}' : healthBadge(health) === 'pinned' ? ' \u{1F4CC}' : ''} · adjust
                </button>
                {healthTarget && <HealthPopover target={healthTarget} onClose={() => setHealthTarget(null)} onChanged={(_id, nh) => setHealth(nh)} />}
              </div>
            )}

            {bubble ? (
              // At a glance: key facts of the customer in one strip (each one jumps to its card)
              <div className="bx-stats bx-strip mt-5 grid gap-3" style={{ gridTemplateColumns: `${personal ? 'repeat(auto-fit, minmax(150px, 1fr))' : `repeat(${bubbleColumns ? 6 : 3}, minmax(0, 1fr))`}` }}>
                <StatTile onClick={() => scrollToSection('notes')} icon={<FileText className="w-5 h-5" />} value={stats.notes} label="Notes"
                  sub={account.last_note_activity ? `Last ${new Date(account.last_note_activity).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : 'No note yet'} bx="bx-sky" />
                <StatTile onClick={() => scrollToSection('activities')} icon={<ListChecks className="w-5 h-5" />} value={stats.open} label="Open activities"
                  sub={stats.overdue > 0 ? `${stats.overdue} overdue` : 'None overdue'} bx={stats.overdue > 0 ? 'bx-peach' : 'bx-butter'} />
                {!noOpps && <StatTile onClick={() => scrollToSection('opportunities')} icon={<Target className="w-5 h-5" />} value={formatCompactTotals(stats.pipeline.open.amount)} label="Open pipeline"
                  sub={`${stats.pipeline.open.count} ${stats.pipeline.open.count === 1 ? 'opportunity' : 'opportunities'}`} bx="bx-mint" />}
                {!noOpps && <StatTile onClick={() => scrollToSection('opportunities')} icon={<AlertTriangle className="w-5 h-5" />} value={stats.stale} label="Stale opportunities"
                  sub={stats.stale > 0 ? `Not checked in ${staleDays}+ days` : 'All checked'} bx={stats.stale > 0 ? 'bx-butter' : 'bx-white'} />}
                {!noTeam && <StatTile onClick={() => scrollToSection('team')} icon={<Users className="w-5 h-5" />} value={team.length} label="Team"
                  sub={`+ ${contacts.length} ${contacts.length === 1 ? 'contact' : 'contacts'}`} bx="bx-lilac" />}
                {!noLinks && <StatTile onClick={() => scrollToSection('links')} icon={<Link2 className="w-5 h-5" />} value={stats.otherLinks} label="Links"
                  sub={`${images.length} ${images.length === 1 ? 'file' : 'files'}`} bx="bx-white" />}
              </div>
            ) : (
            <div className="bx-stats mt-5 grid gap-3" style={{ gridTemplateColumns: `repeat(${statColumns}, minmax(0, 1fr))` }}>
              <StatTile onClick={() => scrollToSection('notes')} icon={<FileText className="w-5 h-5" />} value={stats.notes} label="Notes" bx="bx-sky" />
              <StatTile onClick={() => scrollToSection('activities')} icon={<ListChecks className="w-5 h-5" />} value={stats.open} label="Open activities" bx="bx-butter" />
              <StatTile onClick={() => scrollToSection('activities')} icon={<AlertTriangle className="w-5 h-5" />} value={stats.overdue} label="Overdue" bx="bx-peach" tone={stats.overdue > 0 ? 'warn' : undefined} />
              {!noTeam && <StatTile onClick={() => scrollToSection('team')} icon={<Users className="w-5 h-5" />} value={team.length} label="Team members" bx="bx-lilac" />}
              {!noCustomers && <StatTile onClick={() => scrollToSection('customers')} icon={<Contact className="w-5 h-5" />} value={contacts.length} label="Customer contacts" bx="bx-mint" />}
              {!noAllLinks && <StatTile onClick={() => scrollToSection('links')} icon={<Link2 className="w-5 h-5" />} value={stats.links} label="Links & OI" bx="bx-white" />}
            </div>
            )}
          </div>
        </section>

        {/* What is going on and questions about the account (personal sources), first so it is seen */}
        {bubble && intelligenceOn ? <section className="bx-intelzone" aria-label="Intelligence">{overviewCard}</section> : overviewCard}
        {bubble && <h2 className="bx-profileh">Customer profile<small>Everything about the customer in one place</small></h2>}

        {bubble ? (
          // Two balanced stacks (7 + 5 of 12 columns, like the mockup board) when wide enough, one stack otherwise.
          // No cell spans rows, so there are no holes; the other columns end at about the same height.
          bubbleColumns ? (
            <>
              <div className="bx-board">
                <div className="bx-b6 bx-stack">{teamCard}{activitiesCard}{notesCard}{timelineCard}{otherLinksCard}</div>
                <div className="bx-b6 bx-stack">
                  {customersCard}{opportunitiesCard}
                  <ImagesCard images={images} onChanged={loadImages} onError={onError} />
                  {detailsCard}{wikiCard}
                </div>
              </div>
              <div className="bx-board"><div className="bx-b12">{exportImportCard}</div></div>
            </>
          ) : (
            <div className="bx-stack">
              {teamCard}{customersCard}{activitiesCard}{opportunitiesCard}{otherLinksCard}
              <ImagesCard images={images} onChanged={loadImages} onError={onError} />
              {notesCard}{timelineCard}{detailsCard}{wikiCard}{exportImportCard}
            </div>
          )
        ) : (<>

        {twoColumns ? (
          <div className="grid grid-cols-2 gap-5 items-start">
            <div className="space-y-5 min-w-0">{teamCard}{customersCard}{wikiCard}{detailsCard}{exportImportCard}</div>
            <div className="space-y-5 min-w-0">{activitiesCard}{notesCard}{timelineCard}{linksCard}</div>
          </div>
        ) : (
          <div className="space-y-5">{teamCard}{customersCard}{wikiCard}{activitiesCard}{notesCard}{timelineCard}{linksCard}{detailsCard}{exportImportCard}</div>
        )}

        <ImagesCard images={images} onChanged={loadImages} onError={onError} />
        </>)}
      </main>
    </div>
  );
}
