/**
 * The newer Home dashboard cards (the first ones live in BubbleHome). Each reads its settings and filters from the
 * card; data comes from the page (activities, opportunities, accounts) or from the API (notes, statistics).
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CalendarClock, FileText, Trophy, TrendingDown, TrendingUp } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import { PersonalLock } from '../common/IncludePrivateChip';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../utils/account/accountMask';
import type { ActionItem, Note } from '../../types';
import type { Opportunity } from '../../services/api/opportunities.api';
import { Bars, Columns, Donut, Funnel, Gauge, Lines, PALETTE, SparkTiles, Sparkline, StackedColumns, Tiles, type Datum } from './charts';
import { checkedShare, dayStrip, dueBuckets, niceMax, parseTarget, weekBuckets } from '../../utils/home/cardViews';
import { TrendList } from '../statistics/insights/TrendList';
import { getRecentActivity, getStatisticsInsights, getStatisticsOverview, type InsightTrendRow, type StatisticsInsights } from '../../services/api/statistics.api';
import { getProductHeatmap, type ProductHeatmap } from '../../services/api/product-heatmap.api';
import { getGoals, type Goal } from '../../services/api/goals.api';
import { metaOf, type Card } from '../../utils/home/dashboard';

export interface WidgetCtx {
  items: ActionItem[];
  opps: Opportunity[];
  accountsCount: number;
  accountName: (id: number) => string;
  isPersonal: (id: number) => boolean;
  includePrivate: boolean;
  fmtDue: (d?: string | null) => string;
  pipelineTotal: string;
}

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
// "auto" (Fit the card): render enough rows to fill any card; the list scrolls inside if there are more
const num = (v: unknown, d: number) => { if (v === 'auto') return 60; const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
const titleOf = (card: Card) => str(card.settings.title) || metaOf(card.type).label;
const todayIso = () => new Date().toISOString().slice(0, 10);
const isOpen = (i: ActionItem) => i.status !== 'completed' && i.status !== 'cancelled' && !i.is_archived;

function Head({ card, count, to }: { card: Card; count?: number | string; to?: string }) {
  return (
    <div className="bx-card-h">
      <h3>{titleOf(card)}</h3>
      {count !== undefined && <span className="bx-count">{count}</span>}
      {to && <Link to={to} className="bx-pill bx-pill-ghost">Open <ArrowRight className="w-3.5 h-3.5" /></Link>}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="bx-none">{children}</p>;
}

/** One row of a list card: a tinted icon tile, the title, a quiet second line and an optional value on the right. */
function Row({ icon, tone = 'lilac', title, meta, value, onClick }: {
  icon: React.ReactNode; tone?: string; title: React.ReactNode; meta?: React.ReactNode; value?: React.ReactNode; onClick?: () => void;
}) {
  return (
    <li>
      <button type="button" className="dl-row" onClick={onClick}>
        <span className={`dl-ic t-${tone}`} aria-hidden="true">{icon}</span>
        <span className="dl-tx"><b>{title}</b>{meta && <small>{meta}</small>}</span>
        {value !== undefined && value !== null && value !== '' && <span className="dl-val">{value}</span>}
      </button>
    </li>
  );
}

/** Rows grouped under a small header per group (account, stage, ...), groups by size. */
function grouped<T>(rows: T[], key: (r: T) => string): Array<[string, T[]]> {
  const m = new Map<string, T[]>();
  rows.forEach((r) => { const k = key(r); m.set(k, [...(m.get(k) ?? []), r]); });
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}

function countBy<T>(rows: T[], key: (r: T) => string): Datum[] {
  return grouped(rows, key).map(([label, list], i) => ({ label, value: list.length, color: PALETTE[i % PALETTE.length] }));
}

/** Counts per account as chart data: masked names (screen sharing), a click opens the account. */
function byAccount<T>(rows: T[], id: (r: T) => number, name: (id: number) => string, masked: boolean, open: (id: number) => void, max = 7): Datum[] {
  const m = new Map<number, number>();
  rows.forEach((r) => m.set(id(r), (m.get(id(r)) ?? 0) + 1));
  return [...m.entries()].sort((a, b) => b[1] - a[1] || name(a[0]).localeCompare(name(b[0]))).slice(0, max)
    .map(([acc, value], i) => ({ label: maskAccountText(name(acc), masked), value, color: PALETTE[i % PALETTE.length], onClick: () => open(acc) }));
}

