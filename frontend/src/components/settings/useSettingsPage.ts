import { useEffect, useState, useRef, useCallback } from 'react';
import { SECTION_LISTS } from './sectionData';
import { sectionFromSearch } from './sectionUrl';
import { findInstalledModel, sameModel } from '../../utils/models';
import { archiveWithUndo } from '../archive/archiveWithUndo';
import {
  getAISettings,
  updateAISettings,
  resetAIPrompts,
  checkOllamaStatus,
  testOllamaConnection,
  getRecommendedModels,
  pullModel,
  deleteModel,
  getAccounts,
  createAccount,
  updateAccount,
  deleteAccount,
  getPersons,
  createPerson,
  updatePerson,
  deletePerson,
  updatePersonAccounts,
  getCustomers,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  updateCustomerAccounts,
  getAllImages,
  deleteImage,
  getClusters,
  createCluster,
  updateCluster,
  deleteCluster,
  getClusterAccounts,
  getRoles,
  createRole,
  updateRole,
  deleteRole,
  getRolePersons,
  getProductHighlights,
  createProductHighlight,
  updateProductHighlight,
  deleteProductHighlight,
  getBackupSettings,
  updateBackupSettings,
  runBackupNow,
  listAvailableBackups,
  type OllamaConnectionStatus,
  type RecommendedModel,
  type ImageInfo,
  type ProductHighlight,
} from '../../services/api';
import type { Account, Person, Cluster, Role, CustomerWithAccounts, BackupSettings, BackupRunResponse, BackupFileInfo } from '../../types';
import { getErrorMessage } from '../../utils/errorHandler';
import { oneAtATime } from '../../utils/oneAtATime';
import { checkDuplicates, type DuplicateCheckRequest, type DuplicateKind, type DuplicateMatch } from '../../services/api/duplicates.api';
import { matchesToWarnAbout } from '../../utils/duplicates/duplicateWarning';

export type SettingsSection =
  | 'overview'
  | 'appearance'
  | 'admin'
  | 'about'
  | 'mcp'
  | 'linkedin'
  | 'webhooks'
  | 'connections'
  | 'ai'
  | 'accounts'
  | 'persons'
  | 'customers'
  | 'clusters'
  | 'roles'
  | 'opportunities'
  | 'activities'
  | 'email-capture'
  | 'my-sources'
  | 'calendar'
  | 'voice-notes'
  | 'product-highlights'
  | 'images'
  | 'statistics'
  | 'products'
  | 'archive'
  | 'debug'
  | 'debug-monitoring'
  | 'debug-docs'
  | 'debug-frontend'
  | 'databases'
  | 'databases-sqlite'
  | 'databases-milvus'
  | 'backup'
  | 'sponsorship'
  | 'security'
  | 'import-export';

function initialSection(): SettingsSection {
  return sectionFromSearch(window.location.search);
}

/** The URL id of a section: the sub-pages of Debug and Databases share their parent's link. */
function urlSection(section: SettingsSection): string | null {
  if (section === 'overview') return null;
  if (section.startsWith('debug')) return 'debug';
  if (section.startsWith('databases')) return 'databases';
  return section;
}

