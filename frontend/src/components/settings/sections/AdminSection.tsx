import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, XCircle, FileWarning, ArrowUpCircle, Search, X } from 'lucide-react';
import {
  getFeatureFlags,
  setFeatureFlag,
  getMigrationStatus,
  runPendingMigrations,
  type FeatureFlag,
  type MigrationEntry,
  type MigrationOverallState,
  type MigrationState,
  type MigrationStatus,
} from '../../../services/api/admin.api';
import { reindexNotes } from '../../../services/api/index-health.api';
import { getMcpStatus, type McpStatus } from '../../../services/api/mcp.api';
import { SectionHeader } from './SectionHeader';
import { UpdateCheckCard } from './UpdateCheckCard';
import { StoragePanel } from '../../common/StorageInfo';
import DoctorCard from '../../common/DoctorCard';

const OVERALL: Record<MigrationOverallState, { label: string; hint: string }> = {
  ok: { label: 'Up to date', hint: 'Every migration shipped with this version is applied and unchanged.' },
  pending: { label: 'Pending migrations', hint: 'Some migrations have not been applied yet. Use “Run pending migrations”.' },
  failed: { label: 'Migration failed', hint: 'The last attempt failed. Read the error below, fix the cause (or restore the pre-migration backup) and retry.' },
  drift: { label: 'Script changed after it was applied', hint: 'An applied migration script differs from what was run. The database may not match this code version.' },
  ahead: { label: 'Database is newer than this backend', hint: 'The database contains migrations this backend does not know. Run a backend version that includes them.' },
};

const STATE_BADGE: Record<MigrationState, { label: string; cls: string; Icon: typeof Clock }> = {
  applied: { label: 'Applied', cls: 'bg-success-light text-success-dark', Icon: CheckCircle2 },
  pending: { label: 'Pending', cls: 'bg-warning-light text-warning-dark', Icon: Clock },
  failed: { label: 'Failed', cls: 'bg-error-light text-error-dark', Icon: XCircle },
  drift: { label: 'Script changed', cls: 'bg-warning-light text-warning-dark', Icon: FileWarning },
  unknown: { label: 'Unknown to this backend', cls: 'bg-error-light text-error-dark', Icon: AlertTriangle },
};

/** Area of a feature switch, so the long list reads in groups. Unknown keys land in "Other". */
const FEATURE_AREAS: { area: string; keys: (k: string) => boolean }[] = [
  { area: 'AI & prompts', keys: (k) => ['ai', 'vector_store', 'ai_activity_from_note', 'prompt_management', 'transcript_context', 'agent_chat', 'ai_external_features'].includes(k) },
  { area: 'Notes & work', keys: (k) => ['related_note_stacks', 'accountless_activities', 'duplicate_check', 'today_digest'].includes(k) },
  { area: 'Capture', keys: (k) => ['email_capture', 'email_watcher', 'voice_notes', 'calendar_ics'].includes(k) },
  { area: 'Sources & outreach', keys: (k) => k.startsWith('personal_sources') || k === 'linkedin_outreach' },
  { area: 'Data & system', keys: (k) => k.startsWith('backup_') || k.startsWith('update_') || k === 'account_export_import' || k.startsWith('mcp_') },
];
/** The switches that turn search by meaning back on (#114): after either, the row offers "Index missing". */
const VECTOR_SWITCHES = ['ai', 'vector_store'];
const areaOf = (key: string) => FEATURE_AREAS.find((a) => a.keys(key))?.area ?? 'Other';

const mcpNum = (n: number) => n.toLocaleString('en-US');
const formatWhen = (value?: string | null) => (value ? value.replace('T', ' ').slice(0, 19) + ' UTC' : '—');

export interface AdminFeaturesTarget { key: string; scroll: boolean; feature: string }