/** Overdue or due-soon activities, oldest first, filtered by account. */
export function ActivityListCard({ card, ctx, mode, bare = false }: { card: Card; ctx: WidgetCtx; mode: 'overdue' | 'upcoming' | 'open'; bare?: boolean }) {
  const navigate = useNavigate();
  const masked = useAccountMask();
  const account = str(card.settings.account);
  const limit = num(card.settings.limit, 10);
  const days = num(card.settings.days, 7);
  const today = todayIso();
  const until = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const rows = ctx.items
    .filter(isOpen)
    .filter((i) => !account || String(i.account_id) === account)
    .filter((i) => ctx.includePrivate || !ctx.isPersonal(i.account_id))
    .filter((i) => mode === 'open' || (i.due_date && (mode === 'overdue' ? i.due_date < today : i.due_date >= today && i.due_date <= until)))
    .sort((a, b) => String(a.due_date ?? '9999').localeCompare(String(b.due_date ?? '9999')));
  const view = str(card.settings.view, 'list');
  const row = (i: ActionItem) => (
    <Row key={i.id} tone={mode === 'overdue' ? 'rose' : 'butter'}
      icon={mode === 'overdue' ? <AlertTriangle /> : <CalendarClock />}
      title={ctx.isPersonal(i.account_id) ? <><PersonalLock className="!ml-0" />Private activity</> : i.title}
      meta={<span className={ACCOUNT_NAME_CLASS}>{ctx.accountName(i.account_id)}</span>}
      value={i.due_date ? <span className={mode === 'overdue' ? 'dl-pill is-bad' : 'dl-pill'}>{ctx.fmtDue(i.due_date)}</span> : undefined}
      onClick={() => navigate(`/activity?activity=${i.id}`)} />
  );
  const openAccount = (id: number) => navigate(`/?account=${id}`);
  const dated = rows.map((r) => r.due_date).filter((d): d is string => !!d);
  const stripDays = mode === 'upcoming' && days <= 7 ? 7 : 14;
  const bucketTone = mode === 'overdue' ? ['#E3A21A', '#D97757', '#E5536B'] : ['#E5536B', '#6D5DF6', '#2B9BD8', '#7A8699'];
  const list = rows.length === 0 ? <Empty>{mode === 'overdue' ? 'Nothing overdue. Well done.' : mode === 'open' ? 'No open activities.' : `Nothing due in the next ${days} days.`}</Empty>
    : view === 'bars' ? <Bars data={byAccount(rows, (i) => i.account_id, ctx.accountName, masked, openAccount, 12)} />
    : view === 'donut' ? <Donut data={byAccount(rows, (i) => i.account_id, ctx.accountName, masked, openAccount)} center={rows.length} centerSub={mode === 'overdue' ? 'overdue' : 'activities'} />
    : view === 'tiles' ? <Tiles data={dueBuckets(dated, mode, today).map((b, k) => ({ label: b.label, value: b.count, color: bucketTone[k], onClick: () => navigate('/activity') }))} />
    : view === 'timeline' ? (
      <>
        <StackedColumns data={dayStrip(dated, mode, today, stripDays).map((d) => ({
          label: d.label, muted: d.edge, onClick: () => navigate('/activity'),
          parts: [{ value: d.count, color: mode === 'overdue' ? '#E5536B' : '#6D5DF6', name: d.date ? ctx.fmtDue(d.date) : mode === 'overdue' ? 'Earlier' : 'Later' }],
        }))} />
        <p className="dc-note">{mode === 'overdue' ? `Last ${stripDays} days, oldest on the left` : `Next ${stripDays} days (day of the month)`}</p>
      </>
    )
    : view === 'grouped' ? (
      <div className="dl-groups">
        {grouped(rows.slice(0, limit * 3), (i) => ctx.accountName(i.account_id)).map(([g, list]) => (
          <section key={g}><h4><span className={ACCOUNT_NAME_CLASS}>{g}</span><em>{list.length}</em></h4><ul className="dl-list">{list.map(row)}</ul></section>
        ))}
      </div>
    ) : (
        <ul className="dl-list">
          {rows.slice(0, limit).map(row)}
          {rows.length > limit && <li className="dl-more">+{rows.length - limit} more on the board</li>}
        </ul>
      );
  if (bare) return list;
  return (
    <section className="bx-card dash-list-card">
      <Head card={card} count={rows.length} to="/activity" />
      {list}
    </section>
  );
}

