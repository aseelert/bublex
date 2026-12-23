/**
 * Activities Settings Section
 * ===========================
 *
 * Auto-archive of old completed activities: the rules, a live preview of how many activities
 * are eligible right now, "Run now", the summary of the last run and "Restore all auto-archived".
 * The switch is on by default, so the first run on an existing database can archive many
 * activities; the last-run summary and the restore button are deliberately easy to find.
 */
import { useCallback, useEffect, useState } from 'react';
import { ArchiveRestore, Play, RefreshCw } from 'lucide-react';
import { SectionHeader } from './SectionHeader';
import { parseServerDate } from '../../activities/activityUtils';
import { getActivitySettings, updateActivitySettings, runAutoArchiveNow, restoreAutoArchived } from '../../../services/api';
import type { ActivitySettings } from '../../../types';

const MIN_DAYS = 7;
const MAX_DAYS = 3650;

type ThresholdField = 'stale_account_days' | 'stale_opportunity_days' | 'due_soon_days';

/** Same ranges as the server (backend/app/api/activity_settings.py). */
const THRESHOLDS: Array<{ field: ThresholdField; label: string; help: string; min: number; max: number }> = [
  { field: 'stale_account_days', label: 'Stale account after (days)', help: 'An account whose newest note is older than this shows up as stale. The default "General Activities" account and accounts without notes are skipped.', min: 7, max: 730 },
  { field: 'stale_opportunity_days', label: 'Stale opportunity after (days)', help: 'An open opportunity that was not checked for longer than this (or never) shows up as stale. Same rule as the pipeline summary.', min: 1, max: 365 },
  { field: 'due_soon_days', label: 'Due soon window (days)', help: 'Open activities due within this many days are listed as due soon.', min: 1, max: 30 },
];

interface ActivitiesSectionProps {
  onMessage: (message: { type: 'success' | 'error'; text: string } | null) => void;
}

const countActivities = (count: number, kind = '') => `${count} ${kind ? `${kind} ` : ''}${count === 1 ? 'activity' : 'activities'}`;

