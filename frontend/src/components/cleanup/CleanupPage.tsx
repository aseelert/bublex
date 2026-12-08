/**
 * Clean-up page (/cleanup)
 * ========================
 *
 * "Tidy up": what in the data is incomplete or stale, from GET /api/cleanup, as pastel cards by severity.
 * Every row has a one-click fix in place (add a person to a note, fill a contact's title, link a note to an
 * opportunity, pick a pipeline stage, tick off an overdue activity, ...). A fixed row slides out and the
 * counts follow. "Ignore" hides a finding for good in this browser (`bxCleanupIgnored`); "Show ignored"
 * brings those back. Account names are masked like everywhere else. Works in every layout (see cleanup.css).
 */
import AiBubbles from '../common/AiBubbles';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Eye, EyeOff, RefreshCw, Sparkles, Undo2 } from 'lucide-react';
import IncludePrivateChip from '../common/IncludePrivateChip';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import TopNav from '../common/TopNav';
import { showToast } from '../common/Toast';
import { getCleanup, type CleanupGroup, type CleanupItem } from '../../services/api/cleanup.api';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../utils/account/accountMask';
import {
  buildView, IGNORED_STORAGE_KEY, itemKey, needsRefill, parseIgnored, serialiseIgnored, subtitle, summarise, type GroupView,
} from '../../utils/cleanup/cleanup';
import { FixControl } from './CleanupFixes';
import { appStorage } from '../../utils/storage';

const LEAVE_MS = 260;
/** Low-priority groups start short; the rest is one click away. */
const LOW_ROWS = 6;

function loadIgnored(): Set<string> {
  try {
    return parseIgnored(appStorage.getItem(IGNORED_STORAGE_KEY));
  } catch {
    return new Set();
  }
}