/** The newest notes, by account and meeting type. */
export function RecentNotesCard({ card, ctx }: { card: Card; ctx: WidgetCtx }) {
  const navigate = useNavigate();
  const masked = useAccountMask();
  const account = str(card.settings.account);
  const meeting = str(card.settings.meeting, 'all');
  const limit = num(card.settings.limit, 10);
  const [notes, setNotes] = useState<Note[] | null>(null);
  useEffect(() => {
    let live = true;
    setNotes(null);
    getRecentActivity(account ? [Number(account)] : undefined, 'all', null, null, ctx.includePrivate)
      .then((r) => { if (live) setNotes([...r.this_week_notes, ...r.rest_notes]); })
      .catch(() => { if (live) setNotes([]); });
    return () => { live = false; };
  }, [account, ctx.includePrivate]);
  const view = str(card.settings.view, 'list');
  const all = (notes ?? [])
    .filter((n) => meeting === 'all' || n.meeting_type === meeting || (meeting === 'customer' && (n.meeting_type as string) === 'online'))
    .sort((a, b) => String(b.due_date ?? b.created_at).localeCompare(String(a.due_date ?? a.created_at)));
  const rows = all.slice(0, limit);
  const MEETING: Record<string, string> = { onsite: 'On-site', customer: 'Customer call', online: 'Customer call', partner: 'Partner', internal: 'Internal', email: 'E-mail', generic: 'Other' };
  const noteRow = (n: Note) => (
    <Row key={n.id} tone="sky" icon={<FileText />} title={n.title}
      meta={<><span className={ACCOUNT_NAME_CLASS}>{ctx.accountName(n.account_id)}</span>{MEETING[n.meeting_type] ? ` · ${MEETING[n.meeting_type]}` : ''}</>}
      value={<span className="dl-pill">{ctx.fmtDue((n.due_date ?? n.created_at)?.slice(0, 10))}</span>}
      onClick={() => navigate(`/?account=${n.account_id}&note=${n.id}`)} />
  );
  const openAccount = (id: number) => navigate(`/?account=${id}`);
  const weeks = weekBuckets(all.map((n) => String(n.due_date ?? n.created_at ?? '')), 8, todayIso());
  const types = countBy(all, (n) => MEETING[n.meeting_type] ?? 'Other');
  return (
    <section className="bx-card dash-list-card">
      <Head card={card} count={notes ? all.length : undefined} to="/" />
      {notes === null ? <AiBubbles variant="field" label="Loading notes" /> : rows.length === 0 ? <Empty>No notes match these filters.</Empty>
        : view === 'donut' ? <Donut data={byAccount(all, (n) => n.account_id, ctx.accountName, masked, openAccount)} center={all.length} centerSub="notes" />
        : view === 'bars' ? <Bars data={byAccount(all, (n) => n.account_id, ctx.accountName, masked, openAccount, 12)} />
        : view === 'tiles' ? <Tiles data={types.map((t) => ({ ...t, sub: `${Math.round((t.value / all.length) * 100)}% of the notes`, onClick: () => navigate('/') }))} />
        : view === 'columns' ? (
          <>
            <StackedColumns data={weeks.map((w) => ({ label: w.label.slice(0, 5), onClick: () => navigate('/'), parts: [{ value: w.count, color: PALETTE[4], name: `week of ${w.label}` }] }))} />
            <p className="dc-note">Notes per week, last 8 weeks (Monday)</p>
          </>
        )
        : view === 'grouped' ? (
          <div className="dl-groups">
            {grouped(rows, (n) => ctx.accountName(n.account_id)).map(([g, list]) => (
              <section key={g}><h4><span className={ACCOUNT_NAME_CLASS}>{g}</span><em>{list.length}</em></h4><ul className="dl-list">{list.map(noteRow)}</ul></section>
            ))}
          </div>
        ) : <ul className="dl-list">{rows.map(noteRow)}</ul>}
    </section>
  );
}

import { STAGE_ORDER } from '../../utils/opportunity/hottest';
import { stageLabel } from '../../utils/opportunity/pipeline';
const stageIdx = (s: unknown) => { const i = (STAGE_ORDER as readonly string[]).indexOf(String(s ?? '')); return i < 0 ? 99 : i; };

