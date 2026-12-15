/**
 * The extra views of the built-in Home cards (Today, Accounts, Recently active, Activities, Pipeline): tiles, gauge,
 * bars, donut, funnel and top lists on the chart primitives. The card frame, header and click-through stay in
 * BubbleHome; these only draw the body. Every item is a button or link that jumps to its target.
 */
import { Link } from 'react-router-dom';
import { Bars, DonutFmt, Funnel, Gauge, Tiles, type Datum } from './charts';
import { PersonalLock } from '../common/IncludePrivateChip';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import type { Opportunity } from '../../services/api/opportunities.api';
import type { Account } from '../../types';
import { HEALTH_LABEL, type AccountHealth, type HealthLevel } from '../../utils/account/accountHealth';
import { checkedShare, stageParts, topByAmount, topN } from '../../utils/home/builtinCardViews';
import { hottestOpportunities } from '../../utils/opportunity/hottest';
import { shortMoney } from '../../utils/home/cardViews';

const RED = '#E5536B'; const AMBER = '#F59E0B'; const GREEN = '#22A06B'; const BLUE = '#2B9BD8'; const VIOLET = '#6D5DF6'; const GREY = '#7A8699';
export const HEALTH_COLOR: Record<HealthLevel, string> = { good: GREEN, watch: AMBER, risk: RED, snoozed: GREY, no_data: '#A9B4C4' };

/* ---------- Today ---------- */

export function TodayChart({ view, overdue, dueSoon, quiet, share, go }: {
  view: 'tiles' | 'gauge' | 'bars'; overdue: number; dueSoon: number; quiet: number;
  share: { open: number; late: number; onTime: number }; go: () => void;
}) {
  const data: Datum[] = [
    { label: 'Overdue', value: overdue, color: RED, onClick: go },
    { label: 'Due this week', value: dueSoon, color: AMBER, onClick: go },
    { label: 'Quiet accounts', value: quiet, color: VIOLET, onClick: go },
  ];
  if (view === 'tiles') return <Tiles data={data} />;
  if (view === 'bars') return <Bars data={data} />;
  return (
    <div className="bh-gauge">
      <Gauge value={Math.round(share.onTime * 100)} max={100} format={(v) => `${v}%`} label="of open activities are on time" showShare={false} />
      <button type="button" className="bh-gauge-sub" onClick={go}>{share.open === 0 ? 'No open activities' : `${share.late} of ${share.open} open activities are late`}</button>
    </div>
  );
}

/* ---------- Accounts and Recently active ---------- */

type Avatar = (a: Account) => React.ReactNode;

export function AccountsChart({ view, accounts, health, nameOf, go }: {
  view: 'bars' | 'donut' | 'tiles'; accounts: Account[]; health: Record<string, AccountHealth>; nameOf: (a: Account) => string; go: () => void;
}) {
  const levelOf = (a: Account): HealthLevel => health[String(a.id)]?.level ?? 'no_data';
  if (view === 'bars') {
    const top = topN(accounts.filter((a) => (a.notes_count ?? 0) > 0), (a) => a.notes_count ?? 0, 10);
    if (top.length === 0) return <p className="bx-none">No accounts with notes yet.</p>;
    return <Bars data={top.map((a) => ({ label: nameOf(a), value: a.notes_count ?? 0, color: HEALTH_COLOR[levelOf(a)], sub: HEALTH_LABEL[levelOf(a)], onClick: () => go() }))} />;
  }
  const order: HealthLevel[] = ['risk', 'watch', 'good', 'snoozed', 'no_data'];
  const data: Datum[] = order
    .map((l) => ({ label: HEALTH_LABEL[l], value: accounts.filter((a) => levelOf(a) === l).length, color: HEALTH_COLOR[l], onClick: go }))
    .filter((d) => d.value > 0);
  if (data.length === 0) return <p className="bx-none">No accounts yet.</p>;
  if (view === 'donut') return <DonutFmt data={data} centerSub="accounts" />;
  return <Tiles data={data.map((d) => ({ ...d, sub: d.label === 'At risk' ? 'need a look' : undefined }))} />;
}

export function RecentChart({ view, rows, avatar, nameOf, lastNote, open }: {
  view: 'tiles' | 'bars'; rows: Account[]; avatar: Avatar; nameOf: (a: Account) => string; lastNote: (a: Account) => string; open: (a: Account) => void;
}) {
  if (rows.length === 0) return <p className="bx-none">No notes yet.</p>;
  if (view === 'bars') return <Bars data={rows.map((a) => ({ label: nameOf(a), value: a.notes_count ?? 0, color: VIOLET, sub: lastNote(a), onClick: () => open(a) }))} />;
  return (
    <div className="bh-atiles">
      {rows.map((a) => (
        <button key={a.id} type="button" onClick={() => open(a)} title={`${nameOf(a)}: ${a.notes_count ?? 0} notes, last note ${lastNote(a)}`}>
          {avatar(a)}
          <b>{a.notes_count ?? 0}</b>
          <span className={ACCOUNT_NAME_CLASS}>{nameOf(a)}</span>
          <small>{lastNote(a)}{(a.open_action_items_count ?? 0) > 0 ? ` · ${a.open_action_items_count} open` : ''}</small>
        </button>
      ))}
    </div>
  );
}

/* ---------- Activities ---------- */

