import { useCallback, useEffect, useState } from 'react';
import type { Account } from '../../../types';
import { createNote, getPlaybooks, runPlaybook, type Playbook, type PlaybookResult } from '../../../services/api';
import { errorText, localDate } from '../../personal-sources/shared';
import { composeRequest, playbookLabel } from './playbookUtils';
import { useAccountGuard } from './useAccountGuard';
import { useCancelableRequest } from '../../../hooks/useCancelableRequest';
import { isAiStopped } from '../../../utils/ai/aiStop';

/** The playbook buttons of the overview card: the list, the input form, the run and saving the draft as a note. */
export function usePlaybooks(account: Account) {
  const accountId = account.id;
  const isCurrent = useAccountGuard(accountId);
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [goal, setGoal] = useState('');
  const [topic, setTopic] = useState('');
  const [notes, setNotes] = useState('');
  const [people, setPeople] = useState<number[]>([]);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<PlaybookResult | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const request = useCancelableRequest(); // the Stop button next to the running playbook

  useEffect(() => {
    let cancelled = false;
    getPlaybooks()
      .then((r) => { if (!cancelled) setPlaybooks(r.playbooks); })
      .catch(() => { if (!cancelled) setPlaybooks([]); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!busy) return;
    setElapsed(0);
    const t = window.setInterval(() => setElapsed((x) => x + 1), 1000);
    return () => window.clearInterval(t);
  }, [busy]);

  const toggle = (name: string, defaultTopic?: string) => {
    setOpen(open === name ? null : name);
    setResult(null);
    setError('');
    if (!topic && defaultTopic) setTopic(defaultTopic);
  };

  const play = async (skill: string) => {
    if (busy) return;
    setBusy(skill);
    setResult(null);
    setSaved(false);
    setError('');
    const signal = request.start();
    try {
      const attendees = (account.assigned_customers ?? []).filter((c) => people.includes(c.id)).map((c) => ({ name: c.name, title: c.title }));
      const form = playbooks.find((p) => p.name === skill)?.form;
      const res = await runPlaybook(accountId, skill, form === 'offering'
        ? composeRequest({ goal: '', attendees: [], topic, notes, form })  // an offering: only the pasted text and the topic
        : composeRequest({ goal, attendees, topic, notes }), signal);
      if (isCurrent(accountId)) setResult(res);
    } catch (e) {
      if (isAiStopped(e)) return; // stopped: the form stays as it was, no result, no error
      if (isCurrent(accountId)) setError(errorText(e, 'No answer. Is Ollama running?'));
    } finally {
      if (isCurrent(accountId) && !signal.aborted) setBusy(null);
    }
  };
  const stop = () => { request.stop(); setBusy(null); };

  const save = useCallback(async () => {
    if (!result || saving || saved) return;
    setSaving(true);
    setError('');
    try {
      await createNote({
        account_id: accountId,
        title: `Playbook · ${playbookLabel(result.skill)} · ${localDate()}`,
        content: `${result.output.trim()}\n\n---\nPlaybook: ${result.skill}${result.request ? ` · Request: ${result.request}` : ''}`,
        meeting_type: 'internal',
        assigned_person_ids: [],
        tags: ['playbook', result.skill],
      });
      if (isCurrent(accountId)) setSaved(true);
    } catch (e) {
      if (isCurrent(accountId)) setError(errorText(e, 'Could not save the note.'));
    } finally {
      if (isCurrent(accountId)) setSaving(false);
    }
  }, [result, saving, saved, accountId, isCurrent]);

  return {
    playbooks, open, setOpen, toggle,
    goal, setGoal, topic, setTopic, notes, setNotes, people, setPeople, filter, setFilter,
    busy, result, saved, saving, error, elapsed, play, save, stop,
  };
}

export type PlaybooksState = ReturnType<typeof usePlaybooks>;