/** Open opportunities as a list. */
export function OpportunitiesCard({ card, ctx }: { card: Card; ctx: WidgetCtx }) {
  const navigate = useNavigate();
  const account = str(card.settings.account);
  const sort = str(card.settings.sort, 'amount');
  const limit = num(card.settings.limit, 10);
  const rows = ctx.opps
    .filter((o) => !o.archived && !o.outcome && o.stage && o.stage !== 'closed')
    .filter((o) => !account || String(o.account_id) === account)
    .filter((o) => ctx.includePrivate || !ctx.isPersonal(o.account_id))
    .sort((a, b) => sort === 'amount' ? (Number(b.amount) || 0) - (Number(a.amount) || 0)
      : sort === 'stale' ? String(a.last_checked ?? '').localeCompare(String(b.last_checked ?? ''))
        : stageIdx(b.stage) - stageIdx(a.stage));
  const view = str(card.settings.view, 'list');
  const stageName = (st: unknown) => stageLabel(String(st ?? '')) || 'No stage';
  const money = (v: number, cur?: string | null) => `${v >= 1000 ? `${Math.round(v / 1000).toLocaleString()}k` : v.toLocaleString()} ${cur ?? ''}`.trim();
  const oppRow = (o: Opportunity) => (
    <Row key={o.id} tone="butter" icon={<span className="dl-stage">{stageName(o.stage).slice(0, 1)}</span>}
      title={ctx.isPersonal(o.account_id) ? <><PersonalLock className="!ml-0" />Private opportunity</> : o.title}
      meta={<><span className={ACCOUNT_NAME_CLASS}>{ctx.accountName(o.account_id)}</span> · {stageName(o.stage)}{o.last_checked ? ` · checked ${ctx.fmtDue(o.last_checked)}` : ''}</>}
      value={o.amount ? <span className="dl-amt">{money(Number(o.amount), o.currency)}</span> : undefined}
      onClick={() => navigate(`/accounts/${o.account_id}`)} />
  );
  const byStage = grouped(rows, (o) => stageName(o.stage)).sort((a, b) => stageIdx(a[1][0]?.stage) - stageIdx(b[1][0]?.stage));
  const sum = (list: Opportunity[]) => list.reduce((n, o) => n + (Number(o.amount) || 0), 0);
  const cur = rows.find((o) => o.currency)?.currency;
  const toBoard = () => navigate('/opportunities');
  const CHECK_DAYS = 30;
  const share = checkedShare(rows.map((o) => o.last_checked), CHECK_DAYS, todayIso());
  return (
    <section className="bx-card dash-list-card">
      <Head card={card} count={rows.length} to="/opportunities" />
      {rows.length === 0 ? <Empty>No open opportunities{account ? ' for this account' : ''}.</Empty>
        : view === 'donut' ? <Donut data={byStage.map(([g, list], i) => ({ label: g, value: list.length, color: PALETTE[i % PALETTE.length], onClick: toBoard }))} centerSub="open" />
        : view === 'bars' ? <Bars data={byStage.map(([g, list], i) => ({ label: g, value: sum(list), sub: `${list.length} open`, color: PALETTE[i % PALETTE.length] }))} format={(v) => money(v, cur)} />
        : view === 'funnel' ? <Funnel data={byStage.map(([g, list], i) => ({ label: g, value: list.length, color: PALETTE[i % PALETTE.length], onClick: toBoard }))} />
        : view === 'tiles' ? <Tiles data={byStage.map(([g, list], i) => ({ label: g, value: list.length, sub: sum(list) ? money(sum(list), cur) : undefined, color: PALETTE[i % PALETTE.length], onClick: toBoard }))} />
        : view === 'gauge' ? (
          <>
            <Gauge value={share.checked} max={Math.max(1, share.total)} label={`checked in the last ${CHECK_DAYS} days`} />
            <p className="dc-note">{share.checked} of {share.total} open {share.total === 1 ? 'opportunity' : 'opportunities'} had a check lately{rows.length - share.checked > 0 ? `, ${rows.length - share.checked} did not` : ''}</p>
          </>
        )
        : view === 'grouped' ? (
          <div className="dl-groups">
            {byStage.map(([g, list]) => (
              <section key={g}><h4>{g}<em>{list.length}</em></h4><ul className="dl-list">{list.slice(0, limit).map(oppRow)}</ul></section>
            ))}
          </div>
        ) : <ul className="dl-list">{rows.slice(0, limit).map(oppRow)}</ul>}
    </section>
  );
}