export function useSettingsPage() {
  const [activeSection, setActiveSection] = useState<SettingsSection>(initialSection);

  // Keep ?section= in step with the section on screen, so a reload or a copied link stays on it.
  useEffect(() => {
    const url = new URL(window.location.href);
    const wanted = urlSection(activeSection);
    if (wanted) url.searchParams.set('section', wanted);
    else url.searchParams.delete('section');
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
  }, [activeSection]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [ollamaStatus, setOllamaStatus] = useState<OllamaConnectionStatus | null>(null);
  const [testing, setTesting] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [ollamaUrl, setOllamaUrl] = useState('');
  const [chatModel, setChatModel] = useState('');
  const [embeddingModel, setEmbeddingModel] = useState('');
  const [rewritePromptDe, setRewritePromptDe] = useState('');
  const [rewritePromptEn, setRewritePromptEn] = useState('');
  const [summaryPrompt, setSummaryPrompt] = useState('');
  const [recommendedModels, setRecommendedModels] = useState<RecommendedModel[]>([]);
  const [downloadingModel, setDownloadingModel] = useState<string | null>(null);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [persons, setPersons] = useState<Person[]>([]);
  const [customers, setCustomers] = useState<CustomerWithAccounts[]>([]);
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [clusterAccounts, setClusterAccounts] = useState<Record<number, Account[]>>({});
  const [roles, setRoles] = useState<Role[]>([]);
  const [rolePersons, setRolePersons] = useState<Record<number, Person[]>>({});
  const [productHighlights, setProductHighlights] = useState<ProductHighlight[]>([]);
  const [images, setImages] = useState<ImageInfo[]>([]);
  const [deletingImageId, setDeletingImageId] = useState<string | null>(null);
  const [debugExpanded, setDebugExpanded] = useState(false);
  const [databasesExpanded, setDatabasesExpanded] = useState(() => activeSection.startsWith('databases'));

  const [backupSettings, setBackupSettings] = useState<BackupSettings | null>(null);
  const [runningBackup, setRunningBackup] = useState(false);
  const [backupResult, setBackupResult] = useState<BackupRunResponse | null>(null);
  const [availableBackups, setAvailableBackups] = useState<BackupFileInfo[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);

  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    /** Says what the button does, e.g. "Delete". */
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  const initialLoadComplete = useRef(false);
  // What the server has: auto-save sends only what differs, never the text it has just loaded
  const stored = useRef<Record<string, string>>({});
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadAccounts = useCallback(async () => {
    try {
      const data = await getAccounts({ exclude_personal: false });
      setAccounts(data);
    } catch (error) {
      console.error('Failed to load accounts:', error);
    }
  }, []);

  const loadPersons = useCallback(async () => {
    try {
      const data = await getPersons();
      setPersons(data);
    } catch (error) {
      console.error('Failed to load persons:', error);
    }
  }, []);

  const loadCustomers = useCallback(async () => {
    try {
      const data = await getCustomers();
      setCustomers(data);
    } catch (error) {
      console.error('Failed to load customers:', error);
    }
  }, []);

  const loadImages = useCallback(async () => {
    try {
      const data = await getAllImages();
      setImages(data);
    } catch (error) {
      console.error('Failed to load images:', error);
    }
  }, []);

  const loadClusters = useCallback(async () => {
    try {
      const data = await getClusters();
      setClusters(data);
      const accountsMap: Record<number, Account[]> = {};
      for (const cluster of data) {
        try {
          const accs = await getClusterAccounts(cluster.id);
          accountsMap[cluster.id] = accs;
        } catch (error) {
          accountsMap[cluster.id] = [];
        }
      }
      setClusterAccounts(accountsMap);
    } catch (error) {
      console.error('Failed to load clusters:', error);
    }
  }, []);

  const loadRoles = useCallback(async () => {
    try {
      const data = await getRoles();
      setRoles(data);
      const personsMap: Record<number, Person[]> = {};
      for (const role of data) {
        try {
          personsMap[role.id] = await getRolePersons(role.id);
        } catch (error) {
          personsMap[role.id] = [];
        }
      }
      setRolePersons(personsMap);
    } catch (error) {
      console.error('Failed to load roles:', error);
    }
  }, []);

  const loadProductHighlights = useCallback(async () => {
    try {
      const data = await getProductHighlights();
      setProductHighlights(data);
    } catch (error) {
      console.error('Failed to load product highlights:', error);
    }
  }, []);

  const loadAvailableBackups = useCallback(async () => {
    setLoadingBackups(true);
    try {
      const backups = await listAvailableBackups(true);
      setAvailableBackups(backups);
    } catch (error) {
      console.error('Failed to load available backups:', error);
    } finally {
      setLoadingBackups(false);
    }
  }, []);

  const loadBackupSettings = useCallback(async () => {
    try {
      const data = await getBackupSettings();
      setBackupSettings(data);
      await loadAvailableBackups();
    } catch (error) {
      console.error('Failed to load backup settings:', error);
      setMessage({ type: 'error', text: 'Failed to load backup settings' });
    }
  }, [loadAvailableBackups]);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsData, statusData, modelsData] = await Promise.all([
        getAISettings(),
        checkOllamaStatus(),
        getRecommendedModels(),
      ]);
      setOllamaStatus(statusData);
      setRecommendedModels(modelsData.models);
      setOllamaUrl(settingsData.ollama_base_url);
      // Keep the saved model even when it is not installed: ModelSelect marks it, and swapping in
      // availableModels[0] would silently make e.g. the embedding model the chat model.
      const availableModels = statusData.available_models || [];
      const installedName = (saved: string) => availableModels.find((m) => sameModel(m, saved)) ?? saved;
      stored.current = {
        ollama_base_url: settingsData.ollama_base_url,
        chat_model: installedName(settingsData.chat_model),
        embedding_model: installedName(settingsData.embedding_model),
        rewrite_prompt_de: settingsData.rewrite_prompt_de,
        rewrite_prompt_en: settingsData.rewrite_prompt_en,
        summary_prompt: settingsData.summary_prompt,
      };
      setChatModel(stored.current.chat_model);
      setEmbeddingModel(stored.current.embedding_model);
      setRewritePromptDe(settingsData.rewrite_prompt_de);
      setRewritePromptEn(settingsData.rewrite_prompt_en);
      setSummaryPrompt(settingsData.summary_prompt);
      setTimeout(() => {
        initialLoadComplete.current = true;
      }, 100);
    } catch (error) {
      console.error('Failed to load settings:', error);
      setMessage({ type: 'error', text: 'Failed to load settings' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    if (activeSection === 'accounts') {
      loadAccounts();
      loadClusters();
      loadPersons();
    }
    if (activeSection === 'persons') {
      loadPersons();
      loadAccounts();
      loadRoles();
    }
    if (activeSection === 'customers') {
      loadCustomers();
      loadAccounts();
    }
    if (activeSection === 'clusters') {
      loadClusters();
      loadAccounts();
    }
    if (activeSection === 'roles') {
      loadRoles();
    }
    const lists = SECTION_LISTS[activeSection];
    if (lists?.accounts) loadAccounts();
    if (lists?.persons) loadPersons();
    if (activeSection === 'product-highlights') loadProductHighlights();
    if (activeSection === 'images') loadImages();
    if (activeSection === 'backup') loadBackupSettings();
  }, [activeSection, loadAccounts, loadPersons, loadCustomers, loadClusters, loadRoles, loadProductHighlights, loadImages, loadBackupSettings]);

  useEffect(() => {
    if (activeSection === 'debug-monitoring' || activeSection === 'debug-docs' || activeSection === 'debug-frontend') {
      setDebugExpanded(true);
    }
  }, [activeSection]);

  const autoSave = useCallback(
    async (settings: {
      ollama_base_url?: string;
      chat_model?: string;
      embedding_model?: string;
      rewrite_prompt_de?: string;
      rewrite_prompt_en?: string;
      summary_prompt?: string;
    }) => {
      if (!initialLoadComplete.current || Object.entries(settings).every(([key, value]) => stored.current[key] === value)) return;
      setAutoSaveStatus('saving');
      stored.current = { ...stored.current, ...settings }; // the last value sent, so changing it back is sent too
      try {
        await updateAISettings(settings);
        setAutoSaveStatus('saved');
        setTimeout(() => setAutoSaveStatus('idle'), 2000);
      } catch (error) {
        console.error('Auto-save failed:', error);
        for (const key of Object.keys(settings)) delete stored.current[key as keyof typeof settings];
        setAutoSaveStatus('idle');
        setMessage({ type: 'error', text: 'Auto-save failed' });
      }
    },
    []
  );

  const debouncedAutoSave = useCallback(
    (settings: {
      ollama_base_url?: string;
      rewrite_prompt_de?: string;
      rewrite_prompt_en?: string;
      summary_prompt?: string;
    }) => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      debounceTimer.current = setTimeout(() => autoSave(settings), 1000);
    },
    [autoSave]
  );

  useEffect(() => {
    if (initialLoadComplete.current && chatModel) autoSave({ chat_model: chatModel });
  }, [chatModel, autoSave]);
  useEffect(() => {
    if (initialLoadComplete.current && embeddingModel) autoSave({ embedding_model: embeddingModel });
  }, [embeddingModel, autoSave]);
  useEffect(() => {
    if (initialLoadComplete.current && rewritePromptDe) debouncedAutoSave({ rewrite_prompt_de: rewritePromptDe });
  }, [rewritePromptDe, debouncedAutoSave]);
  useEffect(() => {
    if (initialLoadComplete.current && rewritePromptEn) debouncedAutoSave({ rewrite_prompt_en: rewritePromptEn });
  }, [rewritePromptEn, debouncedAutoSave]);
  useEffect(() => {
    if (initialLoadComplete.current && summaryPrompt) debouncedAutoSave({ summary_prompt: summaryPrompt });
  }, [summaryPrompt, debouncedAutoSave]);
  useEffect(() => {
    if (initialLoadComplete.current && ollamaUrl) debouncedAutoSave({ ollama_base_url: ollamaUrl });
  }, [ollamaUrl, debouncedAutoSave]);

  const handleSaveBackupSettings = useCallback(
    async (settings: {
      backupEnabled: boolean;
      backupDirectory: string;
      backupTime: string;
      retentionDays: number;
    }) => {
      try {
        const updated = await updateBackupSettings({
          backup_enabled: settings.backupEnabled,
          backup_directory: settings.backupDirectory,
          backup_time: settings.backupTime,
          retention_days: settings.retentionDays,
        });
        setBackupSettings(updated);
        setMessage({ type: 'success', text: 'Backup settings saved successfully' });
        return updated;
      } catch (error) {
        console.error('Failed to save backup settings:', error);
        setMessage({ type: 'error', text: `Backup settings were not saved: ${getErrorMessage(error)}` });
        return null;
      }
    },
    []
  );

  const handleRunBackupNow = useCallback(async () => {
    setRunningBackup(true);
    setBackupResult(null);
    try {
      const result = await runBackupNow();
      setBackupResult(result);
      if (result.success) {
        setMessage({ type: 'success', text: 'Backup completed successfully' });
        await loadBackupSettings();
      } else {
        setMessage({ type: 'error', text: result.message });
      }
    } catch (error) {
      console.error('Failed to run backup:', error);
      setMessage({ type: 'error', text: 'Failed to run backup' });
    } finally {
      setRunningBackup(false);
    }
  }, [loadBackupSettings]);

  const handleTestConnection = useCallback(async () => {
    setTesting(true);
    setMessage(null);
    try {
      const status = await testOllamaConnection(ollamaUrl);
      setOllamaStatus(status);
      setMessage({
        type: status.connected ? 'success' : 'error',
        text: status.connected ? `Connected! Found ${status.available_models.length} models.` : `Connection failed: ${status.error}`,
      });
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to test connection' });
    } finally {
      setTesting(false);
    }
  }, [ollamaUrl]);

  const handleResetPrompts = useCallback(async (): Promise<void> => {
    setConfirmDialog({
      title: 'Reset Prompts',
      message: 'Reset all prompts to default values?',
      confirmLabel: 'Reset',
      onConfirm: async () => {
        setConfirmDialog(null);
        setAutoSaveStatus('saving');
        try {
          initialLoadComplete.current = false;
          const updated = await resetAIPrompts();
          stored.current = { ...stored.current, rewrite_prompt_de: updated.rewrite_prompt_de, rewrite_prompt_en: updated.rewrite_prompt_en, summary_prompt: updated.summary_prompt };
          setRewritePromptDe(updated.rewrite_prompt_de);
          setRewritePromptEn(updated.rewrite_prompt_en);
          setSummaryPrompt(updated.summary_prompt);
          setAutoSaveStatus('saved');
          setTimeout(() => setAutoSaveStatus('idle'), 2000);
          setMessage({ type: 'success', text: 'Prompts reset to defaults!' });
          setTimeout(() => {
            initialLoadComplete.current = true;
          }, 100);
        } catch (error) {
          setMessage({ type: 'error', text: 'Failed to reset prompts' });
          setAutoSaveStatus('idle');
        }
      },
    });
  }, []);

  const handleDownloadModel = useCallback(async (modelName: string) => {
    setDownloadingModel(modelName);
    setMessage(null);
    try {
      const result = await pullModel(modelName);
      if (result.status === 'success') {
        setMessage({ type: 'success', text: `Model ${modelName} downloaded successfully!` });
        const status = await checkOllamaStatus();
        setOllamaStatus(status);
      } else {
        setMessage({ type: 'error', text: result.error || 'Download failed' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Download failed' });
    } finally {
      setDownloadingModel(null);
    }
  }, []);

  const handleDeleteModel = useCallback(async (modelName: string): Promise<void> => {
    setConfirmDialog({
      title: 'Delete Model',
      message: `Delete model ${modelName}? This cannot be undone.`,
      confirmLabel: 'Delete',
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          const result = await deleteModel(modelName);
          if (result.status === 'success') {
            setMessage({ type: 'success', text: `Model ${modelName} deleted.` });
            const status = await checkOllamaStatus();
            setOllamaStatus(status);
          } else {
            setMessage({ type: 'error', text: result.message || 'Delete failed' });
          }
        } catch (error) {
          setMessage({ type: 'error', text: 'Delete failed' });
        }
      },
    });
  }, []);

  // Installed = the exact tag, with or without ":latest", or an alias of the same download (utils/models).
  const getInstalledModelName = useCallback(
    (modelName: string): string | null => {
      if (!ollamaStatus?.available_models) return null;
      const aliases = recommendedModels.find((m) => m.name === modelName)?.aliases ?? [];
      return findInstalledModel(modelName, aliases, ollamaStatus.available_models);
    },
    [ollamaStatus, recommendedModels]
  );

  const isModelInstalled = useCallback(
    (modelName: string): boolean => getInstalledModelName(modelName) !== null,
    [getInstalledModelName]
  );

  /** Says why the server refused; false = the form stays open with what was typed. */
  const refused = (error: unknown, what: string): false => {
    setMessage({ type: 'error', text: `${what}: ${getErrorMessage(error)}` });
    return false;
  };

  // The same "may already exist" question as in the note editor; `answer` ends the wait.
  const [duplicates, setDuplicates] = useState<{ kind: DuplicateKind; matches: DuplicateMatch[]; answer: (create: boolean) => void } | null>(null);
  const mayCreate = async (request: DuplicateCheckRequest): Promise<boolean> => {
    let matches: DuplicateMatch[] = [];
    try {
      matches = matchesToWarnAbout(await checkDuplicates(request));
    } catch (error) {
      console.warn('Duplicate check failed, continuing without warning:', error);
    }
    if (matches.length === 0) return true;
    return new Promise((resolve) => {
      setDuplicates({ kind: request.kind, matches, answer: (create) => { setDuplicates(null); resolve(create); } });
    });
  };

  const [createOnce] = useState(oneAtATime); // a double click on Create makes one record
  const handleCreateAccount = useCallback(
    async (data: {
      name: string;
      iconName: string;
      color: string;
      iconColor: string;
      clusterIds: number[];
      assignedPersonIds?: number[];
      isPersonal?: boolean;
    }) => createOnce(async () => {
      try {
        await createAccount({
          name: data.name.trim(),
          icon_name: data.iconName || undefined,
          color: data.color || undefined,
          icon_color: data.iconColor || undefined,
          cluster_ids: data.clusterIds.length > 0 ? data.clusterIds : undefined,
          assigned_person_ids: data.assignedPersonIds,
          ...(data.isPersonal ? { is_personal: true } : {}),
        });
        loadAccounts();
        loadPersons();
        loadClusters();
        setMessage({ type: 'success', text: 'Account created!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to create account');
      }
    }),
    [loadAccounts, loadPersons, loadClusters]
  );

  const handleUpdateAccount = useCallback(
    async (
      account: Account,
      data: { iconName: string; color: string; iconColor: string; clusterIds: number[]; assignedPersonIds?: number[]; isPersonal?: boolean }
    ) => {
      try {
        await updateAccount(account.id, {
          name: account.name,
          icon_name: data.iconName || undefined,
          color: data.color || undefined,
          icon_color: data.iconColor || undefined,
          cluster_ids: data.clusterIds,
          assigned_person_ids: data.assignedPersonIds,
          ...(data.isPersonal !== undefined ? { is_personal: data.isPersonal } : {}),
        });
        loadAccounts();
        loadPersons();
        loadClusters();
        setMessage({ type: 'success', text: 'Account updated!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to update account');
      }
    },
    [loadAccounts, loadPersons, loadClusters]
  );

  const handleDeleteAccount = useCallback(
    async (account: Account): Promise<void> => {
      setConfirmDialog({
        title: 'Delete Account permanently',
        message: `Delete account "${account.name}" permanently? This also deletes all its notes, activities and opportunities. This cannot be undone. Archive is the reversible choice.`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          setConfirmDialog(null);
          try {
            await deleteAccount(account.id);
            loadAccounts();
            setMessage({ type: 'success', text: 'Account deleted!' });
          } catch (error) {
            setMessage({ type: 'error', text: 'Failed to delete account' });
          }
        },
      });
    },
    [loadAccounts]
  );

  const handleCreatePerson = useCallback(
    async (data: { name: string; roleId: number | undefined; accountIds: number[] }) => createOnce(async () => {
      if (!(await mayCreate({ kind: 'person', name: data.name.trim() }))) return false;
      try {
        const newPerson = await createPerson({ name: data.name.trim(), role_id: data.roleId });
        // The person exists from here on: a failure below must not invite a second try
        const problem = await updatePersonAccounts(newPerson.id, data.accountIds).then(() => null, getErrorMessage);
        loadPersons();
        loadAccounts();
        setMessage(problem ? { type: 'error', text: `Person created, but not put on the accounts: ${problem}` } : { type: 'success', text: 'Person created!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to create person');
      }
    }),
    [loadPersons, loadAccounts]
  );

  const handleUpdatePerson = useCallback(
    async (person: Person, accountIds: number[]) => {
      try {
        await updatePerson(person.id, { name: person.name, role_id: person.role_id });
        await updatePersonAccounts(person.id, accountIds);
        loadPersons();
        loadAccounts();
        setMessage({ type: 'success', text: 'Person updated!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to update person');
      }
    },
    [loadPersons, loadAccounts]
  );

  const handleDeletePerson = useCallback(
    async (person: Person): Promise<void> => {
      setConfirmDialog({
        title: 'Delete Person permanently',
        message: `Delete person "${person.name}" permanently? This removes all their assignments and cannot be undone. Archive keeps them on old notes and can be restored.`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          setConfirmDialog(null);
          try {
            await deletePerson(person.id);
            loadPersons();
            setMessage({ type: 'success', text: 'Person deleted!' });
          } catch (error) {
            setMessage({ type: 'error', text: 'Failed to delete person' });
          }
        },
      });
    },
    [loadPersons]
  );

  const handleCreateCustomer = useCallback(
    async (data: {
      name: string;
      title?: string;
      email?: string;
      phone?: string;
      address?: string;
      accountIds: number[];
    }) => createOnce(async () => {
      if (!(await mayCreate({ kind: 'customer', name: data.name.trim(), email: data.email }))) return false;
      try {
        const newCustomer = await createCustomer({
          name: data.name.trim(),
          title: data.title,
          email: data.email,
          phone: data.phone,
          address: data.address,
        });
        const problem = data.accountIds.length > 0
          ? await updateCustomerAccounts(newCustomer.id, data.accountIds).then(() => null, getErrorMessage)
          : null;
        loadCustomers();
        setMessage(problem ? { type: 'error', text: `Customer created, but not put on the accounts: ${problem}` } : { type: 'success', text: 'Customer created!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to create customer');
      }
    }),
    [loadCustomers]
  );

  const handleUpdateCustomer = useCallback(
    async (customer: CustomerWithAccounts, accountIds: number[]) => {
      try {
        await updateCustomer(customer.id, {
          name: customer.name.trim(),
          title: customer.title?.trim() || undefined,
          email: customer.email?.trim() || undefined,
          phone: customer.phone?.trim() || undefined,
          address: customer.address?.trim() || undefined,
        });
        await updateCustomerAccounts(customer.id, accountIds);
        loadCustomers();
        setMessage({ type: 'success', text: 'Customer updated!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to update customer');
      }
    },
    [loadCustomers]
  );

  const handleDeleteCustomer = useCallback(
    async (customer: CustomerWithAccounts): Promise<void> => {
      setConfirmDialog({
        title: 'Delete Customer permanently',
        message: `Delete customer "${customer.name}" permanently? This removes all their assignments and cannot be undone. Archive keeps them on old notes and can be restored.`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          setConfirmDialog(null);
          try {
            await deleteCustomer(customer.id);
            loadCustomers();
            setMessage({ type: 'success', text: 'Customer deleted!' });
          } catch (error) {
            setMessage({ type: 'error', text: 'Failed to delete customer' });
          }
        },
      });
    },
    [loadCustomers]
  );

  const handleCreateCluster = useCallback(
    async (data: { name: string; description?: string }, accountIds?: number[]) => {
      try {
        await createCluster({
          name: data.name.trim(),
          description: data.description?.trim() || undefined,
          account_ids: accountIds,
        });
        loadClusters();
        loadAccounts();
        setMessage({ type: 'success', text: 'Cluster created!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to create cluster');
      }
    },
    [loadClusters, loadAccounts]
  );

  const handleUpdateCluster = useCallback(
    async (cluster: Cluster, accountIds?: number[]) => {
      try {
        await updateCluster(cluster.id, {
          name: cluster.name,
          description: cluster.description || undefined,
          account_ids: accountIds,
        });
        loadClusters();
        loadAccounts();
        setMessage({ type: 'success', text: 'Cluster updated!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to update cluster');
      }
    },
    [loadClusters, loadAccounts]
  );

  // Archive instead of delete: reversible, with an Undo toast (see components/archive/archiveWithUndo.ts).
  const handleArchivePerson = useCallback(
    async (person: Person): Promise<void> => {
      await archiveWithUndo('person', person.id, person.name, () => { loadPersons(); loadAccounts(); });
    },
    [loadPersons, loadAccounts]
  );

  const handleArchiveCustomer = useCallback(
    async (customer: { id: number; name: string }): Promise<void> => {
      await archiveWithUndo('customer', customer.id, customer.name, () => { loadCustomers(); loadAccounts(); });
    },
    [loadCustomers, loadAccounts]
  );

  const handleArchiveCluster = useCallback(
    async (cluster: Cluster): Promise<void> => {
      await archiveWithUndo('cluster', cluster.id, cluster.name, () => { loadClusters(); loadAccounts(); });
    },
    [loadClusters, loadAccounts]
  );

  /** The account lifecycle dialog changed something (archive, restore, remove content, delete). */
  const handleAccountLifecycleChanged = useCallback(() => {
    loadAccounts();
    loadClusters();
    loadPersons();
  }, [loadAccounts, loadClusters, loadPersons]);

  const handleDeleteCluster = useCallback(
    async (cluster: Cluster): Promise<void> => {
      setConfirmDialog({
        title: 'Delete Cluster permanently',
        message: `Delete cluster "${cluster.name}" permanently? This removes all account assignments to this cluster and cannot be undone. Archive hides the group and can be restored.`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          setConfirmDialog(null);
          try {
            await deleteCluster(cluster.id);
            loadClusters();
            setMessage({ type: 'success', text: 'Cluster deleted!' });
          } catch (error) {
            setMessage({ type: 'error', text: 'Failed to delete cluster' });
          }
        },
      });
    },
    [loadClusters]
  );

  const handleCreateRole = useCallback(
    async (data: { name: string; description?: string; color?: string }) => {
      try {
        await createRole({
          name: data.name.trim(),
          description: data.description?.trim() || undefined,
          color: data.color || undefined,
        });
        loadRoles();
        setMessage({ type: 'success', text: 'Role created!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to create role');
      }
    },
    [loadRoles]
  );

  const handleUpdateRole = useCallback(
    async (role: Role) => {
      try {
        await updateRole(role.id, {
          name: role.name,
          description: role.description || undefined,
          color: role.color || undefined,
        });
        loadRoles();
        setMessage({ type: 'success', text: 'Role updated!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to update role');
      }
    },
    [loadRoles]
  );

  const handleDeleteRole = useCallback(
    async (role: Role): Promise<void> => {
      setConfirmDialog({
        title: 'Delete Role',
        message: `Delete role "${role.name}"?`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          setConfirmDialog(null);
          try {
            await deleteRole(role.id);
            loadRoles();
            setMessage({ type: 'success', text: 'Role deleted!' });
          } catch (error) {
            refused(error, 'Failed to delete role');
          }
        },
      });
    },
    [loadRoles]
  );

  const handleCreateProductHighlight = useCallback(
    async (name: string, isCompetitor: boolean) => {
      try {
        await createProductHighlight(name, isCompetitor);
        await loadProductHighlights();
        const category = isCompetitor ? 'competitor' : 'own';
        setMessage({ type: 'success', text: `${category} product "${name}" added successfully!` });
        return true;
      } catch (error) {
        return refused(error, 'Failed to create product highlight');
      }
    },
    [loadProductHighlights]
  );

  const handleUpdateProductHighlight = useCallback(
    async (highlight: ProductHighlight) => {
      try {
        await updateProductHighlight(highlight.id, highlight.product_name, highlight.is_competitor);
        loadProductHighlights();
        setMessage({ type: 'success', text: 'Product highlight updated!' });
        return true;
      } catch (error) {
        return refused(error, 'Failed to update product highlight');
      }
    },
    [loadProductHighlights]
  );

  const handleDeleteProductHighlight = useCallback(
    async (highlight: ProductHighlight): Promise<void> => {
      setConfirmDialog({
        title: 'Delete Product Highlight',
        message: `Delete product name "${highlight.product_name}"? It will no longer be highlighted in notes.`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          setConfirmDialog(null);
          try {
            await deleteProductHighlight(highlight.id);
            loadProductHighlights();
            setMessage({ type: 'success', text: 'Product highlight deleted!' });
          } catch (error) {
            setMessage({ type: 'error', text: 'Failed to delete product highlight' });
          }
        },
      });
    },
    [loadProductHighlights]
  );

  const handleDeleteImage = useCallback(
    async (image: ImageInfo): Promise<void> => {
      setConfirmDialog({
        title: 'Delete Image',
        message: `Delete image "${image.filename}"? This cannot be undone.`,
        confirmLabel: 'Delete',
        onConfirm: async () => {
          setConfirmDialog(null);
          setDeletingImageId(image.id);
          try {
            await deleteImage(image.id);
            loadImages();
            setMessage({ type: 'success', text: 'Image deleted!' });
          } catch (error) {
            setMessage({ type: 'error', text: 'Failed to delete image' });
          } finally {
            setDeletingImageId(null);
          }
        },
      });
    },
    [loadImages]
  );

  const formatBytes = useCallback((bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }, []);

  return {
    activeSection,
    setActiveSection,
    loading,
    message,
    setMessage,
    debugExpanded,
    setDebugExpanded,
    databasesExpanded,
    setDatabasesExpanded,
    confirmDialog,
    setConfirmDialog,
    duplicates,
    ollamaStatus,
    testing,
    autoSaveStatus,
    ollamaUrl,
    setOllamaUrl,
    chatModel,
    setChatModel,
    embeddingModel,
    setEmbeddingModel,
    rewritePromptDe,
    setRewritePromptDe,
    rewritePromptEn,
    setRewritePromptEn,
    summaryPrompt,
    setSummaryPrompt,
    recommendedModels,
    downloadingModel,
    accounts,
    persons,
    customers,
    clusters,
    clusterAccounts,
    roles,
    rolePersons,
    productHighlights,
    images,
    deletingImageId,
    backupSettings,
    runningBackup,
    backupResult,
    availableBackups,
    loadingBackups,
    loadAvailableBackups,
    setBackupSettings,
    handleSaveBackupSettings,
    handleRunBackupNow,
    handleTestConnection,
    handleResetPrompts,
    handleDownloadModel,
    handleDeleteModel,
    isModelInstalled,
    getInstalledModelName,
    handleCreateAccount,
    handleUpdateAccount,
    handleDeleteAccount,
    handleCreatePerson,
    handleUpdatePerson,
    handleDeletePerson,
    handleArchivePerson,
    handleArchiveCustomer,
    handleArchiveCluster,
    handleAccountLifecycleChanged,
    loadPersons,
    handleCreateCustomer,
    handleUpdateCustomer,
    handleDeleteCustomer,
    loadCustomers,
    handleCreateCluster,
    handleUpdateCluster,
    handleDeleteCluster,
    loadRoles,
    handleCreateRole,
    handleUpdateRole,
    handleDeleteRole,
    handleCreateProductHighlight,
    handleUpdateProductHighlight,
    handleDeleteProductHighlight,
    handleDeleteImage,
    formatBytes,
  };
}