function Row({
  group, item, ignored, leaving, masked, onFixed, onIgnore, onRestore,
}: {
  group: GroupView;
  item: CleanupItem;
  ignored: boolean;
  leaving: boolean;
  masked: boolean;
  onFixed: () => void;
  onIgnore: () => void;
  onRestore: () => void;
}) {
  const fail = useCallback((message: string) => showToast(message, 'error'), []);
  return (
    <li className={`cu-row${leaving ? ' is-leaving' : ''}${ignored ? ' is-ignored' : ''}`} data-testid={`cleanup-row-${group.id}`}>
      <div className="cu-row-main">
        <span className="cu-title">{item.title}</span>
        <span className="cu-sub">
          {item.account_name && (
            <span className={ACCOUNT_NAME_CLASS}>{masked ? maskAccountText(item.account_name) : item.account_name}</span>
          )}
          {item.account_name && item.detail ? ' · ' : ''}
          {item.detail}
        </span>
      </div>
      <div className="cu-row-fix">
        {ignored ? (
          <button type="button" className="cu-btn" onClick={onRestore}><Undo2 className="w-3.5 h-3.5" /> Stop ignoring</button>
        ) : (
          <>
            <FixControl item={item} onFixed={onFixed} onFail={fail} />
            <button type="button" className="cu-icon" onClick={onIgnore} title="Ignore this finding" aria-label={`Ignore ${item.title}`}>
              <EyeOff className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    </li>
  );
}

export default function CleanupPage() {
  const masked = useAccountMask();
  const [groups, setGroups] = useState<CleanupGroup[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ignored, setIgnored] = useState<Set<string>>(loadIgnored);
  const [fixed, setFixed] = useState<Set<string>>(new Set());
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [showIgnored, setShowIgnored] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [includePrivate, setIncludePrivate] = useIncludePrivate('cleanup');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getCleanup({ limit: 50, ...(includePrivate ? { include_private: true } : {}) });
      setGroups(data.groups);
      setFixed(new Set());
      setLeaving(new Set());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the clean-up list');
    } finally {
      setLoading(false);
    }
  }, [includePrivate]);
  useEffect(() => { void load(); }, [load]);

  const views = useMemo(() => buildView(groups ?? [], ignored, fixed, showIgnored), [groups, ignored, fixed, showIgnored]);
  // The header counts what is waiting, so it ignores "Show ignored".
  const summary = useMemo(() => summarise(buildView(groups ?? [], ignored, fixed, false)), [groups, ignored, fixed]);
  const ignoredTotal = useMemo(() => buildView(groups ?? [], ignored, fixed, true).reduce((n, v) => n + v.ignored, 0), [groups, ignored, fixed]);

  const persistIgnored = (next: Set<string>) => {
    setIgnored(next);
    try {
      appStorage.setItem(IGNORED_STORAGE_KEY, serialiseIgnored(next));
    } catch { /* private mode: the choice lasts until reload */ }
  };

  const onFixed = (group: GroupView, item: CleanupItem) => {
    const key = itemKey(group.id, item);
    setLeaving((prev) => new Set(prev).add(key));
    window.setTimeout(() => {
      setFixed((prev) => new Set(prev).add(key));
      if (needsRefill(group, group.rows.length - 1)) void load();
    }, LEAVE_MS);
  };

  const ignore = (group: GroupView, item: CleanupItem) => persistIgnored(new Set(ignored).add(itemKey(group.id, item)));
  const restore = (group: GroupView, item: CleanupItem) => {
    const next = new Set(ignored);
    next.delete(itemKey(group.id, item));
    persistIgnored(next);
  };

  return (
    <div className="min-h-screen bg-apple-gray-50 cu-page">
      <TopNav />
      <div className="max-w-5xl mx-auto px-6 py-6 space-y-5 cu-wrap">
        <div className="cu-head">
          <span className="cu-head-ic"><Sparkles className="w-5 h-5" /></span>
          <div className="cu-head-tx">
            <h1 className="text-2xl font-semibold text-apple-gray-900">Clean-up</h1>
            <p className="text-sm text-apple-gray-500" data-testid="cleanup-subtitle">{groups ? subtitle(summary) : 'Looking for things to tidy...'}</p>
          </div>
          <div className="cu-head-act">
            <IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} />
            <button type="button" className="cu-tool" onClick={() => void load()} title="Look again">
              <RefreshCw className={`w-4 h-4${loading ? ' animate-spin' : ''}`} /> Refresh
            </button>
            <button type="button" className={`cu-tool${showIgnored ? ' is-on' : ''}`} onClick={() => setShowIgnored((v) => !v)} aria-pressed={showIgnored}
              disabled={!showIgnored && ignoredTotal === 0}>
              {showIgnored ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />} Show ignored ({ignoredTotal})
            </button>
          </div>
        </div>

        {error && <div className="cu-card p-3 text-sm text-error" role="alert">{error}</div>}
        {!groups && !error && <div className="cu-card p-3"><AiBubbles variant="field" label="Looking for things to tidy" /></div>}

        {groups && views.length === 0 && !error && (
          <div className="cu-card cu-empty">
            <span className="cu-head-ic"><Check className="w-5 h-5" /></span>
            <p className="font-semibold text-apple-gray-900">All tidy</p>
            <p className="text-sm text-apple-gray-500">No notes without people, no incomplete contacts, nothing overdue.</p>
          </div>
        )}

        <div className="cu-board">
          {views.map((group) => (
            <section key={group.id} className={`cu-card sev-${group.severity}`} aria-labelledby={`cu-${group.id}`} data-testid={`cleanup-group-${group.id}`}>
              <header className="cu-card-head">
                <h2 id={`cu-${group.id}`}>{group.label}</h2>
                <span className="cu-count">{group.open}</span>
                <span className="cu-hint">{group.hint}</span>
              </header>
              <ul className="cu-list-rows">
                {(group.severity === 'low' && !expanded.has(group.id) ? group.rows.slice(0, LOW_ROWS) : group.rows).map((item) => {
                  const key = itemKey(group.id, item);
                  return (
                    <Row
                      key={key}
                      group={group}
                      item={item}
                      masked={masked}
                      ignored={ignored.has(key)}
                      leaving={leaving.has(key)}
                      onFixed={() => onFixed(group, item)}
                      onIgnore={() => ignore(group, item)}
                      onRestore={() => restore(group, item)}
                    />
                  );
                })}
              </ul>
              {group.severity === 'low' && group.rows.length > LOW_ROWS && (
                <button type="button" className="cu-btn cu-showall" onClick={() => setExpanded((prev) => {
                  const next = new Set(prev);
                  if (!next.delete(group.id)) next.add(group.id);
                  return next;
                })}>
                  {expanded.has(group.id) ? 'Show fewer' : `Show all ${group.rows.length}`}
                </button>
              )}
              {group.truncated && group.rows.length > 0 && (
                <p className="cu-more">Showing {group.rows.length} of {group.open}. Tidy these and the next ones appear.</p>
              )}
            </section>
          ))}
        </div>

        {!groups && loading && <AiBubbles variant="field" label="Looking for things to tidy…" />}
      </div>
    </div>
  );
}