/** Products your notes mention most. */
export function ProductsCard({ card, ctx }: { card: Card; ctx: WidgetCtx }) {
  const period = str(card.settings.period, '90');
  const limit = num(card.settings.limit, 10);
  const view = str(card.settings.view, 'bars');
  const competitors = card.settings.competitors !== false;
  const [data, setData] = useState<ProductHeatmap | null>(null);
  useEffect(() => {
    let live = true;
    setData(null);
    getProductHeatmap(period === 'all' ? null : Number(period), ctx.includePrivate).then((d) => { if (live) setData(d); }).catch(() => { if (live) setData({ products: [], accounts: [], cells: [], period: { days: null, from: null, to: '' } }); });
    return () => { live = false; };
  }, [period, ctx.includePrivate]);
  const navigate = useNavigate();
  const rows = (data?.products ?? []).filter((p) => competitors || !p.is_competitor).filter((p) => p.total_notes > 0)
    .sort((a, b) => b.total_notes - a.total_notes).slice(0, limit);
  const go = () => navigate('/statistics?tab=products');
  const accSub = (p: (typeof rows)[number]) => `${p.accounts} ${p.accounts === 1 ? 'account' : 'accounts'}${p.is_competitor ? ' · competitor' : ''}`;
  const colour = (p: (typeof rows)[number], i: number) => (p.is_competitor ? '#E5536B' : PALETTE[i % PALETTE.length]);
  return (
    <section className="bx-card dash-list-card">
      <Head card={card} to="/statistics?tab=products" />
      {!data ? <AiBubbles variant="field" label="Counting products" /> : rows.length === 0 ? <Empty>No product mentioned in this period.</Empty>
        : view === 'donut' ? <Donut data={rows.map((p, i) => ({ label: p.name, value: p.total_notes, color: PALETTE[i % PALETTE.length], onClick: go }))} centerSub="mentions" />
        : view === 'bars' ? <Bars data={rows.map((p, i) => ({ label: p.name, value: p.total_notes, sub: accSub(p), color: colour(p, i), onClick: go }))} />
        : view === 'tiles' ? <Tiles data={rows.map((p, i) => ({ label: p.name, value: p.total_notes, sub: accSub(p), color: colour(p, i), onClick: go }))} />
        : view === 'columns' ? (
          <>
            <StackedColumns rotate tall data={rows.map((p, i) => ({ label: p.name, onClick: go, parts: [{ value: p.total_notes, color: colour(p, i), name: 'notes' }] }))} />
            <p className="dc-note">Notes that mention each product</p>
          </>
        )
        : <ul className="dl-list">{rows.map((p) => <Row key={p.name} tone={p.is_competitor ? 'rose' : 'lilac'} icon={<span className="dl-stage">{p.name.slice(0, 1)}</span>} title={p.name} meta={accSub(p)} value={<span className="dl-amt">{p.total_notes}</span>} onClick={go} />)}</ul>}
    </section>
  );
}

