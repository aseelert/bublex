import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useAgentDataChanged } from '../../utils/agent/dataChanged';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Archive, ArchiveRestore, ArrowLeft, CalendarCheck, ChevronRight, ExternalLink, FileText, Lock, Save, Check, Target } from 'lucide-react';
import {
  archiveOpportunity,
  deleteOpportunity,
  getNote,
  getOpportunity,
  unarchiveOpportunity,
  updateOpportunity,
  type Opportunity,
} from '../../services/api';
import type { OpportunityOutcome, OpportunityStage } from '../../types';
import { DEFAULT_CURRENCY, OUTCOMES, STAGES, daysSince, formatMoney, statusLabel, todayIso } from '../../utils/opportunity/pipeline';
import { useLayoutContext } from '../../contexts/LayoutContext';
import type { Note } from '../../types';
import TopNav from '../common/TopNav';
import { showToast } from '../common/Toast';
import { Card, ConfirmRemove, buttonGhost, buttonPrimary, inputClass } from '../account-page/ui';
import { StatusPill } from './StatusPill';
import BxSelect from '../common/BxSelect';
import HistoryPopover from '../common/HistoryPopover';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';

interface Draft {
  title: string;
  link: string;
  stage: OpportunityStage | '';
  outcome: OpportunityOutcome | '';
  amount: string;
  currency: string;
  last_checked: string;
}

const toDraft = (o: Opportunity): Draft => ({
  title: o.title,
  link: o.link,
  stage: o.stage ?? '',
  outcome: o.outcome ?? '',
  amount: o.amount != null ? String(o.amount) : '',
  currency: o.currency ?? '',
  last_checked: o.last_checked ?? '',
});

const labelClass = 'block text-xs font-medium text-apple-gray-600 mb-1';

interface OpportunityPageProps {
  /** Rendered inside the workspace next to the notes (no top bar, no breadcrumb). */
  embedded?: boolean;
  opportunityId?: number;
  /** Embedded: leave the opportunity and return to the account page. */
  onClose?: () => void;
  /** Embedded: text of the back button (default: Back to <account>). */
  backLabel?: string;
}

