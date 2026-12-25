/** Open activities in a task app: choose the app and a list, look at the preview, start. Rules: backend app/services/task_sync.py. */
import { useCallback, useEffect, useState } from 'react';
import { ListTodo } from 'lucide-react';
import {
  createTaskList, deleteTodoistToken, getTaskLists, getTaskSync, makeMissingTasks, previewTaskSync, runTaskSync, saveTaskSync, setTodoistToken,
  type TaskCounts, type TaskList, type TaskPreview, type TaskProvider, type TaskSyncState,
} from '../../../../services/api';
import { useOptInFeature } from '../../../../hooks/useFeatureFlags';
import { maskAccountText } from '../../../../utils/account/accountMask';
import { describeCounts } from '../../../../utils/connections/taskCounts';
import { getErrorMessage } from '../../../../utils/errorHandler';
import AiBubbles from '../../../common/AiBubbles';
import BxSelect from '../../../common/BxSelect';
import { showToast } from '../../../common/Toast';
import ConnectionCard, { inputClass } from './ConnectionCard';
import MicrosoftSignIn from './MicrosoftSignIn';

const APPS: Record<TaskProvider, string> = { todoist: 'Todoist', microsoft: 'Microsoft To Do', reminders: 'Apple Reminders' };
const KIND: Record<string, string> = {
  create: 'New task', update: 'Change task', close: 'Tick off task', reopen: 'Open task again', done_here: 'Complete in Bublex', open_here: 'Open again in Bublex',
};
const NEW_LIST = '+new';