/** Notes and activities per week: a small chart. */
export function NotesChartCard({ card, ctx }: { card: Card; ctx: WidgetCtx }) {
  const navigate = useNavigate();
  const weeks = num(card.settings.weeks, 12);
  const series = (Array.isArray(card.settings.series) ? card.settings.series : ['notes', 'created', 'completed']) as string[];
  const [data, setData] = useState<StatisticsInsights | null>(null);
  useEffect(() => {
    let live = true;
    setData(null);
    getStatisticsInsights(undefined, 'all', null, null, ctx.includePrivate, { weeks, sections: ['weekly'] })
      .then((d) => { if (live) setData(d); }).catch(() => { if (live) setData(null); });
    return () => { live = false; };
  }, [weeks, ctx.includePrivate]);
  const rows = (data?.weekly ?? []).slice(-weeks);
  const keys = [
    { k: 'notes', label: 'Notes', color: PALETTE[0], get: (r: typeof rows[number]) => r.notes },
    { k: 'created', label: 'Activities created', color: PALETTE[1], get: (r: typeof rows[number]) => r.activities_created },
    { k: 'completed', label: 'Activities done', color: PALETTE[2], get: (r: typeof rows[number]) => r.activities_completed },
  ].filter((s) => series.includes(s.k));
  const chart = str(card.settings.chart, 'area');
  const go = () => navigate('/statistics?tab=weekly');
  return (
    <section className="bx-card dash-chart-card">
      <Head card={card} to="/statistics?tab=weekly" />
      {!data ? <AiBubbles variant="field" label="Drawing the weeks" /> : rows.length === 0 ? <Empty>No weeks to show yet.</Empty> : keys.length === 0 ? <Empty>Pick what to show with the gear.</Empty> : (
        <>
          {chart === 'bars'
            ? <Columns labels={rows.map((r) => r.label)} series={keys.map((s) => ({ key: s.k, label: s.label, color: s.color, values: rows.map(s.get) }))} />
            : chart === 'stacked'
              ? <StackedColumns tall rotate={rows.length > 12} data={rows.map((r) => ({ label: r.label, onClick: go, parts: keys.map((s) => ({ value: s.get(r), color: s.color, name: s.label })) }))} />
              : chart === 'tiles'
                ? <SparkTiles data={keys.map((s) => {
                  const total = rows.reduce((n, r) => n + s.get(r), 0);
                  return { label: s.label, value: total, sub: `${(total / rows.length).toFixed(1).replace(/\.0$/, '')} per week`, color: s.color, spark: rows.map(s.get), onClick: go };
                })} />
                : <Lines labels={rows.map((r) => r.label)} area={chart === 'area'} series={keys.map((s) => ({ key: s.k, label: s.label, color: s.color, values: rows.map(s.get) }))} />}
          {chart !== 'tiles' && (
            <div className="dash-legend">
              {keys.map((s) => <span key={s.k}><i style={{ background: s.color }} />{s.label} <b>{rows.reduce((n, r) => n + s.get(r), 0)}</b></span>)}
              <span className="dash-legend-r">{rows[0]?.label} – {rows[rows.length - 1]?.label}</span>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Accounts, products or tags that moved most. */
export function TrendingCard({ card, ctx }: { card: Card; ctx: WidgetCtx }) {
  const navigate = useNavigate();
  const what = str(card.settings.what, 'accounts') as 'accounts' | 'products' | 'tags';
  const period = num(card.settings.period, 30);
  const [data, setData] = useState<StatisticsInsights | null>(null);
  useEffect(() => {
    let live = true;
    setData(null);
    getStatisticsInsights(undefined, 'all', null, null, ctx.includePrivate, { windowDays: period, sections: ['trending'] })
      .then((d) => { if (live) setData(d); }).catch(() => { if (live) setData(null); });
    return () => { live = false; };
  }, [period, ctx.includePrivate]);
  const rows: InsightTrendRow[] = (data?.trending?.[what] ?? []).slice(0, 8);
  const view = str(card.settings.view, 'trend');
  const open = (r: InsightTrendRow) => (r.account_id ? navigate(`/?account=${r.account_id}`) : navigate('/statistics?tab=trending'));
  const WHAT = { accounts: 'Accounts', products: 'Products', tags: 'Tags' };
  const delta = (r: InsightTrendRow) => `${r.delta > 0 ? '+' : ''}${r.delta}`;
  const tone = (r: InsightTrendRow) => (r.delta >= 0 ? PALETTE[2] : PALETTE[3]);
  if (data && view === 'trend') {
    // the same ranked list with state chips and small curves as Statistics → Trending
    return (
      <div className="dash-si">
        <TrendList title={str(card.settings.title) || `Trending ${WHAT[what].toLowerCase()}`} hint={`Last ${period} days against the ${period} days before.`}
          rows={rows} windowDays={period} accounts={what === 'accounts'} onOpen={open} empty={`Nothing moved in the last ${period} days.`} locked={what !== 'accounts'} />
      </div>
    );
  }
  return (
    <section className="bx-card dash-list-card">
      <Head card={card} to="/statistics?tab=trending" />
      {!data ? <AiBubbles variant="field" label="Finding what moved" /> : rows.length === 0 ? <Empty>Nothing moved in the last {period} days.</Empty>
        : view === 'tiles' ? <SparkTiles data={rows.map((r) => ({ label: r.name, value: r.recent, sub: `${delta(r)} vs before`, color: tone(r), spark: r.spark, onClick: () => open(r) }))} />
        : view === 'donut' ? <Donut data={rows.filter((r) => r.recent > 0).map((r, i) => ({ label: r.name, value: r.recent, color: PALETTE[i % PALETTE.length], onClick: () => open(r) }))} centerSub={`last ${period} d`} />
        : view === 'list' ? (
          <ul className="dl-list">
            {rows.map((r) => (
              <Row key={`${r.name}-${r.account_id ?? ''}`} tone={r.delta >= 0 ? 'lilac' : 'rose'} icon={r.delta >= 0 ? <TrendingUp /> : <TrendingDown />}
                title={what === 'accounts' ? <span className={ACCOUNT_NAME_CLASS}>{r.name}</span> : r.name}
                meta={`${r.recent} now · ${r.previous} before`}
                value={<><Sparkline values={r.spark} color={tone(r)} /><span className={r.delta < 0 ? 'dl-pill is-bad' : 'dl-pill'}>{delta(r)}</span></>}
                onClick={() => open(r)} />
            ))}
          </ul>
        )
        : <Bars data={rows.map((r) => ({ label: r.name, value: r.recent, sub: `${delta(r)} vs before`, color: tone(r), onClick: () => open(r) }))} />}
    </section>
  );
}

/** A row of numbers you choose. */
export function KpisCard({ card, ctx }: { card: Card; ctx: WidgetCtx }) {
  const navigate = useNavigate();
  const metrics = (Array.isArray(card.settings.metrics) ? card.settings.metrics : []) as string[];
  const view = str(card.settings.view, 'row');
  const gaugeKey = str(card.settings.gauge, 'notesWeek');
  const needWeek = metrics.includes('notesWeek') || (view === 'gauge' && gaugeKey === 'notesWeek');
  const [notesWeek, setNotesWeek] = useState<number | null>(null);
  useEffect(() => {
    if (!needWeek) return;
    getStatisticsOverview(undefined, 'all', null, null, ctx.includePrivate).then((o) => setNotesWeek(o.notes_current_week)).catch(() => setNotesWeek(null));
  }, [needWeek, ctx.includePrivate]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = todayIso();
  const weekEnd = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const open = ctx.items.filter(isOpen).filter((i) => ctx.includePrivate || !ctx.isPersonal(i.account_id));
  const overdue = open.filter((i) => i.due_date && i.due_date < today).length;
  const all: Record<string, { label: string; value: string | number; n?: number; to: string; tone?: string }> = {
    notesWeek: { label: 'notes this week', value: notesWeek ?? '…', n: notesWeek ?? undefined, to: '/statistics' },
    open: { label: 'open activities', value: open.length, n: open.length, to: '/activity' },
    overdue: { label: 'overdue', value: overdue, n: overdue, to: '/today', tone: 'bad' },
    dueWeek: { label: 'due this week', value: open.filter((i) => i.due_date && i.due_date >= today && i.due_date <= weekEnd).length, n: open.filter((i) => i.due_date && i.due_date >= today && i.due_date <= weekEnd).length, to: '/today' },
    pipeline: { label: 'open pipeline', value: ctx.pipelineTotal, to: '/opportunities' },
    accounts: { label: 'accounts', value: ctx.accountsCount, n: ctx.accountsCount, to: '/' },
  };
  const shown = metrics.filter((m) => all[m]);
  const colourOf = (m: string, k: number) => (all[m].tone === 'bad' ? '#E5536B' : PALETTE[k % PALETTE.length]);
  let body: React.ReactNode;
  if (view === 'gauge') {
    const g = all[gaugeKey] ?? all.notesWeek;
    const target = parseTarget(card.settings.target);
    if (g.n === undefined) body = <AiBubbles variant="field" label="Counting" />;
    else {
      const max = target ?? niceMax(g.n);
      body = (
        <div className="dc-kpis-gauge">
          <Gauge value={g.n} max={max} lowIsGood={g.tone === 'bad' || gaugeKey === 'overdue'} label={`${g.label} of ${target ? 'your target' : 'the scale'}`} />
          <p className="dc-note">{g.n} {g.label}{target ? `, target ${target}` : ', no target set (see the gear)'}</p>
        </div>
      );
    }
  } else if (shown.length === 0) body = <Empty>Pick the numbers with the gear.</Empty>;
  else if (view === 'tiles') body = <SparkTiles data={shown.map((m, k) => ({ label: all[m].label, value: all[m].value, color: colourOf(m, k), onClick: () => navigate(all[m].to) }))} />;
  else if (view === 'list') {
    body = <ul className="dc-kpis-list">{shown.map((m) => <li key={m}><Link to={all[m].to}><span>{all[m].label}</span><b className={all[m].tone === 'bad' ? 'is-bad' : undefined}>{all[m].value}</b></Link></li>)}</ul>;
  } else if (view === 'bars') {
    const numeric = shown.filter((m) => all[m].n !== undefined);
    body = numeric.length === 0 ? <Empty>These numbers cannot be shown as bars.</Empty>
      : <Bars data={numeric.map((m, k) => ({ label: all[m].label, value: all[m].n as number, color: colourOf(m, k), onClick: () => navigate(all[m].to) }))} />;
  } else {
    return (
      <section className="bx-card dash-kpis">
        {shown.length === 0 ? <Empty>Pick the numbers with the gear.</Empty> : shown.map((m) => (
          <Link key={m} to={all[m].to} className="dash-kpi">
            <b className={all[m].tone === 'bad' ? 'is-bad' : undefined}>{all[m].value}</b>
            <small>{all[m].label}</small>
          </Link>
        ))}
      </section>
    );
  }
  return <section className="bx-card dash-kpis is-view">{body}</section>;
}

const GOAL_STATUS: Record<string, { label: string; color: string }> = {
  active: { label: 'In progress', color: PALETTE[0] }, achieved: { label: 'Achieved', color: PALETTE[2] }, overachieved: { label: 'Overachieved', color: PALETTE[4] },
  not_achieved: { label: 'Not achieved', color: PALETTE[3] }, dropped: { label: 'Dropped', color: PALETTE[6] },
};

/** This year's goals. */
export function GoalsCard({ card }: { card: Card }) {
  const navigate = useNavigate();
  const [data, setData] = useState<{ goals: Goal[]; review: number } | null>(null);
  useEffect(() => {
    getGoals({ year: new Date().getFullYear() }).then((r) => setData({ goals: r.goals, review: r.suggestion_count })).catch(() => setData({ goals: [], review: 0 }));
  }, []);
  const total = useMemo(() => (data?.goals ?? []).reduce((n, g) => n + g.achievement_count, 0), [data]);
  const view = str(card.settings.view, 'list');
  const goals = data?.goals ?? [];
  const go = () => navigate('/goals');
  const counted = goals.filter((g) => g.status !== 'dropped');
  const reached = counted.filter((g) => g.status === 'achieved' || g.status === 'overachieved').length;
  const byStatus = Object.entries(GOAL_STATUS).map(([k, v]) => ({ label: v.label, value: goals.filter((g) => g.status === k).length, color: v.color, onClick: go })).filter((d) => d.value > 0);
  return (
    <section className="bx-card dash-list-card" data-testid="home-goals">
      <Head card={card} to="/goals" />
      {!data ? <AiBubbles variant="field" label="Loading goals" /> : goals.length === 0 ? <Empty>No goals for this year yet.</Empty>
        : view === 'gauge' ? (
          <>
            <Gauge value={reached} max={Math.max(1, counted.length)} label="of this year's goals reached" />
            <p className="dc-note">{reached} of {counted.length} {counted.length === 1 ? 'goal' : 'goals'} achieved{data.review > 0 ? ` · ${data.review} to review` : ''}</p>
          </>
        )
        : view === 'donut' ? <Donut data={byStatus} centerSub="goals" />
        : view === 'tiles' ? (
          <Tiles data={[
            { label: 'achievements', value: total, color: PALETTE[2], onClick: go },
            { label: goals.length === 1 ? 'goal' : 'goals', value: goals.length, color: PALETTE[0], onClick: go },
            { label: 'reached', value: reached, color: PALETTE[4], onClick: go },
            ...(data.review > 0 ? [{ label: 'to review', value: data.review, color: PALETTE[1], onClick: go }] : []),
          ]} />
        )
        : view === 'bars' ? <Bars data={goals.map((g, i) => ({ label: g.title, value: g.achievement_count, color: PALETTE[i % PALETTE.length], onClick: go }))} />
        : (
          <>
            <div className="bx-big">{total}</div>
            <small className="bx-sub">achievements in {goals.length} {goals.length === 1 ? 'goal' : 'goals'}{data.review > 0 ? ` · ${data.review} to review` : ''}</small>
            <ul className="bx-goal-list">
              {goals.map((g) => <li key={g.id}><Trophy aria-hidden="true" /><span>{g.title}</span><b>{g.achievement_count}</b></li>)}
            </ul>
          </>
        )}
    </section>
  );
}
