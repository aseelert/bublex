/**
 * Week in review: "where did my time go" card at the top of the Manager report.
 * Data: GET /api/review/week (backend/app/api/week_review.py). Pure helpers: utils/weekReview.
 */
import AiModelPill from '../common/AiModelPill';
import AiBubbles from '../common/AiBubbles';
import IncludePrivateChip from '../common/IncludePrivateChip';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, FileText, Sparkles } from 'lucide-react';
import { weekReviewApi, type WeekReview } from '../../services/api/week-review.api';
import { localDate } from '../../utils/localDate';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import {
  KEY_NUMBERS, accountSegments, deltaText, deltaTone, germanDate, meetingSegments, shiftWeeks, weekReviewText, type Segment,
} from '../../utils/weekReview/weekReview';
import { getString, setString } from '../../utils/storage';

const PALETTE = ['var(--wr-c1)', 'var(--wr-c2)', 'var(--wr-c3)', 'var(--wr-c4)', 'var(--wr-c5)', 'var(--wr-c6)'];
const OTHER_COLOUR = 'var(--wr-other)';
const colourFor = (s: Segment, i: number) => (s.key === '__other' ? OTHER_COLOUR : PALETTE[i % PALETTE.length]);
const MEETING_COLOUR: Record<string, string> = {
  customer: 'var(--wr-c1)', onsite: 'var(--wr-c3)', partner: 'var(--wr-c2)', internal: 'var(--wr-c4)', email: 'var(--wr-c5)', generic: OTHER_COLOUR,
};

function Donut({ segments }: { segments: Segment[] }) {
  const r = 38;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const total = segments.reduce((s, x) => s + x.value, 0);
  return (
    <svg className="wr-donut" viewBox="0 0 100 100" role="img" aria-label={segments.map((s) => `${s.label} ${s.value}`).join(', ')}>
      {segments.map((s) => {
        const len = (s.value / total) * c;
        const el = (
          <circle key={s.key} cx="50" cy="50" r={r} fill="none" stroke={MEETING_COLOUR[s.key] ?? OTHER_COLOUR} strokeWidth="16"
            strokeDasharray={`${Math.max(len - 1.5, 0)} ${c}`} strokeDashoffset={-offset} transform="rotate(-90 50 50)" />
        );
        offset += len;
        return el;
      })}
      <text x="50" y="54" textAnchor="middle" className="wr-donut-n">{total}</text>
    </svg>
  );
}

interface Props {
  /** Called with the review and its plain-text form: the page sets the report period and sends the text to the chat. */
  onUseAsStart: (review: WeekReview, text: string) => void;
  busy?: boolean;
}

