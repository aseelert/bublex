import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAgentDataChanged } from '../../../utils/agent/dataChanged';
import { ArrowUpRight, Image as ImageIcon, Link2, ListChecks, Target, Users, X } from 'lucide-react';
import {
  getAccount,
  getAccounts,
  getActionItems,
  getAllImages,
  getCustomers,
  getPersons,
  getRoles,
  type ImageInfo,
} from '../../../services/api';
import type { Account, ActionItem, Customer, Person, Role } from '../../../types';
import ActivitiesCard from '../../account-page/ActivitiesCard';
import CustomersCard from '../../account-page/CustomersCard';
import ImagesCard from '../../account-page/ImagesCard';
import LinksCard from '../../account-page/LinksCard';
import TeamCard from '../../account-page/TeamCard';
import { showToast } from '../../common/Toast';
import { isClosed } from '../../activities/activityUtils';
import { floatingLayerOpen } from '../../../utils/floatingLayer';
import { ACCOUNT_SECTIONS, accountSectionCounts, type AccountSection } from '../../../utils/account/accountPanel';

const META: Record<AccountSection, { title: string; tone: string; Icon: typeof Users }> = {
  people: { title: 'People', tone: 'lilac', Icon: Users },
  opportunities: { title: 'Opportunities', tone: 'butter', Icon: Target },
  activities: { title: 'Activities', tone: 'mint', Icon: ListChecks },
  pictures: { title: 'Pictures', tone: 'sky', Icon: ImageIcon },
  links: { title: 'Links', tone: 'peach', Icon: Link2 },
};

interface Props {
  account: Account;
  section: AccountSection;
  /** An activity to open in its viewer right away (clicked in the Action items tile). */
  focusActivityId?: number | null;
  /** Called once the activity was opened, so clicking the same one again works. */
  onFocusHandled?: () => void;
  /** The open note: pictures are added to it, which is what ties them to the account. */
  note: { id: number; title: string } | null;
  onSectionChange: (section: AccountSection) => void;
  onClose: () => void;
  /** The account changed (people, links, ...): the workspace refreshes the notes list header and counts. */
  onAccountChange: (account: Account) => void;
  onOpenOpportunity?: (id: number) => void;
  /** The rare full view. */
  onOpenAccountPage: (block?: string) => void;
}

/**
 * Bubble: one section of the current account in the right-hand column of the note view (instead of the context
 * tiles). It reuses the account page cards, so adding, editing, completing and removing work exactly as there.
 */
