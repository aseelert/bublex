/**
 * The state of Settings → AI → Prompts: the prompt texts, what is saved, the shipped defaults and the custom prompt
 * library. It lives in AISettingsSection (not in the tab), so unsaved edits and the "edited" count on the tab
 * survive switching tabs.
 */
import { useCallback, useEffect, useState } from 'react';
import { getAISettings, updateAISettings, resetAIPrompts, critiquePrompt } from '../../../services/api';
import {
  getCustomPrompts,
  getPromptApplications,
  getPromptAssignments,
  getSystemPrompts,
  type CustomPrompt,
  type PromptApplication,
  type PromptAssignment,
  type SystemPrompt,
} from '../../../services/api/prompts.api';
import { PROMPTS, promptsOf, type PromptField } from '../../../utils/settings/aiPrompts';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

export function useAiPrompts() {
  const [prompts, setPrompts] = useState<Record<PromptField, string> | null>(null);
  const [savedPrompts, setSavedPrompts] = useState<Record<string, string>>({});
  const [savingField, setSavingField] = useState<PromptField | null>(null);
  const [savedField, setSavedField] = useState<PromptField | null>(null);
  const [resettingAll, setResettingAll] = useState(false);
  const [critiquingField, setCritiquingField] = useState<PromptField | null>(null);
  const [critiques, setCritiques] = useState<Partial<Record<PromptField, string>>>({});
  const [restoringField, setRestoringField] = useState<PromptField | null>(null);
  const [error, setError] = useState<string | null>(null);
  // System prompts vs. what has been overwritten (compared with the shipped defaults), plus the custom prompt library.
  const [systemInfo, setSystemInfo] = useState<Record<string, SystemPrompt>>({});
  const [apps, setApps] = useState<PromptApplication[]>([]);
  const [customPrompts, setCustomPrompts] = useState<CustomPrompt[]>([]);
  const [assignments, setAssignments] = useState<PromptAssignment[]>([]);
  useUnsavedInput(!!prompts && Object.entries(prompts).some(([field, text]) => text !== (savedPrompts[field] ?? text)));

  const reloadLibrary = useCallback(async () => {
    // Independent calls: one failing (e.g. a backend that predates /prompts/system) must not
    // take the custom prompts and assignments down with it.
    const [system, a, custom, assigned] = await Promise.allSettled([
      getSystemPrompts(), getPromptApplications(), getCustomPrompts(), getPromptAssignments(),
    ]);
    if (system.status === 'fulfilled') setSystemInfo(Object.fromEntries(system.value.map((sp) => [sp.field, sp])));
    if (a.status === 'fulfilled') setApps(a.value);
    if (custom.status === 'fulfilled') setCustomPrompts(custom.value);
    if (assigned.status === 'fulfilled') setAssignments(assigned.value);
    const failed = [system, a, custom, assigned].filter((r) => r.status === 'rejected');
    if (failed.length > 0) {
      console.error('Failed to load prompt library', failed);
      setError(
        system.status === 'rejected'
          ? 'Prompt details could not be loaded. The backend is probably running an older version — restart it to enable overwritten markers and defaults.'
          : 'Part of the prompt library could not be loaded.'
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const settings = await getAISettings();
        if (!cancelled) {
          setPrompts(promptsOf(settings));
          setSavedPrompts(promptsOf(settings));
        }
        if (!cancelled) await reloadLibrary();
      } catch (err) {
        if (!cancelled) setError('Failed to load prompts');
        console.error('Failed to load AI prompts', err);
      }
    })();
    return () => { cancelled = true; };
  }, [reloadLibrary]);

  /** Which AI application a system prompt belongs to; falls back to the applications list. */
  const applicationOf = (field: PromptField): string | undefined =>
    systemInfo[field]?.application ?? apps.find((app) => app.builtin.some((b) => b.field === field))?.key;
  const isOverwritten = (field: PromptField) => {
    const info = systemInfo[field];
    return !!info && (savedPrompts[field] ?? info.body) !== info.default_body;
  };
  const overwrittenCount = PROMPTS.filter((m) => isOverwritten(m.field)).length;

  const setValue = (field: PromptField, value: string) => setPrompts((prev) => (prev ? { ...prev, [field]: value } : prev));

  const save = async (field: PromptField) => {
    if (!prompts) return;
    setSavingField(field);
    setError(null);
    try {
      await updateAISettings({ [field]: prompts[field] });
      setSavedPrompts((prev) => ({ ...prev, [field]: prompts[field] }));
      reloadLibrary();
      setSavedField(field);
      setTimeout(() => setSavedField((cur) => (cur === field ? null : cur)), 2000);
    } catch (err) {
      setError('Failed to save prompt');
      console.error('Failed to save prompt', err);
    } finally {
      setSavingField((cur) => (cur === field ? null : cur));
    }
  };

  const resetAll = async () => {
    setResettingAll(true);
    setError(null);
    try {
      const settings = await resetAIPrompts();
      setPrompts(promptsOf(settings));
      setSavedPrompts(promptsOf(settings));
      setCritiques({});
      reloadLibrary();
    } catch (err) {
      setError('Failed to reset prompts');
      console.error('Failed to reset prompts', err);
    } finally {
      setResettingAll(false);
    }
  };

  const restoreDefault = async (field: PromptField) => {
    const info = systemInfo[field];
    if (!info) return;
    setRestoringField(field);
    setError(null);
    try {
      await updateAISettings({ [field]: info.default_body });
      setPrompts((prev) => (prev ? { ...prev, [field]: info.default_body } : prev));
      setSavedPrompts((prev) => ({ ...prev, [field]: info.default_body }));
      await reloadLibrary();
    } catch (err) {
      setError('Failed to restore the default prompt');
      console.error('Failed to restore default prompt', err);
    } finally {
      setRestoringField((cur) => (cur === field ? null : cur));
    }
  };

  const critique = async (field: PromptField) => {
    if (!prompts) return;
    setCritiquingField(field);
    setError(null);
    try {
      const { critique: text } = await critiquePrompt(prompts[field]);
      setCritiques((prev) => ({ ...prev, [field]: text }));
    } catch (err) {
      setError('Failed to critique prompt');
      console.error('Failed to critique prompt', err);
    } finally {
      setCritiquingField((cur) => (cur === field ? null : cur));
    }
  };

  const dismissCritique = (field: PromptField) => setCritiques((prev) => ({ ...prev, [field]: undefined }));

  return {
    prompts, savedPrompts, systemInfo, apps, customPrompts, assignments,
    savingField, savedField, resettingAll, critiquingField, critiques, restoringField,
    error, setError, overwrittenCount,
    applicationOf, isOverwritten, setValue, save, resetAll, restoreDefault, critique, dismissCritique, reloadLibrary,
  };
}

export type AiPromptsState = ReturnType<typeof useAiPrompts>;
