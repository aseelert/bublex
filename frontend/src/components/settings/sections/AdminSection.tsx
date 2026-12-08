import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, XCircle, FileWarning, ArrowUpCircle, Search, X } from 'lucide-react';
import { useLayoutContext } from '../../../contexts/LayoutContext';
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
import { SectionHeader } from './SectionHeader';
import { UpdateCheckCard } from './UpdateCheckCard';
import { StoragePanel } from '../../common/StorageInfo';
import DoctorCard from '../../common/DoctorCard';

const OVERALL: Record<MigrationOverallState, { label: string; tone: string; hint: string }> = {
  ok: { label: 'Up to date', tone: 'bg-success-light text-success-dark border-success', hint: 'Every migration shipped with this version is applied and unchanged.' },
  pending: { label: 'Pending migrations', tone: 'bg-warning-light text-warning-dark border-warning', hint: 'Some migrations have not been applied yet. Use “Run pending migrations”.' },
  failed: { label: 'Migration failed', tone: 'bg-error-light text-error-dark border-error', hint: 'The last attempt failed. Read the error below, fix the cause (or restore the pre-migration backup) and retry.' },
  drift: { label: 'Script changed after it was applied', tone: 'bg-warning-light text-warning-dark border-warning', hint: 'An applied migration script differs from what was run. The database may not match this code version.' },
  ahead: { label: 'Database is newer than this backend', tone: 'bg-error-light text-error-dark border-error', hint: 'The database contains migrations this backend does not know. Run a backend version that includes them.' },
};

const STATE_BADGE: Record<MigrationState, { label: string; cls: string; Icon: typeof Clock }> = {
  applied: { label: 'Applied', cls: 'bg-success-light text-success-dark', Icon: CheckCircle2 },
  pending: { label: 'Pending', cls: 'bg-warning-light text-warning-dark', Icon: Clock },
  failed: { label: 'Failed', cls: 'bg-error-light text-error-dark', Icon: XCircle },
  drift: { label: 'Script changed', cls: 'bg-warning-light text-warning-dark', Icon: FileWarning },
  unknown: { label: 'Unknown to this backend', cls: 'bg-error-light text-error-dark', Icon: AlertTriangle },
};

/** Area of a feature switch, so the long list reads in groups (Bubble). Unknown keys land in "Other". */
const FEATURE_AREAS: { area: string; keys: (k: string) => boolean }[] = [
  { area: 'AI & prompts', keys: (k) => ['ai_activity_from_note', 'prompt_management', 'transcript_context', 'agent_chat'].includes(k) },
  { area: 'Notes & work', keys: (k) => ['related_note_stacks', 'accountless_activities', 'duplicate_check', 'today_digest'].includes(k) },
  { area: 'Capture', keys: (k) => ['email_capture', 'email_watcher', 'voice_notes', 'calendar_ics'].includes(k) },
  { area: 'Sources & outreach', keys: (k) => k.startsWith('personal_sources') || k === 'linkedin_outreach' },
  { area: 'Data & system', keys: (k) => k.startsWith('backup_') || k.startsWith('update_') || k === 'account_export_import' || k.startsWith('mcp_') },
];
const areaOf = (key: string) => FEATURE_AREAS.find((a) => a.keys(key))?.area ?? 'Other';

const formatWhen = (value?: string | null) => (value ? value.replace('T', ' ').slice(0, 19) + ' UTC' : '—');