export function ActivityStatusChart({ view, counts, go }: {
  view: 'bars' | 'donut' | 'tiles'; counts: { open: number; in_progress: number; completed: number; late: number }; go: () => void;
}) {
  const data: Datum[] = [
    { label: 'Open', value: counts.open, color: BLUE, sub: counts.late ? `${counts.late} late` : undefined, onClick: go },
    { label: 'In progress', value: counts.in_progress, color: AMBER, onClick: go },
    { label: 'Done', value: counts.completed, color: GREEN, onClick: go },
  ];
  if (data.every((d) => d.value === 0)) return <p className="bx-none">No activities yet.</p>;
  if (view === 'donut') return <DonutFmt data={data.filter((d) => d.value > 0)} centerSub="activities" />;
  if (view === 'bars') return <Bars data={data} />;
  return <Tiles data={data} />;
}

/* ---------- Pipeline ---------- */

export interface StageDef { id: string; label: string; color: string }

export function OppRows({ rows, stages, fmt, currency, isPersonal }: {
  rows: Opportunity[]; stages: StageDef[]; fmt: (v: number, cur: string) => string; currency: string; isPersonal: (accountId: number) => boolean;
}) {
  return (
    <>
      {rows.map((o) => {
        const st = stages.find((x) => x.id === o.stage);
        return (
          <Link key={o.id} to={`/accounts/${o.account_id}`} className="bx-hot-row" title={isPersonal(o.account_id) ? 'Private opportunity' : `${o.title} (${st?.label ?? o.stage})`} onClick={(e) => e.stopPropagation()}>
            <i style={{ background: st?.color }} aria-hidden="true" />
            {isPersonal(o.account_id)
              ? <span className="tx"><b className="private-row-title"><PersonalLock className="!ml-0" />Private opportunity</b><small>Personal account · {st?.label ?? o.stage}</small></span>
              : <span className="tx"><b>{o.title}</b><small><span className={ACCOUNT_NAME_CLASS}>{o.account_name}</span> · {st?.label ?? o.stage}</small></span>}
            {o.amount ? <span className="amt">{fmt(o.amount, o.currency ?? currency)}</span> : null}
          </Link>
        );
      })}
    </>
  );
}

export function PipelineBody({ view, open, count, target, hot, currency, staleDays, staleCount, fmt, stages, isPersonal, go }: {
  view: string; open: Opportunity[]; count: number; target: number; hot: boolean; currency: string; staleDays: number; staleCount: number;
  fmt: (v: number, cur: string) => string; stages: StageDef[]; isPersonal: (accountId: number) => boolean; go: (to: string) => void;
}) {
  if (open.length === 0) return <p className="bx-none">No open opportunities with a stage yet.</p>;
  const total = open.reduce((s, o) => s + (o.amount ?? 0), 0);
  const money = (v: number) => fmt(v, currency);
  const parts = stageParts(open).map((p) => ({ ...p, ...(stages.find((s) => s.id === p.id) ?? { label: p.id, color: GREY }) }));
  const toList = () => go('/opportunities');
  const stageData: Datum[] = parts.map((p) => ({ label: p.label, value: p.value, color: p.color, sub: `${p.count}`, onClick: toList }));
  const rowsProps = { stages, fmt, currency, isPersonal };
  const noun = open.length === 1 ? 'opportunity' : 'opportunities';

  if (view === 'gauge') {
    const { checked, total: n } = checkedShare(open, staleDays);
    return (
      <div className="bh-gauge">
        {target > 0
          ? <Gauge value={total} max={target} format={money} />
          : <Gauge value={checked} max={n} label={`checked in the last ${staleDays} days`} />}
        <button type="button" className="bh-gauge-sub" onClick={toList}>
          {target > 0 ? `${Math.round((total / target) * 100)}% of the ${money(target)} target · ${open.length} ${noun}, ${checked} checked` : `${money(total)} open in ${open.length} ${noun}. Set a target in the gear to compare.`}
        </button>
      </div>
    );
  }
  if (view === 'funnel') return <Funnel data={stageData.map((d) => ({ ...d, sub: undefined }))} format={money} minShare={46} />;
  if (view === 'bars') return <Bars data={stageData.map((d) => ({ ...d, sub: `${d.sub} ${d.sub === '1' ? 'opportunity' : 'opportunities'}` }))} format={money} />;
  if (view === 'donut') return <DonutFmt data={stageData} center={shortMoney(total)} centerSub={`${open.length} open`} format={money} />;
  if (view === 'tiles') return <Tiles data={stageData.map((d) => ({ ...d, sub: `${d.sub} ${d.sub === '1' ? 'opportunity' : 'opportunities'}` }))} format={money} />;
  if (view === 'top') {
    const rows = topByAmount(open, count);
    return (
      <div className="bx-hot bh-top">
        <div className="bx-hot-h">{Number.isFinite(count) && open.length > rows.length ? `Biggest ${rows.length} of ${open.length}` : 'Biggest first'}</div>
        <OppRows rows={rows} {...rowsProps} />
      </div>
    );
  }
  const rows = hottestOpportunities(open, count);
  return (
    <>
      <div className="bx-big">{money(total)}</div>
      <small className="bx-sub">open in {open.length} {noun}</small>
      <div className="bx-stagebar">{parts.map((p) => <i key={p.id} style={{ flex: p.value, background: p.color }} title={`${p.label}: ${money(p.value)}`} />)}</div>
      <div className="bx-stagekey">{parts.map((p) => <span key={p.id}><i style={{ background: p.color }} />{p.label}</span>)}</div>
      {hot && rows.length > 0 && (
        <div className="bx-hot">
          <div className="bx-hot-h">Hottest</div>
          <OppRows rows={rows} {...rowsProps} />
        </div>
      )}
      {staleCount > 0 && <p className="bx-sub">{staleCount} not checked for a while</p>}
    </>
  );
}