export function AdminSection({ target = null }: { target?: AdminFeaturesTarget | null } = {}) {
  const [features, setFeatures] = useState<FeatureFlag[]>([]);
  const [status, setStatus] = useState<MigrationStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runMessage, setRunMessage] = useState<string | null>(null);
  const [featureQuery, setFeatureQuery] = useState('');
  const [onlyOn, setOnlyOn] = useState<'all' | 'on' | 'off'>('all');
  // Search by meaning switched on again (#114): offer the existing "Index missing" job in that row
  const [reindexOffer, setReindexOffer] = useState<{ key: string; message: string | null; busy: boolean } | null>(null);
  // What the switches mean for assistants: the tools offered over MCP and what the tool list costs in tokens
  const [mcp, setMcp] = useState<McpStatus | null>(null);
  const [reconnectKey, setReconnectKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [flags, migrations] = await Promise.all([getFeatureFlags(), getMigrationStatus()]);
      setFeatures(flags);
      setStatus(migrations);
      setError(null);
    } catch {
      setError('Could not load admin data. Is the backend running and up to date?');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // A link to the Features card (#117): fill the search and scroll once the card has its rows
  useEffect(() => { if (target) setFeatureQuery(target.feature); }, [target]);
  const featuresReady = features.length > 0 || error !== null;
  useEffect(() => {
    if (!target?.scroll || !featuresReady) return;
    const t = window.setTimeout(() => document.getElementById('admin-features')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    return () => window.clearTimeout(t);
  }, [target, featuresReady]);
  useEffect(() => { getMcpStatus().then(setMcp).catch(() => setMcp(null)); }, []);

  const toggle = async (feature: FeatureFlag) => {
    setBusyKey(feature.key);
    try {
      const updated = await setFeatureFlag(feature.key, !feature.enabled);
      setFeatures(prev => prev.map(f => (f.key === updated.key ? updated : f)));
      if ((updated.mcp_tools ?? 0) > 0) {
        // the switch decides MCP tools: other switches' "offered" numbers and the totals change with it
        setReconnectKey(updated.key);
        getFeatureFlags().then(setFeatures).catch(() => undefined);
        getMcpStatus().then(setMcp).catch(() => undefined);
      } else {
        setReconnectKey(null);
      }
      window.dispatchEvent(new CustomEvent('feature-flags-changed'));
      setReindexOffer(VECTOR_SWITCHES.includes(updated.key) && updated.enabled ? { key: updated.key, message: null, busy: false } : null);
    } catch {
      setError('Could not change the feature. Feature flags need migration 0002 to be applied.');
    } finally {
      setBusyKey(null);
    }
  };

  const indexMissing = async () => {
    if (!reindexOffer) return;
    setReindexOffer({ ...reindexOffer, busy: true });
    try {
      const { queued } = await reindexNotes('missing');
      setReindexOffer({ ...reindexOffer, busy: false, message: `${queued} note${queued === 1 ? '' : 's'} queued for the search index.` });
    } catch {
      setReindexOffer({ ...reindexOffer, busy: false, message: 'Could not queue the notes (is the vector store available?).' });
    }
  };

  const retry = async () => {
    setRunning(true);
    setRunMessage(null);
    try {
      const { result, status: next } = await runPendingMigrations();
      setStatus(next);
      setRunMessage(
        result.failed
          ? `Migration ${result.failed} failed.`
          : result.applied.length
            ? `Applied ${result.applied.length} migration(s).${result.backup ? ` Backup: ${result.backup}` : ''}`
            : 'Nothing to apply.'
      );
    } catch {
      setRunMessage('Could not run migrations.');
    } finally {
      setRunning(false);
    }
  };

  // Build metadata is injected by vite `define`; tolerate configs that do not provide it.
  const frontendVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '?';
  const frontendBranch = typeof __APP_GIT_BRANCH__ === 'string' ? __APP_GIT_BRANCH__ : '';
  const frontendCommit = typeof __APP_GIT_COMMIT__ === 'string' ? __APP_GIT_COMMIT__ : '';
  const backendCommit = status?.backend.git_commit ?? '';
  const commitsKnown = !!frontendCommit && !!backendCommit;
  const commitsMatch = commitsKnown && frontendCommit === backendCommit;
  const overall = status ? OVERALL[status.state] : null;
  const canRun = status && ['pending', 'failed'].includes(status.state);

  const groupedFeatures = useMemo(() => {
    const q = featureQuery.trim().toLowerCase();
    const shown = features.filter(
      (f) =>
        (onlyOn === 'all' || (onlyOn === 'on') === f.enabled) &&
        (!q || f.label.toLowerCase().includes(q) || f.description.toLowerCase().includes(q) || f.key.includes(q) || (f.issue ?? '').toLowerCase().includes(q))
    );
    const out: { area: string; items: FeatureFlag[] }[] = [];
    for (const { area } of [...FEATURE_AREAS, { area: 'Other' }]) {
      const items = shown.filter((f) => areaOf(f.key) === area);
      if (items.length) out.push({ area, items });
    }
    return out;
  }, [features, featureQuery, onlyOn]);

  const featureRow = (feature: FeatureFlag) => (
    <div key={feature.key} className="bz-frow">
      <div className="bz-tx">
        <div className="bz-chips">
          <b>{feature.label}</b>
          {feature.issue && <span className="bz-chip bz-chip-soft">{feature.issue}</span>}
          {feature.requires_db && <span className="bz-chip bz-chip-sky">needs database change</span>}
          {feature.overridden && <span className="bz-chip bz-chip-butter">overridden (default: {feature.default ? 'on' : 'off'})</span>}
          {(feature.mcp_tools ?? 0) > 0 && (
            <span
              className={`bz-chip bz-chip-mcp ${feature.mcp_tools_offered ? 'on' : ''}`}
              data-testid={`feature-mcp-${feature.key}`}
              title={
                feature.mcp_tools_offered
                  ? `Assistants are offered ${feature.mcp_tools_offered} of these tools now. Switched off, the tool list gets about ${mcpNum(feature.mcp_tokens ?? 0)} tokens shorter.`
                  : `None of these tools is offered now. Switched on (with the other switches they need), the tool list gets about ${mcpNum(feature.mcp_tokens ?? 0)} tokens longer.`
              }
            >
              {feature.mcp_tools} MCP {feature.mcp_tools === 1 ? 'tool' : 'tools'} · about {mcpNum(feature.mcp_tokens ?? 0)} tokens
            </span>
          )}
        </div>
        <small>{feature.description}</small>
        {reconnectKey === feature.key && (
          <small className="bz-reconnect" data-testid="feature-reconnect">Assistants read the tool list when they connect. Reconnect them (or start a new chat) to see this change.</small>
        )}
        {reindexOffer?.key === feature.key && (
          <small className="block mt-1 text-apple-gray-700" data-testid="reindex-offer">
            Search by meaning is on: the notes written meanwhile are being indexed.{' '}
            {reindexOffer.message ?? (
              <button type="button" className="text-primary font-medium hover:underline" disabled={reindexOffer.busy} onClick={indexMissing}>
                {reindexOffer.busy ? 'Queuing…' : 'Index missing notes too'}
              </button>
            )}
          </small>
        )}
      </div>
      <span className={`bz-onoff ${feature.enabled ? 'on' : ''}`}>{feature.enabled ? 'On' : 'Off'}</span>
      <button
        type="button"
        role="switch"
        aria-checked={feature.enabled}
        aria-label={`${feature.label}: ${feature.enabled ? 'enabled' : 'disabled'}`}
        disabled={busyKey === feature.key}
        onClick={() => toggle(feature)}
        className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${feature.enabled ? 'bg-primary' : 'bg-apple-gray-300'}`}
      >
        <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${feature.enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
      </button>
    </div>
  );

  const migrationRows = status ? [...status.migrations, ...status.unknown] : [];
  const migrationTable = (
    <div className="bg-surface rounded-xl border border-apple-gray-200 overflow-x-auto bz-table">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-apple-gray-500 border-b border-apple-gray-200">
            <th className="p-3 font-medium">Migration</th>
            <th className="p-3 font-medium">Status</th>
            <th className="p-3 font-medium">Applied</th>
            <th className="p-3 font-medium">Backend / commit</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-apple-gray-100">
          {migrationRows.map((m: MigrationEntry) => {
            const badge = STATE_BADGE[m.state];
            return (
              <tr key={m.id} className="align-top">
                <td className="p-3">
                  <div className="font-mono text-apple-gray-900">{m.id}</div>
                  <div className="text-apple-gray-500">{m.description}</div>
                  {m.error && <pre className="mt-1 whitespace-pre-wrap text-error-dark bg-error-light rounded p-2">{m.error}</pre>}
                  {m.state === 'drift' && (
                    <div className="mt-1 text-warning-dark">checksum applied <span className="font-mono">{m.checksum_applied}</span> ≠ current <span className="font-mono">{m.checksum_expected}</span></div>
                  )}
                </td>
                <td className="p-3">
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${badge.cls}`}>
                    <badge.Icon className="w-3 h-3" /> {badge.label}
                  </span>
                </td>
                <td className="p-3 text-apple-gray-600">{formatWhen(m.applied_at)}{m.duration_ms != null ? ` · ${m.duration_ms} ms` : ''}</td>
                <td className="p-3 font-mono text-apple-gray-600">{m.backend_version ? `v${m.backend_version}` : '—'} {m.git_commit ?? ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="bz-admin space-y-5">
      <SectionHeader
        title="Admin"
        description="Updates, feature switches and database migration history."
        badge={overall ? <span className={`bz-status ${status?.state === 'ok' ? '' : 'bz-status-warn'}`}>● {overall.label}</span> : undefined}
      />
      {error && (
        <div className="p-3 rounded-lg text-sm bg-error-light text-error-dark border border-error flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" /> {error}
        </div>
      )}

      <div className="bz-card bz-admin-updates"><UpdateCheckCard /></div>

      <div className="bz-card" id="admin-doctor">
        <div className="bz-card-h"><h3 id="sc-doctor">Doctor</h3></div>
        <p className="text-xs text-apple-gray-500 mb-2">Versions, Ollama and its models, free disk space, database integrity, migrations, search index and backup age. In a terminal: <code>./scripts/bublex.sh doctor</code>.</p>
        <DoctorCard />
      </div>

      <div className="bz-card bz-admin-storage" id="admin-storage">
        <div className="bz-card-h"><h3 id="sc-data-storage">Data storage</h3></div>
        <p className="text-xs text-apple-gray-500 mb-2">The database, search index and backup folder this Bublex uses right now. Check it before a migration, an update or a restore.</p>
        <StoragePanel />
      </div>

      <div className="bz-card" id="admin-features">
        <div className="bz-card-h">
          <h3 id="sc-feature-switches">Features</h3>
          <span className="bz-cnt">{features.filter((f) => f.enabled).length} of {features.length} on</span>
        </div>
        <p className="bz-sub">Turn newer features on or off. Defaults apply until you change a switch; switching back to the default clears the override.</p>
        {mcp && mcp.tokens_offered != null && (
          <p className="bz-sub bz-mcp-cost" data-testid="admin-mcp-cost">
            Assistants (MCP clients and the AI Bubbler) are offered <b>{mcp.tools.length} tools, about {mcpNum(mcp.tokens_offered)} tokens</b> for the tool list.
            {(mcp.hidden_tools?.length ?? 0) > 0 && <> Switches that are off keep {mcp.hidden_tools?.length} tools (about {mcpNum(mcp.tokens_hidden ?? 0)} tokens) out of it.</>}
            {' '}A switch with tools shows how many it decides; a tool that needs two switches is counted at both.
          </p>
        )}
        <div className="bz-toolbar">
          <div className="bz-search">
            <Search className="w-4 h-4" />
            <input
              type="text"
              value={featureQuery}
              onChange={(e) => setFeatureQuery(e.target.value)}
              placeholder="Search features, areas or issue numbers…"
              aria-label="Search features"
            />
            {featureQuery && (
              <button type="button" onClick={() => setFeatureQuery('')} title="Clear" aria-label="Clear search"><X className="w-3.5 h-3.5" /></button>
            )}
          </div>
          <div className="bz-seg" role="group" aria-label="Show features">
            {(['all', 'on', 'off'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={onlyOn === v} className={onlyOn === v ? 'on' : ''} onClick={() => setOnlyOn(v)}>
                {v === 'all' ? 'All' : v === 'on' ? 'On' : 'Off'}
              </button>
            ))}
          </div>
        </div>
        {groupedFeatures.map(({ area, items }) => (
          <div key={area} className="bz-group">
            <h4>{area}<span>{items.length}</span></h4>
            {items.map(featureRow)}
          </div>
        ))}
        {features.length === 0 && !error && <div className="bz-empty">Loading…</div>}
        {features.length > 0 && groupedFeatures.length === 0 && <div className="bz-empty">No feature matches.</div>}
      </div>

      <div className="bz-card">
        <div className="bz-card-h">
          <h3 id="sc-migrations">Database migrations</h3>
          <button type="button" onClick={load} className="bz-pill" title="Refresh"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>
        </div>
        <p className="bz-sub">
          Every schema or data change is an explicit, numbered script. Before the first pending migration is applied to an existing database, a copy is saved next to it in <code>migration-backups/</code>.
        </p>
        {status?.pre_migration_backup?.status && (
          <div className={`bz-note ${status.pre_migration_backup.status === 'ok' ? 'bz-note-ok' : 'bz-note-warn'}`} data-testid="pre-migration-backup">
            <div>
              <b>Backup before the last migration run: {status.pre_migration_backup.status === 'ok' ? 'saved' : status.pre_migration_backup.status === 'unverified' ? 'saved, not verified' : 'FAILED'}</b>
              <small>{status.pre_migration_backup.path ?? status.pre_migration_backup.error}</small>
            </div>
          </div>
        )}
        {status && overall && (
          <div className="space-y-4">
            <div className={`bz-note ${status.state === 'ok' ? 'bz-note-ok' : status.state === 'pending' || status.state === 'drift' ? 'bz-note-warn' : 'bz-note-bad'}`}>
              <div>
                <b>{overall.label}</b>
                <small>{overall.hint}</small>
                {runMessage && <small>{runMessage}</small>}
              </div>
              {canRun && (
                <button type="button" onClick={retry} disabled={running} className="bz-pill bz-pill-pri">
                  <ArrowUpCircle className="w-3.5 h-3.5" /> {running ? 'Running…' : 'Run pending migrations'}
                </button>
              )}
            </div>
            <div className="bz-tiles">
              <div className="bz-tile bz-tile-sky">
                <small>Backend</small>
                <b className="font-mono">v{status.backend.version} · {backendCommit || 'unknown commit'}</b>
                <small>{status.backend.git_branch || ''}</small>
              </div>
              <div className="bz-tile bz-tile-lilac">
                <small>Frontend build</small>
                <b className="font-mono">v{frontendVersion} · {frontendCommit || 'unknown commit'}</b>
                <small>{frontendBranch}</small>
              </div>
              <div className={`bz-tile ${commitsKnown && !commitsMatch ? 'bz-tile-butter' : 'bz-tile-mint'}`}>
                <small>Frontend ↔ backend</small>
                <b>{!commitsKnown ? 'Cannot compare (commit unknown)' : commitsMatch ? 'Same git commit' : 'Different git commits'}</b>
                <small>Latest applied migration: <span className="font-mono">{status.applied_latest ?? '—'}</span> (expected <span className="font-mono">{status.expected_latest ?? '—'}</span>)</small>
              </div>
            </div>
            {migrationTable}
          </div>
        )}
      </div>
    </div>
  );
}
