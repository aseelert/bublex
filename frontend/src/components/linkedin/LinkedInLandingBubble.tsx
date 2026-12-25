/**
 * LinkedInLandingBubble
 * =====================
 *
 * Bubble version of /linkedin: every account as a card with its LinkedIn numbers
 * (contacts, sent, replied, last outreach). Search, team member, with / without contacts and sort on top;
 * the team member and the filter are remembered. "Your turn" on top lists the people to write to next. An empty
 * state explains how to start.
 */
import { useIsActiveTab } from '../../contexts/PageTabsContext';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, ArrowRight, ArrowUpRight, Send, MessageCircleReply, Users, Linkedin } from 'lucide-react';
import { getAccounts } from '../../services/api';
import { apiClient } from '../../services/api/client';
import type { LinkedInContact, LinkedInOutreach } from '../../services/api/linkedin.api';
import type { Account } from '../../types';
import { getAccountBrand } from '../../utils/account';
import { isDarkMode, pastelAvatar } from '../../utils/bubbleAvatar';
import AiBubbles from '../common/AiBubbles';
import NoAccountYet from '../common/NoAccountYet';
import { useHidePersonalAccounts } from '../../utils/account/personalAccounts';
import TopNav from '../common/TopNav';
import { useAccountNameClass } from './useMaskAccountNames';
import {
  ACCOUNT_SHOWS, ACCOUNT_SORTS, computeAccountStats, dueContacts, filterAccounts, fmtDate, followUpText, initials, sortAccounts, teamPeople,
  type AccountShow, type AccountSort,
} from './linkedinLogic';
import BxSelect from '../common/BxSelect';
import { appStorage } from '../../utils/storage';

const LS_SORT = 'linkedinLandingSort';
const LS_PERSON = 'bublex.linkedin.landingPerson';
const LS_SHOW = 'bublex.linkedin.landingShow';
/** People shown under "Your turn" before "Show all". */
const DUE_FIRST = 6;