export default function WeekReviewCard({ onUseAsStart, busy }: Props) {
  const [review, setReview] = useState<WeekReview | null>(null);
  const [start, setStart] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Remembered per browser: open by default, so the report area keeps its room once you fold it
  const [open, setOpenState] = useState<boolean>(() => {
    try { return getString('bxWeekReviewOpen') !== '0'; } catch { return true; }
  });
  const setOpen = (next: boolean | ((v: boolean) => boolean)) => setOpenState((v) => {
    const value = typeof next === 'function' ? next(v) : next;
    try { setString('bxWeekReviewOpen', value ? '1' : '0'); } catch { /* ignore */ }
    return value;
  });
  const [copied, setCopied] = useState(false);
  const [includePrivate, setIncludePrivate] = useIncludePrivate('week-review');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    weekReviewApi.get({ start, include_private: includePrivate })
      .then((r) => { if (!cancelled) setReview(r); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load the week'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [start, includePrivate]);

  const go = useCallback((weeks: number) => { if (review) setStart(shiftWeeks(review.period.start, weeks)); }, [review]);

  const writeSummary = async () => {
    if (!review) return;
    setWriting(true);
    try {
      const asked = review.period.start;
      const withSummary = await weekReviewApi.get({ start: asked, summary: true, include_private: includePrivate });
      // the paragraph belongs to the week that was selected when it was asked for
      setReview((current) => (current && current.period.start !== asked ? current : withSummary));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not write the summary');
    } finally {
      setWriting(false);
    }
  };

  const copy = async () => {
    if (!review) return;
    try {
      await navigator.clipboard.writeText(weekReviewText(review));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Copying is not allowed in this browser.');
    }
  };

  const accounts = review ? accountSegments(review.accounts, 6) : [];
  const meetings = review ? meetingSegments(review.meetings_by_type) : [];
  const nextDisabled = review ? isCurrentWeek(review) : true;

  return (
    <section className="wr-card" aria-label="Week in review">
      <header className="wr-head">
        <div className="wr-title">
          <h2>Week in review</h2>
          <span className="wr-sub">Where your time went</span>
        </div>
        <div className="wr-picker" role="group" aria-label="Choose the week">
          <button type="button" className="wr-round" onClick={() => go(-1)} disabled={!review || loading} aria-label="Previous week"><ChevronLeft size={16} /></button>
          <span className="wr-range" aria-live="polite">
            {review ? `${isCurrentWeek(review) ? 'This week · ' : ''}${germanDate(review.period.start).slice(0, 6)} – ${germanDate(review.period.end)}` : <AiBubbles label="Loading the week" />}
          </span>
          <button type="button" className="wr-round" onClick={() => go(1)} disabled={!review || loading || nextDisabled} aria-label="Next week"><ChevronRight size={16} /></button>
        </div>
      <div className="wr-actions">
        <button type="button" className="wr-btn is-primary" disabled={!review || busy} onClick={() => review && onUseAsStart(review, weekReviewText(review))}
          title="Sets the report period to this week and gives the report chat the numbers">
          <FileText size={14} /> Use as start for the report
        </button>
        <button type="button" className="wr-btn" disabled={!review} onClick={copy}><Copy size={14} /> {copied ? 'Copied' : 'Copy'}</button>
        {/* AI action: the model is chosen here, like everywhere else (Settings → AI → Models per feature) */}
        <AiModelPill feature="week_review" />
        <IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} />
        <button type="button" className="wr-btn" disabled={!review || writing || !review.totals.notes} onClick={writeSummary}
          title={review ? `Writes a short paragraph about ${germanDate(review.period.start)} – ${germanDate(review.period.end)} with the chosen model` : 'Write my week'}>
          {writing ? <AiBubbles label="Writing" /> : <Sparkles size={14} />} {writing ? 'Writing…' : 'Write my week'}
        </button>
      </div>
        <button type="button" className="wr-round" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={open ? 'Collapse week in review' : 'Expand week in review'}>
          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
      </header>

      {open && (
        <div className="wr-body">
          {error && <p className="wr-error" role="alert">{error}</p>}
          {loading && !review && <p className="wr-muted"><AiBubbles label="Loading the week" /> Loading the week…</p>}
          {review && review.totals.notes === 0 && review.totals.activities_completed === 0 && (
            <p className="wr-muted">Nothing happened in this week yet: no notes and no completed activities.</p>
          )}
          {review && (review.totals.notes > 0 || review.totals.activities_completed > 0) && (
            <>
              <div className="wr-numbers">
                {KEY_NUMBERS.map(({ key, label, lowerIsBetter }) => {
                  const d = review.deltas[key];
                  const tone = deltaTone(d);
                  const good = tone === 'flat' ? 'flat' : (tone === 'up') !== !!lowerIsBetter ? 'good' : 'bad';
                  return (
                    <div className="wr-num" key={key}>
                      <div className="wr-num-v">{review.totals[key]}</div>
                      <div className="wr-num-l">{label}</div>
                      <div className={`wr-delta is-${good}`} title="Compared with the previous period">{deltaText(d)} vs last</div>
                    </div>
                  );
                })}
              </div>

              <div className="wr-charts">
                <div className="wr-chart wr-chart-wide">
                  <h3>By account</h3>
                  <div className="wr-bar" role="img" aria-label="Share of time by account, see the list below">
                    {accounts.map((s, i) => (
                      <span key={s.key} className="wr-seg" style={{ width: `${s.pct}%`, background: colourFor(s, i) }} />
                    ))}
                  </div>
                  <ul className="wr-legend">
                    {accounts.map((s, i) => (
                      <li key={s.key}>
                        <i style={{ background: colourFor(s, i) }} aria-hidden />
                        <span className={s.key === '__other' ? '' : ACCOUNT_NAME_CLASS}>{s.label}</span>
                        <b>{s.pct}%</b>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="wr-chart">
                  <h3>By meeting type</h3>
                  <div className="wr-donut-row">
                    {meetings.length > 0 && <Donut segments={meetings} />}
                    <ul className="wr-legend wr-legend-col">
                      {meetings.map((s) => (
                        <li key={s.key}><i style={{ background: MEETING_COLOUR[s.key] ?? OTHER_COLOUR }} aria-hidden /><span>{s.label}</span><b>{s.value}</b></li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              {review.summary && <p className="wr-summary">{review.summary}</p>}
              {review.summary_error && <p className="wr-muted">{review.summary_error}</p>}

              {(review.highlights.length > 0 || review.topics.length > 0) && (
                <div className="wr-lists">
                  {review.highlights.length > 0 && (
                    <ul className="wr-highlights" aria-label="Highlights">
                      {review.highlights.map((h) => (
                        <li key={h.note_id}>
                          <span className="wr-date">{h.date ? germanDate(h.date).slice(0, 6) : ''}</span>
                          <span className="wr-htitle">{h.title}</span>
                          {h.account_name && <span className={`wr-hacc ${ACCOUNT_NAME_CLASS}`}>{h.account_name}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {review.topics.length > 0 && (
                    <div className="wr-topics" aria-label="Topics">
                      {review.topics.map((t) => <span className="wr-tag" key={`${t.kind}:${t.name}`}>{t.name} · {t.count}</span>)}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function isCurrentWeek(review: WeekReview): boolean {
  const today = localDate();
  return review.period.start <= today && today <= review.period.end;
}