export default function BubbleAccountPanel({ account, section, focusActivityId, onFocusHandled, note, onSectionChange, onClose, onAccountChange, onOpenOpportunity, onOpenAccountPage }: Props) {
  const accountId = account.id;
  const [items, setItems] = useState<ActionItem[] | null>(null);
  const [images, setImages] = useState<ImageInfo[] | null>(null);
  const [persons, setPersons] = useState<Person[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const peopleLoaded = useRef(false);
  const accountsLoaded = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const onError = useCallback((message: string) => showToast(message, 'error'), []);

  // Activities come in pages of 500 (the API maximum), like on the account page.
  const loadItems = useCallback(async () => {
    const all: ActionItem[] = [];
    for (let skip = 0; skip < 5000; skip += 500) {
      const page = await getActionItems({ account_id: accountId, order_by: 'due_date', limit: 500, skip, include_archived: true });
      all.push(...page);
      if (page.length < 500) break;
    }
    setItems(all);
  }, [accountId]);
  const loadImages = useCallback(async () => setImages(await getAllImages({ account_id: accountId })), [accountId]);
  const loadPeople = useCallback(async () => {
    const [p, c, r] = await Promise.all([getPersons(), getCustomers(), getRoles()]);
    setPersons(p); setCustomers(c); setRoles(r);
  }, []);
  const reloadAccount = useCallback(async () => onAccountChange(await getAccount(accountId)), [accountId, onAccountChange]);
  useAgentDataChanged((change) => {
    if (change.accountIds.length && !change.accountIds.includes(accountId)) return;
    if (change.kinds.includes('activity')) void loadItems().catch(() => {});
    if (peopleLoaded.current && change.kinds.some((kind) => kind === 'person' || kind === 'customer')) void loadPeople().catch(() => {});
  });

  // Counts for the switch: activities and pictures load once per account.
  useEffect(() => {
    setItems(null); setImages(null);
    peopleLoaded.current = false;
    let alive = true;
    loadItems().catch((e) => { if (alive) console.error('Could not load the activities', e); });
    loadImages().catch((e) => { if (alive) console.error('Could not load the pictures', e); });
    return () => { alive = false; };
  }, [loadItems, loadImages]);

  useEffect(() => {
    if (section === 'people' && !peopleLoaded.current) {
      peopleLoaded.current = true;
      loadPeople().catch((e) => { peopleLoaded.current = false; console.error('Could not load the people', e); });
    }
    if (section === 'activities' && !accountsLoaded.current) {
      accountsLoaded.current = true;
      getAccounts().then(setAccounts).catch(() => { accountsLoaded.current = false; });
    }
    bodyRef.current?.scrollTo({ top: 0 });
  }, [section]);

  useEffect(() => {
    if (focusActivityId != null && items !== null && section === 'activities') onFocusHandled?.();
  }, [focusActivityId, items, section, onFocusHandled]);

  // Esc closes the panel, unless something on top (a dialog, a menu) or a text field owns it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || floatingLayerOpen()) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"], .fixed.inset-0')) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      onClose();
    };
    // Capture phase: the shared Esc stack (hooks/useDialogClose) already marks Esc as handled when it reaches the bubble phase
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const openActivities = useMemo(() => (items ? items.filter((i) => !i.is_archived && !isClosed(i.status)).length : null), [items]);
  const counts = accountSectionCounts(account, { activities: openActivities, pictures: images ? images.length : null });
  const meta = META[section];
  const current = ACCOUNT_SECTIONS.find((s) => s.key === section)!;

  return (
    <aside className={`bx-apanel tone-${meta.tone} sec-${section}`} aria-label={`${meta.title} of this account`}>
      <header className="bxp-head">
        <span className="bxp-ic"><meta.Icon className="w-[18px] h-[18px]" /></span>
        <h3>{meta.title}</h3>
        {counts[section] !== null && <span className="bxp-count">{counts[section]}</span>}
        <button type="button" className="bxp-close" onClick={onClose} title="Back to the note context (Esc)" aria-label="Close the account panel"><X className="w-4 h-4" /></button>
      </header>
      <nav className="bxp-switch" aria-label="Account sections">
        {ACCOUNT_SECTIONS.filter(({ key }) => key === section || !(account.is_personal && (key === 'people' || key === 'opportunities' || key === 'links') && counts[key] === 0)).map(({ key, label }) => {
          const { Icon } = META[key];
          const n = counts[key];
          return (
            <button key={key} type="button" className={key === section ? 'is-on' : ''} aria-pressed={key === section}
              title={n !== null ? `${label} (${n})` : label} onClick={() => onSectionChange(key)}>
              <Icon className="w-4 h-4" />
              <span>{label}</span>
              {n !== null && n > 0 && <i>{n > 99 ? '99+' : n}</i>}
            </button>
          );
        })}
      </nav>
      <div className="bxp-body" ref={bodyRef}>
        {section === 'people' && (
          <>
            <TeamCard
              account={account}
              allPersons={persons}
              roles={roles}
              onAccountChange={onAccountChange}
              onReload={async () => { await Promise.all([reloadAccount(), getPersons().then(setPersons)]); }}
              onPersonsChanged={async () => setPersons(await getPersons())}
              onError={onError}
            />
            <CustomersCard
              account={account}
              allCustomers={customers}
              onAccountChange={onAccountChange}
              onCustomersChanged={async () => setCustomers(await getCustomers())}
              onReload={reloadAccount}
              onError={onError}
            />
          </>
        )}
        {section === 'opportunities' && (
          <LinksCard account={account} filter="opportunities" onAccountChange={onAccountChange} onError={onError} onOpenOpportunity={onOpenOpportunity} />
        )}
        {section === 'links' && <LinksCard account={account} filter="links" onAccountChange={onAccountChange} onError={onError} />}
        {section === 'activities' && (
          items === null ? <p className="bxp-loading">Loading activities…</p> : (
            <ActivitiesCard account={account} accounts={accounts} items={items} onChanged={async () => { await loadItems(); await reloadAccount(); }} onError={onError} inPanel openId={focusActivityId ?? null} />
          )
        )}
        {section === 'pictures' && (
          images === null ? <p className="bxp-loading">Loading pictures…</p> : (
            <ImagesCard images={images} onChanged={loadImages} onError={onError} upload={note ? { noteId: note.id, noteTitle: note.title } : undefined} />
          )
        )}
      </div>
      <footer className="bxp-foot">
        <button type="button" onClick={() => onOpenAccountPage(current.accountPageBlock)}>Open the account page <ArrowUpRight className="w-3.5 h-3.5" /></button>
      </footer>
    </aside>
  );
}