export function AdminSection() {
  const [features, setFeatures] = useState<FeatureFlag[]>([]);
  const [status, setStatus] = useState<MigrationStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runMessage, setRunMessage] = useState<string | null>(null);
  const bubble = useLayoutContext().layout === 'bubble';
  const [featureQuery, setFeatureQuery] = useState('');
  const [onlyOn, setOnlyOn] = useState<'all' | 'on' | 'off'>('all');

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

  const toggle = async (feature: FeatureFlag) => {
    setBusyKey(feature.key);
    try {
      const updated = await setFeatureFlag(feature.key, !feature.enabled);
      setFeatures(prev => prev.map(f => (f.key === updated.key ? updated : f)));
      window.dispatchEvent(new CustomEvent('feature-flags-changed'));
    } catch {
      setError('Could not change the feature. Feature flags need migration 0002 to be applied.');
    } finally {
      setBusyKey(null);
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
        </div>
        <small>{feature.description}</small>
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

  if (bubble) {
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
          <div className="bz-card-h"><h3>Doctor</h3></div>
          <p className="text-xs text-apple-gray-500 mb-2">Versions, Ollama and its models, free disk space, database integrity, migrations, search index and backup age. In a terminal: <code>./scripts/bublex.sh doctor</code>.</p>
          <DoctorCard />
        </div>

        <div className="bz-card bz-admin-storage" id="admin-storage">
          <div className="bz-card-h"><h3>Data storage</h3></div>
          <p className="text-xs text-apple-gray-500 mb-2">The database, search index and backup folder this Bublex uses right now. Check it before a migration, an update or a restore.</p>
          <StoragePanel />
        </div>

        <div className="bz-card" id="admin-features">
          <div className="bz-card-h">
            <h3>Features</h3>
            <span className="bz-cnt">{features.filter((f) => f.enabled).length} of {features.length} on</span>
          </div>
          <p className="bz-sub">Turn newer features on or off. Defaults apply until you change a switch; switching back to the default clears the override.</p>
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
            <h3>Database migrations</h3>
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

  return (
    <div className="space-y-10">
      <div>
        <SectionHeader title="Admin" description="Updates, feature switches and database migration history." />
        {error && (
          <div className="mt-3 p-3 rounded-lg text-sm bg-error-light text-error-dark border border-error flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" /> {error}
          </div>
        )}
      </div>

      <UpdateCheckCard />

      {/* Features */}
      <section id="admin-features">
        <h3 className="text-base font-semibold text-apple-gray-900 mb-1">Features</h3>
        <p className="text-sm text-apple-gray-500 mb-4">
          Turn newer features on or off. Defaults apply until you change a switch; switching back to the default clears the override.
        </p>
        <div className="bg-surface rounded-xl border border-apple-gray-200 divide-y divide-apple-gray-200">
          {features.map(feature => (
            <div key={feature.key} className="flex items-start gap-4 p-4">
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-apple-gray-900">{feature.label}</span>
                  {feature.issue && <span className="text-[10px] px-1.5 py-0.5 rounded bg-apple-gray-100 text-apple-gray-600 font-mono">{feature.issue}</span>}
                  {feature.requires_db && <span className="text-[10px] px-1.5 py-0.5 rounded bg-apple-blue-50 text-apple-blue-700">needs database change</span>}
                  {feature.overridden && <span className="text-[10px] px-1.5 py-0.5 rounded bg-warning-light text-warning-dark">overridden (default: {feature.default ? 'on' : 'off'})</span>}
                </div>
                <p className="text-xs text-apple-gray-500 mt-0.5">{feature.description}</p>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className={`w-6 text-right text-xs font-semibold ${feature.enabled ? 'text-success-dark' : 'text-apple-gray-500'}`}>
                  {feature.enabled ? 'On' : 'Off'}
                </span>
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
            </div>
          ))}
          {features.length === 0 && !error && <div className="p-4 text-sm text-apple-gray-500">Loading…</div>}
        </div>
      </section>

      {/* Migrations */}
      <section>
        <div className="flex items-center gap-3 mb-1">
          <h3 className="text-base font-semibold text-apple-gray-900">Database migrations</h3>
          <button onClick={load} className="p-1.5 rounded-lg text-apple-gray-500 hover:bg-apple-gray-100" title="Refresh">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
        <p className="text-sm text-apple-gray-500 mb-4">
          Every schema or data change is an explicit, numbered script. Before the first pending migration is applied to an existing database, a copy is saved next to it in <code>migration-backups/</code>.
        </p>

        {status && overall && (
          <div className="space-y-4 max-w-4xl">
            <div className={`p-3 rounded-lg border text-sm ${overall.tone}`}>
              <div className="font-semibold">{overall.label}</div>
              <div className="text-xs mt-0.5">{overall.hint}</div>
              {canRun && (
                <button
                  onClick={retry}
                  disabled={running}
                  className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-white text-xs font-medium hover:bg-primary-hover disabled:opacity-60"
                >
                  <ArrowUpCircle className="w-3.5 h-3.5" /> {running ? 'Running…' : 'Run pending migrations'}
                </button>
              )}
              {runMessage && <div className="text-xs mt-2">{runMessage}</div>}
            </div>

            {/* Version match */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="bg-surface rounded-lg border border-apple-gray-200 p-3">
                <div className="text-apple-gray-500 mb-0.5">Backend</div>
                <div className="font-mono text-apple-gray-900">v{status.backend.version} · {backendCommit || 'unknown commit'}</div>
                <div className="text-apple-gray-500">{status.backend.git_branch || ''}</div>
              </div>
              <div className="bg-surface rounded-lg border border-apple-gray-200 p-3">
                <div className="text-apple-gray-500 mb-0.5">Frontend build</div>
                <div className="font-mono text-apple-gray-900">v{frontendVersion} · {frontendCommit || 'unknown commit'}</div>
                <div className="text-apple-gray-500">{frontendBranch}</div>
              </div>
              <div className={`rounded-lg border p-3 ${commitsKnown && !commitsMatch ? 'bg-warning-light border-warning text-warning-dark' : 'bg-surface border-apple-gray-200'}`}>
                <div className="text-apple-gray-500 mb-0.5">Frontend ↔ backend</div>
                <div className="font-medium text-apple-gray-900">
                  {!commitsKnown ? 'Cannot compare (commit unknown)' : commitsMatch ? 'Same git commit' : 'Different git commits'}
                </div>
                <div className="text-apple-gray-500">Latest applied migration: <span className="font-mono">{status.applied_latest ?? '—'}</span> (expected <span className="font-mono">{status.expected_latest ?? '—'}</span>)</div>
              </div>
            </div>

            <div className="bg-surface rounded-xl border border-apple-gray-200 overflow-x-auto">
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
                  {[...status.migrations, ...status.unknown].map((m: MigrationEntry) => {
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
          </div>
        )}
      </section>
    </div>
  );
}
