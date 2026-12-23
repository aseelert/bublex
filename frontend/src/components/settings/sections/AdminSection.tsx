import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, XCircle, FileWarning, ArrowUpCircle, ChevronDown } from 'lucide-react';
import {
  getFeatureFlags,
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
import { MoveDataCard } from './MoveDataCard';
import { FeatureSwitches } from './FeatureSwitches';
import { SettingsTabs, SettingsTabPanel, useSettingsTab } from '../SettingsTabs';
import { SECTION_TABS } from '../settingsSearch';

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

const formatWhen = (value?: string | null) => (value ? value.replace('T', ' ').slice(0, 19) + ' UTC' : '—');

export interface AdminFeaturesTarget { key: string; scroll: boolean; feature: string }

/** The tabs of Admin; the ids are the `?tab=` values and the card → tab map in settingsSearch.ts. */
const ADMIN_TABS = SECTION_TABS.admin ?? ['status', 'features', 'migrations'];
/** Migration rows that need a look; the applied ones wait behind "Show all N applied". */
const NEEDS_LOOK = new Set<MigrationState>(['pending', 'failed', 'drift', 'unknown']);

export function AdminSection({ target = null }: { target?: AdminFeaturesTarget | null } = {}) {
  const [features, setFeatures] = useState<FeatureFlag[]>([]);
  const [status, setStatus] = useState<MigrationStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runMessage, setRunMessage] = useState<string | null>(null);
  const [showApplied, setShowApplied] = useState(false);
  const [tab, setTab] = useSettingsTab({ scope: 'admin', tabs: ADMIN_TABS, defaultTab: 'status' });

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

  // A link to the Features card (#117): open the tab, then scroll once the card has its rows
  useEffect(() => { if (target) setTab('features'); }, [target, setTab]);
  const featuresReady = features.length > 0 || error !== null;
  useEffect(() => {
    if (!target?.scroll || !featuresReady) return;
    const t = window.setTimeout(() => document.getElementById('admin-features')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    return () => window.clearTimeout(t);
  }, [target, featuresReady]);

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

  const migrationRows = status ? [...status.migrations, ...status.unknown] : [];
  const lookRows = migrationRows.filter((m) => NEEDS_LOOK.has(m.state));
  const appliedRows = migrationRows.filter((m) => !NEEDS_LOOK.has(m.state));
  const migrationTable = (rows: MigrationEntry[], testId: string) => (
    <div className="bg-surface rounded-xl border border-apple-gray-200 overflow-x-auto bz-table" data-testid={testId}>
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
          {rows.map((m: MigrationEntry) => {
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

  const featuresOn = features.filter((f) => f.enabled).length;
  const tabs = [
    { id: 'status', label: 'Status', title: 'Updates, Doctor and data storage' },
    { id: 'features', label: 'Features', count: features.length ? `${featuresOn} of ${features.length}` : undefined, title: features.length ? `${featuresOn} of ${features.length} features on` : undefined },
    {
      id: 'migrations',
      label: 'Migrations',
      count: status ? (lookRows.length ? `${lookRows.length} to check` : `${appliedRows.length}`) : undefined,
      tone: lookRows.length ? ('warn' as const) : undefined,
      title: status ? (lookRows.length ? `${lookRows.length} migration(s) need a look` : `${appliedRows.length} migrations applied`) : undefined,
    },
  ];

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

      <SettingsTabs label="Admin" idPrefix="admin" tabs={tabs} active={tab} onChange={setTab} />

      <SettingsTabPanel idPrefix="admin" active={tab} className="space-y-5">
        {tab === 'status' && (
          <>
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

            <MoveDataCard />
          </>
        )}

        {tab === 'features' && (
          <FeatureSwitches
            features={features}
            setFeatures={setFeatures}
            loadError={error !== null}
            onError={setError}
            target={target}
          />
        )}

        {tab === 'migrations' && (
          <div className="bz-card" id="admin-migrations">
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
                {lookRows.length > 0 && (
                  <div className="bx-adm-look">
                    <h4 className="bx-adm-h4">Needs a look <span>{lookRows.length}</span></h4>
                    {migrationTable(lookRows, 'migrations-to-check')}
                  </div>
                )}
                {appliedRows.length > 0 && (
                  <div className="bx-adm-fold">
                    <button
                      type="button"
                      className="bx-adm-foldbtn"
                      aria-expanded={showApplied}
                      aria-controls="admin-migrations-applied"
                      onClick={() => setShowApplied((v) => !v)}
                      data-testid="migrations-show-applied"
                    >
                      <ChevronDown className={`w-4 h-4 ${showApplied ? 'rotate-180' : ''}`} />
                      {showApplied ? `Hide the ${appliedRows.length} applied` : `Show all ${appliedRows.length} applied`}
                    </button>
                    {showApplied && <div id="admin-migrations-applied">{migrationTable(appliedRows, 'migrations-applied')}</div>}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </SettingsTabPanel>
    </div>
  );
}