export function ActivitiesSection({ onMessage }: ActivitiesSectionProps) {
  const [settings, setSettings] = useState<ActivitySettings | null>(null);
  const [daysInput, setDaysInput] = useState('90');
  const [thresholdInputs, setThresholdInputs] = useState<Record<ThresholdField, string>>({
    stale_account_days: '30',
    stale_opportunity_days: '14',
    due_soon_days: '7',
  });
  const [busy, setBusy] = useState<'run' | 'restore' | 'save' | null>(null);

  const load = useCallback(async () => {
    try {
      const loaded = await getActivitySettings();
      setSettings(loaded);
      setDaysInput(String(loaded.auto_archive_days));
      syncThresholds(loaded);
    } catch (error) {
      console.error('Failed to load activity settings:', error);
      onMessage({ type: 'error', text: 'Failed to load the activity settings.' });
    }
  }, [onMessage]);

  useEffect(() => {
    load();
  }, [load]);

  const syncThresholds = (loaded: ActivitySettings) =>
    setThresholdInputs({
      stale_account_days: String(loaded.stale_account_days),
      stale_opportunity_days: String(loaded.stale_opportunity_days),
      due_soon_days: String(loaded.due_soon_days),
    });

  const save = async (update: Parameters<typeof updateActivitySettings>[0]) => {
    setBusy('save');
    try {
      const saved = await updateActivitySettings(update);
      setSettings(saved);
      setDaysInput(String(saved.auto_archive_days));
      syncThresholds(saved);
      onMessage({ type: 'success', text: 'Saved.' });
    } catch (error) {
      console.error('Failed to save activity settings:', error);
      onMessage({ type: 'error', text: 'Failed to save the activity settings.' });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const commitDays = () => {
    if (!settings) return;
    const days = Number(daysInput);
    if (!Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) {
      onMessage({ type: 'error', text: `Enter a whole number of days between ${MIN_DAYS} and ${MAX_DAYS}.` });
      setDaysInput(String(settings.auto_archive_days));
      return;
    }
    if (days === settings.auto_archive_days) onMessage(null); // an earlier "enter a number" is settled
    else save({ auto_archive_days: days });
  };

  const commitThreshold = (field: ThresholdField, min: number, max: number) => {
    if (!settings) return;
    const value = Number(thresholdInputs[field]);
    if (!Number.isInteger(value) || value < min || value > max) {
      onMessage({ type: 'error', text: `Enter a whole number of days between ${min} and ${max}.` });
      syncThresholds(settings);
      return;
    }
    if (value === settings[field]) onMessage(null);
    else save({ [field]: value });
  };

  const runNow = async () => {
    setBusy('run');
    try {
      const { archived } = await runAutoArchiveNow();
      onMessage({ type: 'success', text: archived === 0 ? 'Nothing to archive.' : `Archived ${countActivities(archived)}.` });
      await load();
    } catch (error) {
      console.error('Failed to run auto-archive:', error);
      onMessage({ type: 'error', text: 'Failed to run auto-archive.' });
    } finally {
      setBusy(null);
    }
  };

  const restoreAll = async () => {
    setBusy('restore');
    try {
      const { restored } = await restoreAutoArchived();
      onMessage({
        type: 'success',
        text: restored === 0 ? 'No auto-archived activities to restore.' : `Restored ${restored} ${restored === 1 ? 'activity' : 'activities'}; they will not be auto-archived again.`,
      });
      await load();
    } catch (error) {
      console.error('Failed to restore auto-archived activities:', error);
      onMessage({ type: 'error', text: 'Failed to restore the auto-archived activities.' });
    } finally {
      setBusy(null);
    }
  };

  if (!settings) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Activities" description="Archive finished activities automatically." />
        <RefreshCw className="w-5 h-5 animate-spin text-apple-gray-400" />
      </div>
    );
  }

  const eligibleWhat = settings.auto_archive_include_cancelled ? 'completed or cancelled' : 'completed';
  const lastRun = settings.last_auto_archive_at ? parseServerDate(settings.last_auto_archive_at).toLocaleString() : null;
  const lastCount = settings.last_auto_archive_count ?? 0;

  const eligible = settings.eligible_count;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Activities"
        description="Archive finished activities automatically so lists and the board stay focused on open work."
        badge={
          <span className={`bx-cs-pill ${settings.auto_archive_enabled ? 'is-on' : 'is-off'}`}>
            <span className="bx-cs-dot" />
            {settings.auto_archive_enabled ? `Auto-archive on, ${settings.auto_archive_days} days` : 'Auto-archive off'}
          </span>
        }
      />

      <div className="bx-cs-board space-y-6">
        <div className="bx-cs-card bx-cs-c7 bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
          <h3 id="sc-auto-archive" className="text-base font-semibold text-apple-gray-900 mb-4">Auto-archive</h3>

          <div className="space-y-4 bx-cs-rows">
            <div className="bx-cs-row flex items-center justify-between gap-4">
              <div>
                <label className="text-sm font-medium text-apple-gray-700">Archive completed activities automatically</label>
                <p className="text-xs text-apple-gray-500">
                  Runs once a day (after the nightly backup) and when the app starts. Open and in-progress activities and recurring templates are never touched.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.auto_archive_enabled}
                aria-label="Archive completed activities automatically"
                disabled={busy !== null}
                onClick={() => save({ auto_archive_enabled: !settings.auto_archive_enabled })}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                  settings.auto_archive_enabled ? 'bg-apple-blue-600' : 'bg-apple-gray-300'
                }`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings.auto_archive_enabled ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>

            <div className="bx-cs-row">
              <div>
                <label htmlFor="auto-archive-days" className="block text-sm font-medium text-apple-gray-700 mb-1">
                  Archive after (days)
                </label>
                <p className="text-xs text-apple-gray-500 mt-1">
                  Counted from when the activity was completed (minimum {MIN_DAYS}). Archived activities can always be unarchived by hand, completed ones included.
                </p>
              </div>
              <input
                id="auto-archive-days"
                type="number"
                min={MIN_DAYS}
                max={MAX_DAYS}
                value={daysInput}
                disabled={busy !== null}
                onChange={(e) => setDaysInput(e.target.value)}
                onBlur={commitDays}
                onKeyDown={(e) => e.key === 'Enter' && commitDays()}
                className="bx-cs-num w-32 px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              />
            </div>

            <label className="bx-cs-row flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.auto_archive_include_cancelled}
                disabled={busy !== null}
                onChange={(e) => save({ auto_archive_include_cancelled: e.target.checked })}
                className="mt-0.5 bx-cs-check"
              />
              <span>
                <span className="block text-sm font-medium text-apple-gray-700">Also archive cancelled activities</span>
                <span className="block text-xs text-apple-gray-500">Cancelling records no date, so the date of their last change is used.</span>
              </span>
            </label>

            <div className="bx-cs-summary flex flex-wrap items-center gap-3 p-3 bg-apple-gray-50 rounded-lg">
              <p className="text-sm text-apple-gray-800 flex-1 min-w-[16rem]" data-testid="auto-archive-preview">
                <span className="font-semibold">{countActivities(eligible, eligibleWhat)}</span>{' '}
                {eligible === 1 ? 'is' : 'are'} currently eligible.
              </p>
              <button
                type="button"
                onClick={runNow}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                title="Archive the eligible activities now"
              >
                {busy === 'run' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                Run now
              </button>
            </div>
          </div>
        </div>

        <div className="bx-cs-card bx-cs-c5 bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
          <h3 id="sc-auto-archive-last-run" className="text-base font-semibold text-apple-gray-900 mb-4">Last run</h3>
          <div className="bx-cs-tiles">
            <div className="bx-cs-tile is-mint">
              <b>{lastCount}</b>
              <span>archived last run</span>
            </div>
            <div className="bx-cs-tile is-butter">
              <b>{settings.auto_archived_count}</b>
              <span>auto-archived now</span>
            </div>
          </div>
          {lastRun ? (
            <div className="space-y-1 mt-3">
              <p className="text-sm text-apple-gray-800">
                <span className="font-medium">{lastRun}</span>: archived {countActivities(lastCount)}.
              </p>
              {lastCount > 0 && (
                <p className="text-xs text-apple-gray-500">
                  They are hidden from the lists. Open Activities and switch on <span className="font-medium">Show archived</span> to see them, labelled
                  &quot;Auto-archived&quot;. Activities you archived yourself are never touched.
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-apple-gray-500 mt-3">The job has not run yet.</p>
          )}

          <div className="mt-4 pt-4 border-t border-apple-gray-200 flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[12rem]">
              <p className="text-sm font-medium text-apple-gray-800">
                {countActivities(settings.auto_archived_count)} currently auto-archived
              </p>
              <p className="text-xs text-apple-gray-500">
                Not what you wanted? Restore them all; they are marked so they are not archived again. You can also unarchive single activities by hand at any time.
              </p>
            </div>
            <button
              type="button"
              onClick={restoreAll}
              disabled={busy !== null || settings.auto_archived_count === 0}
              className="bx-cs-soft inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-800 text-sm font-medium hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy === 'restore' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ArchiveRestore className="w-4 h-4" />}
              Restore all auto-archived
            </button>
          </div>
        </div>

        <div className="bx-cs-card bx-cs-c12 bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
          <h3 id="sc-today-notifications" className="text-base font-semibold text-apple-gray-900 mb-1">Today &amp; notifications</h3>
          <p className="text-xs text-apple-gray-500 mb-4">
            When the Today page and the notification bell point out an account, an opportunity or an activity. Takes effect at the next reload of the list.
          </p>
          <div className="space-y-4 bx-cs-rows">
            {THRESHOLDS.map(({ field, label, help, min, max }) => (
              <div key={field} className="bx-cs-row">
                <div>
                  <label htmlFor={`threshold-${field}`} className="block text-sm font-medium text-apple-gray-700 mb-1">
                    {label}
                  </label>
                  <p className="text-xs text-apple-gray-500 mt-1">
                    {help} ({min} to {max})
                  </p>
                </div>
                <input
                  id={`threshold-${field}`}
                  type="number"
                  min={min}
                  max={max}
                  value={thresholdInputs[field]}
                  disabled={busy !== null}
                  onChange={(e) => setThresholdInputs((prev) => ({ ...prev, [field]: e.target.value }))}
                  onBlur={() => commitThreshold(field, min, max)}
                  onKeyDown={(e) => e.key === 'Enter' && commitThreshold(field, min, max)}
                  className="bx-cs-num w-32 px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="bx-cs-card bx-cs-c12 bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
          <h3 id="sc-desktop-notifications" className="text-base font-semibold text-apple-gray-900 mb-1">Desktop notifications</h3>
          <p className="text-xs text-apple-gray-500 mb-3">
            The Bublex Mac app can show the items above as native macOS notifications while it runs. It checks every 15 minutes and posts
            one grouped notification for items it has not announced yet. Dismissed and snoozed items stay quiet, and only titles are shown
            (sensitive notes never show content). A click opens Today or the item.
          </p>
          <ul className="text-xs text-apple-gray-500 list-disc pl-5 space-y-1">
            <li>Switch it on or off, or send a test, from the Bublex menu bar item: <span className="font-medium">Desktop Notifications</span>.</li>
            <li>Quiet hours (default 22:00 to 07:00) and the number of titles per notification are in the Mac app&apos;s Settings, General.</li>
            <li>This setting lives in the Mac app, so this page cannot show whether it is on. In a browser nothing is sent.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

export default ActivitiesSection;