/** Detail page for one opportunity: the Salesforce link plus the optional pipeline details. */
export default function OpportunityPage({ embedded = false, opportunityId, onClose, backLabel }: OpportunityPageProps = {}) {
  const { id: routeId = '' } = useParams<{ id: string }>();
  const id = opportunityId ?? Number(routeId);
  const navigate = useNavigate();
  const [opp, setOpp] = useState<Opportunity | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const bubble = useLayoutContext().layout === 'bubble';
  const [oppNotes, setOppNotes] = useState<Note[]>([]);
  const noteKey = (opp?.note_ids ?? []).join(',');
  useEffect(() => {
    if (!bubble || !noteKey) { setOppNotes([]); return; }
    let cancelled = false;
    Promise.all(noteKey.split(',').slice(0, 20).map((nid) => getNote(Number(nid)).catch(() => null)))
      .then((list) => { if (!cancelled) setOppNotes(list.filter((n): n is Note => !!n)); });
    return () => { cancelled = true; };
  }, [bubble, noteKey]);

  const apply = useCallback((o: Opportunity) => {
    setOpp(o);
    setDraft(toDraft(o));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    if (!Number.isInteger(id)) { setLoadError(true); return; }
    getOpportunity(id)
      .then((o) => { if (!cancelled) apply(o); })
      .catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [id, apply, reload]);

  useAgentDataChanged(({ kinds, accountIds }) => {
    if (!kinds.includes('opportunity') || saving || (opp && accountIds.length && !accountIds.includes(opp.account_id))) return;
    if (!opp || JSON.stringify(draft) === JSON.stringify(toDraft(opp))) setReload((key) => key + 1);
  });

  const shell = (children: ReactNode, mainClass = 'max-w-3xl mx-auto px-6 py-6 space-y-5') => (
    <div className={embedded ? 'flex-1 min-w-0 min-h-0 h-full overflow-y-auto bg-apple-gray-50' : 'min-h-screen bg-apple-gray-50'}>
      {!embedded && <TopNav />}
      <main className={embedded ? 'max-w-3xl mx-auto px-5 py-5 space-y-5' : mainClass}>{children}</main>
    </div>
  );

  if (loadError) {
    return shell(
      <div className="py-10 text-center text-apple-gray-600">
        <p className="font-medium">This opportunity no longer exists.</p>
        {embedded && onClose ? (
          <button onClick={onClose} className="text-primary text-sm hover:underline">Back to account</button>
        ) : (
          <Link to="/" className="text-primary text-sm hover:underline">Back to accounts</Link>
        )}
      </div>
    );
  }
  if (!opp || !draft) {
    return shell(<p className="py-10 text-sm text-apple-gray-500">Loading…</p>);
  }

  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const amountValid = draft.amount === '' || (!Number.isNaN(Number(draft.amount)) && Number(draft.amount) >= 0);
  const linkValid = /^https?:\/\/\S+$/i.test(draft.link.trim());
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(opp));
  const canSave = dirty && draft.title.trim() !== '' && linkValid && amountValid && !saving;
  const age = daysSince(draft.last_checked || null);

  const save = async (override?: Partial<Draft>) => {
    const d = { ...draft, ...override };
    setSaving(true);
    try {
      // null clears a value; "outcome" is only meaningful for a closed stage
      const updated = await updateOpportunity(opp.id, {
        title: d.title.trim(),
        link: d.link.trim(),
        stage: d.stage || null,
        outcome: d.stage === 'closed' ? d.outcome || null : null,
        amount: d.amount === '' ? null : Number(d.amount),
        currency: d.amount === '' ? null : (d.currency.trim() || null),
        last_checked: d.last_checked || null,
      });
      apply(updated);
      showToast('Opportunity saved', 'success');
    } catch (error) {
      console.error('Could not save the opportunity', error);
      showToast('Could not save the opportunity', 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async () => {
    try {
      apply(opp.archived ? await unarchiveOpportunity(opp.id) : await archiveOpportunity(opp.id));
    } catch (error) {
      console.error('Could not archive the opportunity', error);
      showToast('Could not update the opportunity', 'error');
    }
  };

  const remove = async () => {
    try {
      await deleteOpportunity(opp.id);
      if (embedded && onClose) onClose();
      else navigate(`/accounts/${opp.account_id}`);
    } catch (error) {
      console.error('Could not remove the opportunity', error);
      showToast('Could not remove the opportunity', 'error');
    }
  };

  return shell(
    <>
        {embedded && onClose ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              onClick={onClose}
              className="inline-flex items-center gap-1.5 text-sm text-apple-gray-600 hover:text-primary"
            >
              <ArrowLeft className="w-4 h-4" /> {backLabel ?? <>Back to <span className={ACCOUNT_NAME_CLASS}>{opp.account_name}</span></>}
            </button>
            <Link to="/opportunities" className="inline-flex items-center gap-1.5 text-sm text-apple-gray-500 hover:text-primary">
              <Target className="w-4 h-4" /> All opportunities
            </Link>
          </div>
        ) : (
          <div className="opp-backrow">
            {bubble && (
              <Link to="/opportunities" className="opp-btn opp-back" aria-label="Back to the Opportunities page">
                <ArrowLeft className="w-4 h-4" /> Opportunities
              </Link>
            )}
            <nav className="flex items-center gap-1.5 text-sm text-apple-gray-500" aria-label="Breadcrumb">
              <Link to="/opportunities" className="hover:text-primary">Opportunities</Link>
              <ChevronRight className="w-3.5 h-3.5" />
              <Link to={`/accounts/${opp.account_id}`} className={`hover:text-primary ${ACCOUNT_NAME_CLASS}`}>{opp.account_name}</Link>
              <ChevronRight className="w-3.5 h-3.5" />
              <span className="text-apple-gray-800 font-medium truncate">{opp.title}</span>
            </nav>
          </div>
        )}

        <section className="bx-ophero bg-surface rounded-2xl border border-apple-gray-200 shadow-sm p-5">
          <div className="flex flex-wrap items-start gap-3">
            <div className="flex-1 min-w-[14rem]">
              <h1 className="text-2xl font-semibold text-apple-gray-900 break-words">{opp.title}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <StatusPill pipeline={opp} />
                {opp.amount != null && <span className="text-sm font-medium text-apple-gray-800">{formatMoney(opp.amount, opp.currency)}</span>}
                {opp.archived && <span className="text-xs text-apple-gray-500">Archived</span>}
              </div>
            </div>
            <HistoryPopover entityType="opportunity" entityId={opp.id} />
            <a href={opp.link} target="_blank" rel="noreferrer" className={buttonPrimary}>
              <ExternalLink className="w-4 h-4" /> {opp.is_salesforce ? 'Open in Salesforce' : 'Open link'}
            </a>
            {bubble && (
              <button type="button" onClick={() => save({ last_checked: todayIso() })} disabled={saving || draft.last_checked === todayIso()}
                title="Set last checked to today and save" className="bx-checked inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-60">
                <Check className="w-4 h-4" /> {draft.last_checked === todayIso() ? 'Checked today' : 'Mark checked today'}
              </button>
            )}
          </div>
        </section>

        <div className="bx-kpis" aria-label="Opportunity summary">
          <div className="bx-kpi bx-butter"><b>{statusLabel({ stage: draft.stage || null, outcome: draft.outcome || null }) || 'Not tracked'}</b><span>Stage</span></div>
          <div className="bx-kpi bx-mint"><b>{draft.amount !== '' && amountValid ? formatMoney(Number(draft.amount), draft.currency) : 'n/a'}</b><span>Amount</span></div>
          <div className="bx-kpi bx-sky"><b>{draft.last_checked || 'never'}</b><span>Last checked</span></div>
          <div className="bx-kpi bx-lilac"><b>{age === null ? 'n/a' : age === 0 ? 'today' : `${age} day${age === 1 ? '' : 's'}`}</b><span>Since last check</span></div>
        </div>

        <section className="bx-stagecard bx-acard" aria-label="Stage">
          <h2>Stage</h2>
          <div className="bx-stagepills" role="group" aria-label="Set the stage">
            {STAGES.map((st, i) => {
              const cur = STAGES.findIndex((x) => x.value === draft.stage);
              return (
                <button key={st.value} type="button" aria-pressed={draft.stage === st.value}
                  className={`bx-stagepill ${cur >= i ? 'is-done' : ''}`}
                  onClick={() => set({ stage: st.value, outcome: st.value === 'closed' ? draft.outcome : '' })}>
                  {st.label}
                </button>
              );
            })}
          </div>
        </section>

        {bubble && (
          <section className="bx-acard bx-oppnotes" aria-label="Notes that mention it">
            <header className="bx-acard-h flex items-center gap-2.5 px-5 py-3.5"><h2>Notes that mention it</h2><span>{opp.note_ids.length}</span></header>
            <div className="bx-acard-b">
              {oppNotes.length === 0 ? <p className="text-sm text-apple-gray-500">No note is linked to this opportunity yet.</p> : (
                <ul className="bx-oppnote-list">
                  {oppNotes.map((n) => (
                    <li key={n.id}>
                      <Link to={`/?account=${opp.account_id}&note=${n.id}`}>
                        <span className="bx-oppnote-ic">{n.is_sensitive ? <Lock className="w-4 h-4" /> : <FileText className="w-4 h-4" />}</span>
                        <span className="min-w-0"><b>{n.title}</b><small>{(n.created_at ?? '').slice(0, 10)}{n.is_sensitive ? ' · sensitive' : ''}</small></span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        <Card title="Details" icon={<FileText className="w-5 h-5" />}>
          <div className="space-y-4">
            <div>
              <label className={labelClass} htmlFor="opp-title">Title</label>
              <input id="opp-title" value={draft.title} onChange={(e) => set({ title: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className={labelClass} htmlFor="opp-link">Link</label>
              <input id="opp-link" value={draft.link} onChange={(e) => set({ link: e.target.value })} className={inputClass} />
              {!linkValid && <p className="mt-1 text-xs text-error">Enter a full http(s) link.</p>}
              {opp.sf_id && <p className="mt-1 text-xs text-apple-gray-500">Salesforce ID {opp.sf_id}</p>}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelClass} htmlFor="opp-stage">Stage</label>
                <BxSelect
                  id="opp-stage"
                  value={draft.stage}
                  onChange={(e) => {
                    const stage = e.target.value as OpportunityStage | '';
                    set({ stage, outcome: stage === 'closed' ? draft.outcome : '' });
                  }}
                  className={inputClass}
                >
                  <option value="">Not tracked</option>
                  {STAGES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </BxSelect>
              </div>
              {draft.stage === 'closed' && (
                <div>
                  <label className={labelClass} htmlFor="opp-outcome">Outcome</label>
                  <BxSelect id="opp-outcome" value={draft.outcome} onChange={(e) => set({ outcome: e.target.value as OpportunityOutcome | '' })} className={inputClass}>
                    <option value="">Not set</option>
                    {OUTCOMES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </BxSelect>
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
              <div>
                <label className={labelClass} htmlFor="opp-amount">Amount</label>
                <input id="opp-amount" inputMode="decimal" value={draft.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="e.g. 250000" className={inputClass} />
                {!amountValid && <p className="mt-1 text-xs text-error">Enter a number of 0 or more.</p>}
              </div>
              <div>
                <label className={labelClass} htmlFor="opp-currency">Currency</label>
                <input id="opp-currency" maxLength={3} value={draft.currency} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} placeholder={DEFAULT_CURRENCY} className={inputClass} />
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="opp-checked">Last checked in Salesforce</label>
              <div className="flex flex-wrap items-center gap-2">
                <input id="opp-checked" type="date" value={draft.last_checked} onChange={(e) => set({ last_checked: e.target.value })} className={`${inputClass} !w-auto`} />
                <button type="button" onClick={() => set({ last_checked: todayIso() })} className={buttonGhost}>
                  <CalendarCheck className="w-4 h-4" /> Today
                </button>
                {age !== null && <span className="text-xs text-apple-gray-500">{age === 0 ? 'today' : `${age} day${age === 1 ? '' : 's'} ago`}</span>}
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <button onClick={() => save()} disabled={!canSave} className={buttonPrimary}>
              <Save className="w-4 h-4" /> Save
            </button>
            <button onClick={() => setDraft(toDraft(opp))} disabled={!dirty || saving} className={buttonGhost}>Reset</button>
            <div className="ml-auto flex items-center gap-2">
              <button onClick={toggleArchive} className={buttonGhost}>
                {opp.archived ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
                {opp.archived ? 'Unarchive' : 'Archive'}
              </button>
              <ConfirmRemove label={`Remove ${opp.title}`} onConfirm={remove} />
            </div>
          </div>
        </Card>
    </>
  );
}