export default function TasksCard() {
  const on = useOptInFeature('task_sync');
  const [state, setState] = useState<TaskSyncState | null>(null);
  const [lists, setLists] = useState<TaskList[] | null>(null);
  const [preview, setPreview] = useState<TaskPreview | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const act = useCallback(async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try { await fn(); } catch (e) { setError(getErrorMessage(e)); }
    setBusy('');
  }, []);
  const load = useCallback(async () => setState(await getTaskSync()), []);
  useEffect(() => { if (on) void act('Reading the settings', load); }, [on, act, load]);

  const provider = state?.provider ?? null;
  const signedIn = !!state?.signed_in;
  useEffect(() => {
    setLists(null);
    if (on && signedIn && (provider === 'todoist' || provider === 'microsoft')) void act('Reading your lists', async () => setLists(await getTaskLists()));
  }, [on, signedIn, provider, act]);

  const save = (changes: Partial<TaskSyncState>) => act('Saving', async () => { setPreview(null); setState(await saveTaskSync(changes)); });
  const chooseList = (id: string) => {
    if (id === NEW_LIST) {
      void act('Making the list', async () => {
        const made = await createTaskList('Bublex');
        setLists((all) => [...(all ?? []), made]);
        setPreview(null);
        setState(await saveTaskSync({ target: made }));
      });
      return;
    }
    const list = lists?.find((l) => l.id === id);
    if (list) void save({ target: list });
  };
  const start = () => act('Syncing', async () => {
    setState(await saveTaskSync({ started: true }));
    setPreview(null);
    if (provider !== 'reminders') await sync();
    else showToast('Started. The Mac app syncs every five minutes, or at once with Capture → Sync Reminders Now.', 'success');
  });
  const sync = async () => {
    try {
      const r = await runTaskSync();
      showToast(`${describeCounts(r.counts)}${r.remaining ? ` ${r.remaining} more follow in the next sync.` : ''}`, 'success');
    } finally { await load(); }
  };
  const linkChanged = useCallback(() => { void load(); }, [load]);

  const ready = signedIn && !!state?.target;
  return (
    <ConnectionCard id="sc-task-sync" flag="task_sync" title="Tasks" icon={<ListTodo className="w-4 h-4" />}
      text="Your open activities in one list of Todoist, Microsoft To Do or Apple Reminders. Ticking one off counts in both. Title, date and account name are sent, never the description.">
      {!state ? (error ? <p className="text-sm text-error" role="alert">{error}</p> : <AiBubbles variant="field" label="Reading the settings" />) : (
        <div className="flex flex-col gap-4">
          <label className="text-sm text-apple-gray-800">Task app
            <BxSelect className={`${inputClass} mt-1`} aria-label="Task app" value={provider ?? ''} disabled={!!busy} onChange={(e) => save({ provider: e.target.value as TaskProvider })}>
              {!provider && <option value="">Choose…</option>}
              {(Object.keys(APPS) as TaskProvider[]).map((p) => <option key={p} value={p}>{APPS[p]}</option>)}
            </BxSelect>
          </label>

          {provider === 'microsoft' && <MicrosoftSignIn feature="task_sync" onChange={linkChanged} />}
          {provider === 'todoist' && (signedIn ? (
            <div className="flex items-center gap-3 text-sm text-apple-gray-800">
              <span>Connected to Todoist.</span>
              <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => act('Removing the token', async () => { await deleteTodoistToken(); await load(); })}>Remove token</button>
            </div>
          ) : (
            <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void act('Checking the token', async () => { setState(await setTodoistToken(token)); setToken(''); }); }}>
              <label className="text-sm text-apple-gray-800 flex-1 min-w-[220px]">API token (Todoist → Settings → Integrations → Developer)
                <input type="password" autoComplete="off" className={`${inputClass} mt-1`} value={token} onChange={(e) => setToken(e.target.value)} />
              </label>
              <button type="submit" className="btn btn-primary" disabled={!!busy || token.trim().length < 10}>Connect</button>
            </form>
          ))}
          {provider === 'reminders' && <p className="text-sm text-apple-gray-700">The Bublex Mac app keeps a list called <strong>Bublex</strong> in the Reminders app, every five minutes while it runs.</p>}

          {signedIn && lists && (
            <label className="text-sm text-apple-gray-800">List
              <BxSelect className={`${inputClass} mt-1`} aria-label="List" value={state.target?.id ?? ''} disabled={!!busy} onChange={(e) => chooseList(e.target.value)}>
                {!state.target && <option value="">Choose…</option>}
                {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                <option value={NEW_LIST}>Make a new list called Bublex</option>
              </BxSelect>
            </label>
          )}

          {provider && (
            <div className="flex flex-col gap-2 text-sm text-apple-gray-800">
              <label className="flex items-center gap-2"><input type="checkbox" checked={state.only_due} disabled={!!busy} onChange={(e) => save({ only_due: e.target.checked })} /> Only activities with a due date</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={state.include_personal} disabled={!!busy} onChange={(e) => save({ include_personal: e.target.checked })} /> Also activities of personal accounts</label>
            </div>
          )}

          {ready && (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className={`btn ${state.started ? 'btn-secondary' : 'btn-primary'}`} disabled={!!busy} onClick={() => act('Comparing', async () => setPreview(await previewTaskSync()))}>Preview</button>
              {state.started && provider !== 'reminders' && <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => act('Syncing', sync)}>Sync now</button>}
              {state.started && <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => save({ started: false })}>Stop</button>}
              <span className="text-xs text-apple-gray-600">{state.started ? 'Runs every five minutes.' : 'Nothing is sent before you start it.'}</span>
            </div>
          )}

          {busy && <AiBubbles variant="field" label={busy} />}
          {error && <p className="text-sm text-error" role="alert">{error}</p>}
          {!busy && !error && state.last && <LastResult last={state.last} />}

          {preview && !busy && (
            <div className="flex flex-col gap-3 border-t border-apple-gray-200 pt-3">
              <p className="text-sm text-apple-gray-800" role="status">{describeCounts(preview.counts)}</p>
              {preview.changes.length > 0 && (
                <ul className="max-h-64 overflow-y-auto border border-apple-gray-200 rounded-lg divide-y divide-apple-gray-100 text-sm" aria-label="Changes in the next sync">
                  {preview.changes.map((c, i) => (
                    <li key={i} className="px-3 py-2 flex gap-3">
                      <span className="w-36 flex-shrink-0 text-apple-gray-600">{KIND[c.kind]}</span>
                      <span className="min-w-0 break-words text-apple-gray-900">{c.title}<span className="text-apple-gray-600"> · {maskAccountText(c.account)}{c.due && ` · ${c.due.split('-').reverse().join('.')}`}</span></span>
                    </li>
                  ))}
                  {preview.more > 0 && <li className="px-3 py-2 text-apple-gray-600">and {preview.more} more</li>}
                </ul>
              )}
              {preview.missing > 0 && (
                <p className="text-sm text-apple-gray-700">{preview.missing} {preview.missing === 1 ? 'task is' : 'tasks are'} missing in {APPS[provider!]}. The activities stay open here.{' '}
                  <button type="button" className="text-primary underline" onClick={() => act('Saving', async () => { setState(await makeMissingTasks()); setPreview(await previewTaskSync()); })}>Make them again</button>
                </p>
              )}
              {!state.started && <button type="button" className="btn btn-primary self-start" onClick={start}>Start the sync</button>}
            </div>
          )}
        </div>
      )}
    </ConnectionCard>
  );
}

function LastResult({ last }: { last: NonNullable<TaskSyncState['last']> }) {
  const when = new Date(last.at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  if (last.error) return <p className="text-sm text-error" role="alert">Last sync {when}: {last.error}</p>;
  return (
    <p className="text-sm text-apple-gray-600">Last sync {when}: {describeCounts(last.counts as TaskCounts)}
      {!!last.remaining && ` ${last.remaining} more follow.`}{!!last.failed_count && ` ${last.failed_count} failed: ${last.failed?.[0] ?? ''}`}</p>
  );
}
