/**
 * Calendar Settings Section
 * =========================
 *
 * Two parts:
 *  - Feed: the subscribable calendar of open activities with a due date (copy link, webcal link, filters),
 *    with the time zone and busy hours that every exported event uses.
 *  - Import: drop or paste an .ics file, pick one event, review the suggested attendees and create a
 *    meeting note. Nobody is created or assigned unless ticked here.
 * Downloads of single activities and notes are buttons on the activity card and the note view.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, Copy, FileUp, RefreshCw } from 'lucide-react';
import { SectionHeader } from './SectionHeader';
import PersonPicker from '../../common/PersonPicker';
import { getCalendarInfo, importIcsEvent, previewIcs } from '../../../services/api';
import { feedUrl, isLocalUrl, toWebcal } from '../../../utils/calendar/calendarUrls';
import type { Account, CalendarImportEvent, CalendarImportPreview, CalendarImportResult, CalendarInfo, Person } from '../../../types';
import BxSelect from '../../common/BxSelect';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

interface CalendarSectionProps {
  accounts: Account[];
  persons: Person[];
  onMessage: (message: { type: 'success' | 'error'; text: string }) => void;
}

const errorText = (error: unknown, fallback: string) => {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
};

const card = 'bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5';
const input = 'w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 bg-surface';
const primary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
const secondary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-800 text-sm font-medium hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

export function CalendarSection({ accounts, persons, onMessage }: CalendarSectionProps) {
  const [info, setInfo] = useState<CalendarInfo | null>(null);
  const [feedAccount, setFeedAccount] = useState<number | ''>('');
  const [feedPersonIds, setFeedPersonIds] = useState<number[]>([]);
  const [overdueOnly, setOverdueOnly] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState('');
  useUnsavedInput(!!rawText.trim());
  const [preview, setPreview] = useState<CalendarImportPreview | null>(null);
  const [selectedUid, setSelectedUid] = useState<string>('');
  const [accountId, setAccountId] = useState<number | ''>('');
  const [customerIds, setCustomerIds] = useState<number[]>([]);
  const [personIds, setPersonIds] = useState<number[]>([]);
  const [isSensitive, setIsSensitive] = useState(false);
  const [result, setResult] = useState<CalendarImportResult | null>(null);
  const [busy, setBusy] = useState<'preview' | 'import' | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getCalendarInfo()
      .then(setInfo)
      .catch(() => onMessage({ type: 'error', text: 'Failed to load the calendar settings.' }));
  }, [onMessage]);

  const selectEvent = useCallback((event: CalendarImportEvent | undefined) => {
    setSelectedUid(event?.uid ?? '');
    setCustomerIds(event ? event.suggestions.customers.map((c) => c.id) : []);
    setPersonIds(event ? event.suggestions.people.map((p) => p.id) : []);
    if (event && event.suggestions.account_ids.length === 1) setAccountId((current) => (current === '' ? event.suggestions.account_ids[0] : current));
  }, []);

  const runPreview = async (source: { file?: File | null; rawText?: string }) => {
    setBusy('preview');
    setResult(null);
    try {
      const loaded = await previewIcs(source);
      setPreview(loaded);
      selectEvent(loaded.events[0]);
    } catch (error) {
      setPreview(null);
      onMessage({ type: 'error', text: errorText(error, 'The calendar file could not be read.') });
    } finally {
      setBusy(null);
    }
  };

  const pickFile = (picked: File | undefined | null) => {
    if (!picked) return;
    if (!picked.name.toLowerCase().endsWith('.ics')) {
      onMessage({ type: 'error', text: 'Please choose an .ics file, or paste the calendar text below.' });
      return;
    }
    setFile(picked);
    setRawText('');
    runPreview({ file: picked });
  };

  const reset = () => {
    setFile(null);
    setRawText('');
    setPreview(null);
    setSelectedUid('');
  };

  const doImport = async (allowDuplicate: boolean) => {
    setBusy('import');
    try {
      const imported = await importIcsEvent({ file, rawText }, { uid: selectedUid, accountId: accountId === '' ? null : accountId, customerIds, personIds, isSensitive, allowDuplicate });
      setResult(imported);
      if (imported.created) {
        onMessage({ type: 'success', text: `Created the meeting note "${imported.note.title}".` });
        reset();
      } else {
        await runPreview({ file, rawText });
      }
    } catch (error) {
      onMessage({ type: 'error', text: errorText(error, 'The event could not be imported.') });
    } finally {
      setBusy(null);
    }
  };

  const toggle = (ids: number[], setIds: (ids: number[]) => void, id: number) => setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onMessage({ type: 'success', text: 'Link copied.' });
    } catch {
      onMessage({ type: 'error', text: 'Copy failed, select the link and copy it by hand.' });
    }
  };

  if (!info) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Calendar" description="Put activities and meetings into Outlook or Apple Calendar." />
        <RefreshCw className="w-5 h-5 animate-spin text-apple-gray-400" />
      </div>
    );
  }
  if (!info.enabled) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Calendar" description="Put activities and meetings into Outlook or Apple Calendar." />
        <p className="text-sm text-apple-gray-600">Calendar export and import are switched off. An admin can switch them on in Settings → Admin → Features.</p>
      </div>
    );
  }

  // With a login the address carries the feed token (a calendar app cannot log in); Settings, Security renews it
  const filters = { accountId: feedAccount === '' ? null : feedAccount, personIds: feedPersonIds, overdueOnly, token: info.feed_token };
  const url = feedUrl(info.feed_url, filters);
  const webcal = toWebcal(feedUrl(info.webcal_url, filters));
  const selected = preview?.events.find((e) => e.uid === selectedUid);
  // "Only people on <account>" in the picker when an account is chosen for the feed
  const feedAccountRecord = feedAccount === '' ? undefined : accounts.find((a) => a.id === feedAccount);
  const feedScope = feedAccountRecord && (feedAccountRecord.assigned_persons ?? []).length > 0
    ? { ids: (feedAccountRecord.assigned_persons ?? []).map((p) => p.id), label: feedAccountRecord.name }
    : null;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Calendar"
        description={`Every due activity (and dated note) becomes a busy block from ${info.day_start} to ${info.day_end} on its due date, in ${info.timezone}. Updates replace the event instead of duplicating it.`}
        badge={
          <span className="bx-cs-pill is-on">
            <span className="bx-cs-dot" />
            {info.timezone}
          </span>
        }
      />

      <div className="bx-cs-board space-y-6">

      <div className={`${card} bx-cs-card bx-cs-c7`}>
        <h3 id="sc-calendar-feed" className="text-base font-semibold text-apple-gray-900 mb-1">Calendar feed</h3>
        <p className="text-xs text-apple-gray-500 mb-4">
          Subscribe once and your calendar shows the open activities with a due date (at most {info.feed_limit}). Time zone: {info.timezone} ({info.timezone_from}). Single activities and
          notes have an <CalendarPlus className="inline w-3 h-3" /> button on the activity card and the note view.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="feed-account" className="block text-sm font-medium text-apple-gray-700 mb-1">Account</label>
            <BxSelect id="feed-account" value={feedAccount} onChange={(e) => setFeedAccount(e.target.value ? Number(e.target.value) : '')} className={input}>
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </BxSelect>
          </div>
          <div>
            <label id="feed-person-label" className="block text-sm font-medium text-apple-gray-700 mb-1">People</label>
            <PersonPicker
              variant="field"
              persons={persons}
              selectedIds={feedPersonIds}
              onChange={setFeedPersonIds}
              label="People"
              emptyText="Everyone"
              title="Calendar feed: whose activities?"
              noneMeans="None selected: everyone's activities are included"
              scope={feedScope}
            />
          </div>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-apple-gray-700">
          <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} /> Only overdue activities
        </label>
        <div className="mt-4 space-y-2">
          <code className="bx-cs-copy block bg-apple-gray-100 rounded px-3 py-2 text-xs font-mono text-apple-gray-800 break-all select-all" data-testid="feed-url">{url}</code>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} onClick={() => copy(url)}>
              <Copy className="w-4 h-4" /> Copy link
            </button>
            {isLocalUrl(url) ? (
              <button type="button" className={primary} onClick={() => copy(url)} data-testid="copy-http-link">
                <Copy className="w-4 h-4" /> Copy link for Apple Calendar
              </button>
            ) : (
              <a className={primary} href={webcal}>
                <CalendarPlus className="w-4 h-4" /> Subscribe (Apple Calendar)
              </a>
            )}
            <a className={secondary} href={url} download="bublex-activities.ics">
              Download once
            </a>
          </div>
          <div className="bx-cs-steps space-y-2">
          {info.feed_token && (
            <p className="text-xs text-apple-gray-700" data-testid="feed-token-note">
              This Bublex has a login, so the link ends with a token that lets a calendar app read the feed without the password. Keep the link to yourself; Settings → Security makes a new token.
            </p>
          )}
          {isLocalUrl(url) && (
            <p className="text-xs text-apple-gray-700" data-testid="feed-apple-steps">
              <strong>Apple Calendar:</strong> choose <em>File → New Calendar Subscription…</em>, paste the link above (it starts with <code>http://</code>) and press Subscribe. Do not use a <code>webcal://</code> link for <code>localhost</code>: the Mac then tries <code>https://</code>, which this app does not speak, and the subscription fails.
            </p>
          )}
          {isLocalUrl(url) && (
            <p className="text-xs rounded-md border border-warning bg-warning-light text-warning-dark p-2" data-testid="feed-local-warning">
              This link points at <strong>localhost</strong>, so only a calendar app on this computer can read it. Outlook on the web, Google Calendar and iCloud (in the cloud) cannot subscribe to it. Use <em>Download once</em>, or reach Bublex through a network address (see the Calendar page in the docs).
            </p>
          )}
          <p className="text-xs text-apple-gray-500">
            Outlook: <em>Add calendar → Subscribe from web</em> and paste the link. The link points at this computer, so the calendar app has to run here (or on a computer that can reach it).
          </p>
          </div>
        </div>
      </div>

      <div className={`${card} bx-cs-card bx-cs-c5`}>
        <h3 id="sc-import-event" className="text-base font-semibold text-apple-gray-900 mb-1">Import an event</h3>
        <p className="text-xs text-apple-gray-500 mb-4">Drop an .ics file (an invitation saved from Outlook or Apple Mail) or paste its text to create a meeting note with the date, place and description.</p>
        <div className="space-y-4">
          <div
            role="button"
            tabIndex={0}
            data-testid="ics-dropzone"
            onClick={() => fileInput.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pickFile(e.dataTransfer.files?.[0]);
            }}
            className={`bx-cs-drop flex flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed p-6 cursor-pointer text-center transition-colors ${
              dragging ? 'border-apple-blue-500 bg-apple-blue-50' : 'border-apple-gray-300 hover:bg-apple-gray-50'
            }`}
          >
            <FileUp className="w-6 h-6 text-apple-gray-500" />
            <p className="text-sm text-apple-gray-800">{file ? file.name : 'Drop an .ics file here or click to choose one'}</p>
            <input ref={fileInput} type="file" accept=".ics,text/calendar" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
          </div>
          <div>
            <label htmlFor="ics-paste" className="block text-sm font-medium text-apple-gray-700 mb-1">Or paste the calendar text</label>
            <textarea
              id="ics-paste"
              rows={4}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setFile(null);
                setPreview(null);
              }}
              placeholder={'BEGIN:VCALENDAR\n…'}
              className={`${input} font-mono`}
            />
            <div className="mt-2 flex gap-2">
              <button type="button" className={secondary} disabled={(!file && !rawText.trim()) || busy !== null} onClick={() => runPreview({ file, rawText })}>
                {busy === 'preview' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CalendarPlus className="w-4 h-4" />} Preview
              </button>
              {(file || rawText || preview) && (
                <button type="button" className={secondary} onClick={reset} disabled={busy !== null}>Clear</button>
              )}
            </div>
          </div>

          {preview && (
            <div className="rounded-lg bg-apple-gray-50 p-4 space-y-3" data-testid="ics-preview">
              {preview.events.length > 1 && (
                <div>
                  <label htmlFor="ics-event" className="block text-sm font-medium text-apple-gray-700 mb-1">Event ({preview.events.length} in the file)</label>
                  <BxSelect id="ics-event" value={selectedUid} onChange={(e) => selectEvent(preview.events.find((ev) => ev.uid === e.target.value))} className={input}>
                    {preview.events.map((ev) => (
                      <option key={ev.uid} value={ev.uid}>{`${ev.date ?? 'no date'} · ${ev.summary}`}</option>
                    ))}
                  </BxSelect>
                </div>
              )}
              {selected && (
                <>
                  <div>
                    <p className="text-sm font-semibold text-apple-gray-900">{selected.summary}</p>
                    <p className="text-xs text-apple-gray-600">
                      {selected.start ?? 'no date'}
                      {selected.end && !selected.all_day ? ` – ${selected.end.slice(11)}` : ''}
                      {selected.location ? ` · ${selected.location}` : ''}
                      {selected.attendees.length ? ` · ${selected.attendees.length} attendee(s)` : ''}
                    </p>
                    {selected.recurring && <p className="text-xs text-warning-dark mt-1">Recurring event: only its first date is imported.</p>}
                  </div>
                  {selected.duplicate && (
                    <div className="rounded-md border border-warning bg-warning-light text-warning-dark text-sm p-3">
                      This event was already imported as{' '}
                      <Link className="underline" to={`/?account=${selected.duplicate.account_id}&note=${selected.duplicate.note_id}`}>{selected.duplicate.title}</Link>. Importing again creates a second note.
                    </div>
                  )}
                  {(selected.suggestions.customers.length > 0 || selected.suggestions.people.length > 0) && (
                    <div>
                      <p className="text-sm font-medium text-apple-gray-700">Assign to the note (matches in your data)</p>
                      <div className="mt-1 space-y-1">
                        {selected.suggestions.customers.map((c) => (
                          <label key={`c${c.id}`} className="flex items-center gap-2 text-sm text-apple-gray-800">
                            <input type="checkbox" checked={customerIds.includes(c.id)} onChange={() => toggle(customerIds, setCustomerIds, c.id)} />
                            {c.name} <span className="text-xs text-apple-gray-500">customer contact · {c.matched_address}</span>
                          </label>
                        ))}
                        {selected.suggestions.people.map((p) => (
                          <label key={`p${p.id}`} className="flex items-center gap-2 text-sm text-apple-gray-800">
                            <input type="checkbox" checked={personIds.includes(p.id)} onChange={() => toggle(personIds, setPersonIds, p.id)} />
                            {p.name} <span className="text-xs text-apple-gray-500">person · same name as an attendee</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="flex flex-wrap items-end gap-4">
                    <div className="min-w-[14rem]">
                      <label htmlFor="ics-account" className="block text-sm font-medium text-apple-gray-700 mb-1">Account</label>
                      <BxSelect id="ics-account" value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')} className={input}>
                        <option value="">Default account (General Activities)</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>{a.name}{selected.suggestions.account_ids.includes(a.id) ? ' (suggested)' : ''}</option>
                        ))}
                      </BxSelect>
                    </div>
                    <label className="flex items-center gap-2 text-sm text-apple-gray-700 pb-2">
                      <input type="checkbox" checked={isSensitive} onChange={(e) => setIsSensitive(e.target.checked)} /> Mark as sensitive
                    </label>
                    <button type="button" className={primary} disabled={busy !== null} onClick={() => doImport(!!selected.duplicate)}>
                      {busy === 'import' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CalendarPlus className="w-4 h-4" />}
                      {selected.duplicate ? 'Import again' : 'Create meeting note'}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {result?.created && (
            <div className="rounded-md border border-success bg-success-light text-success-dark text-sm p-3" data-testid="ics-result">
              Created{' '}
              <Link className="underline" to={`/?account=${result.note.account_id}&note=${result.note.note_id}`}>{result.note.title}</Link>
              {result.note.account_name ? ` in ${result.note.account_name}` : ''}.
              {result.suggestions.customers.length + result.suggestions.people.length > 0 && ' Some attendees match but were not assigned.'}
            </div>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}

export default CalendarSection;