export default function LinkedInLandingBubble() {
  const hidePersonal = useHidePersonalAccounts();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [contacts, setContacts] = useState<LinkedInContact[]>([]);
  const [outreaches, setOutreaches] = useState<LinkedInOutreach[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const nameCls = useAccountNameClass();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<AccountSort>(() => {
    const v = appStorage.getItem(LS_SORT);
    return v === 'contacts' || v === 'notstarted' ? v : 'recent';
  });

  const shown = useIsActiveTab();
  useEffect(() => {
    if (!shown) return; // the page stays open behind others: load again when it comes back
    let cancelled = false;
    getAccounts()
      .then(list => { if (!cancelled) { setAccounts(list); setError(null); } })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load accounts'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    // Numbers for the cards; the landing page still works without them.
    Promise.all([apiClient.get('/linkedin/contacts'), apiClient.get('/linkedin/outreaches')])
      .then(([c, o]) => { if (!cancelled) { setContacts(c.data); setOutreaches(o.data); } })
      .catch(e => console.error('Failed to load LinkedIn numbers', e));
    return () => { cancelled = true; };
  }, [shown, hidePersonal]);

  const changeSort = (s: AccountSort) => { setSort(s); appStorage.setItem(LS_SORT, s); };
  const [personId, setPersonId] = useState<number | null>(() => {
    const v = Number(appStorage.getItem(LS_PERSON));
    return Number.isFinite(v) && v > 0 ? v : null;
  });
  const [show, setShow] = useState<AccountShow>(() => {
    const v = appStorage.getItem(LS_SHOW);
    return v === 'active' || v === 'empty' ? v : 'all';
  });
  const changePerson = (id: number | null) => { setPersonId(id); if (id) appStorage.setItem(LS_PERSON, String(id)); else appStorage.removeItem(LS_PERSON); };
  const changeShow = (v: AccountShow) => { setShow(v); appStorage.setItem(LS_SHOW, v); };
  const people = useMemo(() => teamPeople(accounts), [accounts]);
  // A remembered person who is no longer in any team falls back to everyone.
  const activePerson = personId != null && people.some(p => p.id === personId) ? personId : null;

  const cards = useMemo(() => {
    const q = query.trim().toLowerCase();
    const items = accounts
      .filter(a => !q || a.name.toLowerCase().includes(q))
      .map(a => ({
        account: a,
        name: a.name,
        personIds: (a.assigned_persons ?? []).map(p => p.id),
        stats: computeAccountStats(a.id, contacts, outreaches),
      }));
    return sortAccounts(filterAccounts(items, activePerson, show), sort);
  }, [accounts, contacts, outreaches, query, sort, activePerson, show]);

  // The people to write to next, on the accounts of the chosen team member
  const [allDue, setAllDue] = useState(false);
  const due = useMemo(() => {
    const names = new Map(accounts
      .filter(a => activePerson == null || (a.assigned_persons ?? []).some(p => p.id === activePerson))
      .map(a => [a.id, a.name]));
    return dueContacts(contacts).filter(c => names.has(c.account_id)).map(c => ({ contact: c, accountName: names.get(c.account_id) ?? '' }));
  }, [accounts, contacts, activePerson]);

  const totals = useMemo(() => ({
    contacts: contacts.length,
    sent: contacts.filter(c => !!c.status).length,
    replied: contacts.filter(c => c.status === 'responded').length,
  }), [contacts]);
  const nothingYet = !loading && !error && contacts.length === 0;

  return (
    <div className="bx-lx bx-lx-landing h-screen flex flex-col">
      <TopNav />
      <div className="bx-lx-scroll flex-1 overflow-y-auto">
        <div className="bx-lx-wrap">
          <header className="bx-lx-landhead">
            <div>
              <h1>LinkedIn outreach</h1>
              <p>Choose an account to draft messages and keep track of who you contacted and who replied.</p>
            </div>
            {!nothingYet && !loading && (
              <div className="bx-lx-totals" aria-label="Totals">
                <span><b>{totals.contacts}</b> contacts</span>
                <span><b>{totals.sent}</b> sent</span>
                <span><b>{totals.replied}</b> replied</span>
              </div>
            )}
          </header>

          <div className="bx-lx-tools">
            <label className="bx-lx-search">
              <Search className="w-4 h-4" />
              <input
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search accounts"
                aria-label="Search accounts"
              />
            </label>
            {people.length > 0 && (
              <label className="bx-lx-person" title="Only accounts where this person is in the team (remembered)">
                <Users className="w-4 h-4" aria-hidden="true" />
                <BxSelect value={activePerson ?? ''} onChange={e => changePerson(e.target.value ? Number(e.target.value) : null)} aria-label="Team member">
                  <option value="">Everyone's accounts</option>
                  {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </BxSelect>
              </label>
            )}
            <div className="bx-lx-seg" role="group" aria-label="Show accounts">
              {ACCOUNT_SHOWS.map(v => (
                <button key={v.id} type="button" aria-pressed={show === v.id} className={show === v.id ? 'is-on' : ''} onClick={() => changeShow(v.id)}>
                  {v.label}
                </button>
              ))}
            </div>
            <div className="bx-lx-seg" role="group" aria-label="Sort accounts">
              {ACCOUNT_SORTS.map(s => (
                <button key={s.id} type="button" aria-pressed={sort === s.id} className={sort === s.id ? 'is-on' : ''} onClick={() => changeSort(s.id)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {nothingYet && (
            <section className="bx-lx-howto" aria-label="How to start">
              <div className="bx-lx-howto-ic"><Linkedin className="w-6 h-6" /></div>
              <div>
                <h2>Start your first LinkedIn outreach</h2>
                <ol>
                  <li><b>Pick an account</b> below.</li>
                  <li><b>Add the people</b> you want to reach, with title and profile link.</li>
                  <li><b>Generate a message</b> with your prompt and templates, copy it into LinkedIn and save it as sent.</li>
                </ol>
                <p>Bublex never connects to LinkedIn; it only stores what you paste.</p>
              </div>
            </section>
          )}

          {due.length > 0 && (
            <section className="bx-lx-due" aria-label="Your turn" data-testid="linkedin-due">
              <h2>Your turn <span className="bx-lx-count">{due.length}</span></h2>
              <ul>
                {(allDue ? due : due.slice(0, DUE_FIRST)).map(({ contact: c, accountName }) => (
                  <li key={c.id}>
                    <Link to={`/accounts/${c.account_id}/linkedin`} state={{ contactId: c.id }} className="bx-lx-due-row">
                      <span className="bx-lx-av" style={pastelAvatar(c.name, isDarkMode())}>{initials(c.name)}</span>
                      <span className="bx-lx-row-t">
                        <b>{c.name}</b>
                        <small><span className={nameCls}>{accountName}</span>{c.title ? ` · ${c.title}` : ''}</small>
                        <span className={`bx-lx-due-why is-${c.follow_up.reason}`}>{followUpText(c.follow_up)}</span>
                      </span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
              {due.length > DUE_FIRST && (
                <button type="button" className="bx-lx-link" onClick={() => setAllDue(v => !v)} aria-expanded={allDue}>
                  {allDue ? 'Show fewer' : `Show all ${due.length}`}
                </button>
              )}
            </section>
          )}

          {loading && <AiBubbles variant="field" label="Loading accounts" />}
          {error && <p className="bx-lx-note is-error">{error}</p>}
          {!loading && !error && cards.length === 0 && (
            accounts.length === 0 ? <NoAccountYet /> : <p className="bx-lx-note">No accounts match your search and filters.</p>
          )}

          <ul className="bx-lx-cards">
            {cards.map(({ account, stats }) => {
              const brand = getAccountBrand(account);
              const started = stats.sent > 0;
              return (
                <li key={account.id}>
                  <Link to={`/accounts/${account.id}/linkedin`} className="bx-lx-card" aria-label="Open LinkedIn outreach for this account">
                    <div className="bx-lx-card-top">
                      <span className="bx-lx-acc-ic" style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}26` : undefined }}>
                        <brand.Icon className="w-5 h-5" style={{ color: brand.iconColor || brand.bgColor || undefined }} />
                      </span>
                      <div className="min-w-0">
                        <strong className={nameCls}>{account.name}</strong>
                        <small>{stats.lastOutreach ? `Last outreach ${fmtDate(stats.lastOutreach)}` : started ? 'Contacted' : stats.contacts > 0 ? 'Not started yet' : 'No contacts yet'}</small>
                      </div>
                      <span className="bx-lx-open">Open <ArrowUpRight className="w-3.5 h-3.5" /></span>
                    </div>
                    <div className="bx-lx-tiles">
                      <span className="bx-lx-tile is-sky"><Users className="w-3.5 h-3.5" /><b>{stats.contacts}</b><i>{stats.contacts === 1 ? 'contact' : 'contacts'}</i></span>
                      <span className="bx-lx-tile is-mint"><Send className="w-3.5 h-3.5" /><b>{stats.sent}</b><i>sent</i></span>
                      <span className="bx-lx-tile is-lilac"><MessageCircleReply className="w-3.5 h-3.5" /><b>{stats.replied}</b><i>replied</i></span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
