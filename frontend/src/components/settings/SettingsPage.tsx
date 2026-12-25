import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { lazy, Suspense, useEffect, useMemo, useState, type MouseEvent } from 'react';
import { featuresLink, parseFeaturesTarget } from '../../utils/settings/featuresLink';
import { isAiSwitchesTarget } from '../../utils/settings/aiSwitchesLink';
import AiBubbles from '../common/AiBubbles';
import LinkedInGate from '../linkedin/LinkedInGate';
import { Settings, RefreshCw, Check, X, AlertCircle } from 'lucide-react';
import {
  AdminSection,
  McpSection,
  AppearanceSection,
  AISettingsSection,
  AccountsSection,
  PersonsSection,
  CustomersSection,
  ClustersSection,
  RolesSection,
  OpportunitiesSection,
  ActivitiesSection,
  EmailCaptureSection,
  MySourcesSection,
  CalendarSection,
  VoiceNotesSection,
  ProductHighlightsSection,
  ImagesSection,
  BackupSettingsSection,
  SecuritySection,
  ImportExportSection,
  DebugSection,
  LinkedInSection,
  WebhooksSection,
  ConnectionsSection,
  ArchiveSection,
  AboutSection,
  SponsorshipSection,
} from './sections/lazySections';
import { useSettingsPage, type SettingsSection } from './useSettingsPage';
import { SettingsNav, SettingsOverview, sectionStatuses, useSettingsOverview } from './settingsNav';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import TopNav from '../common/TopNav';
import ModalDialog from '../common/ModalDialog';
import PanelErrorBoundary from '../common/PanelErrorBoundary';
import { showToast } from '../common/Toast';
import { hasUnsavedInput, mayLeave } from '../../hooks/useUnsavedInput';
import DuplicateWarningDialog from '../common/DuplicateWarningDialog';
import { usePageTabs } from '../../contexts/PageTabsContext';

const SQLiteBrowser = lazy(() => import('../dev-tools/SQLiteBrowser').then((m) => ({ default: m.SQLiteBrowser })));
const MilvusBrowser = lazy(() => import('../dev-tools/MilvusBrowser').then((m) => ({ default: m.MilvusBrowser })));
const StatisticsDashboard = lazy(() => import('../statistics/StatisticsDashboard').then((m) => ({ default: m.StatisticsDashboard })));

function SettingsPage() {
  const {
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
    handleAccountLifecycleChanged,
    handleArchivePerson,
    handleArchiveCustomer,
    handleArchiveCluster,
    handleCreatePerson,
    handleUpdatePerson,
    handleDeletePerson,
    loadPersons,
    handleCreateCustomer,
    handleUpdateCustomer,
    handleDeleteCustomer,
    handleCreateCluster,
    handleUpdateCluster,
    handleDeleteCluster,
    handleCreateRole,
    handleUpdateRole,
    handleDeleteRole,
    handleCreateProductHighlight,
    handleUpdateProductHighlight,
    handleDeleteProductHighlight,
    handleDeleteImage,
    formatBytes,
  } = useSettingsPage();
  const linkedInEnabled = useFeatureFlags()('linkedin_outreach');
  const [navOpen, setNavOpen] = useState(false); // phone: the list of sections is folded above the section
  useEffect(() => setNavOpen(false), [activeSection]);
  const { enabled: pagesStay } = usePageTabs();
  // Links to "Settings → Admin → Features" (#117): open Admin, then AdminSection scrolls to the card
  const location = useLocation();
  const navigate = useNavigate();
  const selectSection = async (id: SettingsSection) => {
    if (id !== activeSection && !(await mayLeave())) return false;
    if (id.startsWith('databases-')) setDatabasesExpanded(true);
    setActiveSection(id);
    return true;
  };
  const featuresTarget = useMemo(() => {
    const t = parseFeaturesTarget(location.search);
    return t ? { ...t, key: location.key } : null;
  }, [location.search, location.key]);
  useEffect(() => { if (featuresTarget) void selectSection('admin'); }, [featuresTarget]); // eslint-disable-line react-hooks/exhaustive-deps
  const openFeatures = async (feature?: string) => {
    const leave = await selectSection('admin');
    if (leave) navigate(featuresLink(feature));
    return leave;
  };
  const explainMissing = async (title: string, { feature, reason }: { feature?: string; reason?: string }) => {
    if (feature && !(await openFeatures(feature))) return;
    showToast(feature ? `"${title}" is part of a feature that is off. Switch it on here.` : `"${title}": ${reason ?? 'this card is not shown right now.'}`);
  };
  // The link to the card "AI on or off" (every greyed AI control leads there while AI is off): open AI, the section scrolls
  const aiSwitchesTarget = useMemo(() => (isAiSwitchesTarget(location.search) ? location.key : null), [location.search, location.key]);
  useEffect(() => { if (aiSwitchesTarget) void selectSection('ai'); }, [aiSwitchesTarget]); // eslint-disable-line react-hooks/exhaustive-deps

  const overviewData = useSettingsOverview();
  const status = sectionStatuses(ollamaStatus ? ollamaStatus.connected : undefined, overviewData);
  // AI switched off: Ollama was not asked, so "not reachable" would be wrong
  if (ollamaStatus?.reason === 'ai_off') status.ai = { tone: 'info', text: 'AI is switched off' };

  if (loading) {
    return (
      <div className="min-h-screen bg-apple-gray-50">
        <TopNav />
        <div className="flex items-center justify-center h-64">
          <RefreshCw className="w-6 h-6 animate-spin text-apple-gray-400" />
        </div>
      </div>
    );
  }

  // The dock and other links leave Settings: the same question, unless the page stays open in the background
  // ("Remember open pages"). A link into Settings asks when its section opens.
  const onLink = (e: MouseEvent) => {
    const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="/"]');
    if (!link || pagesStay || link.getAttribute('href')!.startsWith('/settings') || link.target || link.hasAttribute('download') || e.metaKey || e.ctrlKey || e.shiftKey || !hasUnsavedInput()) return;
    e.preventDefault();
    e.stopPropagation();
    void mayLeave().then((leave) => { if (leave) navigate(link.getAttribute('href')!); });
  };

  return (
    <div role="presentation" className="min-h-screen bg-apple-gray-50 bx-set" onClickCapture={onLink}>
      <TopNav />

      <div className="flex bx-set-wrap">
        <div className={`w-64 min-h-[calc(100vh-64px)] bg-surface border-r border-apple-gray-200 p-4 bx-set-nav${navOpen ? ' is-open' : ''}`}>
          <div className="flex items-center gap-2 mb-6 bx-set-navtitle">
            <Settings className="w-5 h-5 text-apple-gray-700" />
            <h1 className="text-lg font-semibold text-apple-gray-900">Settings</h1>
            <button type="button" className="bx-fold-btn" aria-expanded={navOpen} onClick={() => setNavOpen((v) => !v)}>
              {navOpen ? 'Hide' : 'All sections'}
            </button>
          </div>
          <SettingsNav
            active={activeSection}
            onSelect={selectSection}
            onMissing={explainMissing}
            linkedInEnabled={linkedInEnabled}
            status={status}
            debugExpanded={debugExpanded}
            setDebugExpanded={setDebugExpanded}
            databasesExpanded={databasesExpanded}
            setDatabasesExpanded={setDatabasesExpanded}
          />
        </div>

        <div className="flex-1 p-6 overflow-auto bx-set-main">
          <div className={`${activeSection === 'databases-sqlite' || activeSection === 'databases-milvus' ? 'w-full' : 'max-w-4xl mx-auto'} ${activeSection === 'opportunities' ? 'bx-set-wide' : ''}`}>
            {message && (
              <div
                className={`mb-4 p-3 rounded-lg flex items-center gap-2 ${
                  message.type === 'success' ? 'bg-success-light text-success-dark border border-success' : 'bg-error-light text-error-dark border border-error'
                }`}
              >
                {message.type === 'success' ? <Check className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                <span className="text-sm">{message.text}</span>
                <button onClick={() => setMessage(null)} className="ml-auto">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <PanelErrorBoundary panel="settings section" resetKey={activeSection}>
            <Suspense fallback={<AiBubbles variant="field" label="Loading…" />}>
            {activeSection === 'overview' && (
              <SettingsOverview onSelect={selectSection} linkedInEnabled={linkedInEnabled} status={status} data={overviewData} onOpenFeatures={() => void openFeatures()} />
            )}
            {activeSection === 'appearance' && <AppearanceSection />}
            {activeSection === 'admin' && <AdminSection target={featuresTarget} />}
            {activeSection === 'about' && <AboutSection />}
            {activeSection === 'security' && <SecuritySection />}
            {activeSection === 'mcp' && <McpSection />}
            {activeSection === 'linkedin' && <LinkedInGate><LinkedInSection /></LinkedInGate>}
            {activeSection === 'connections' && <ConnectionsSection accounts={accounts} />}
            {activeSection === 'webhooks' && <WebhooksSection onMessage={setMessage} />}
            {activeSection === 'import-export' && <ImportExportSection accounts={accounts} onOpenAdmin={() => selectSection('admin')} />}
            {activeSection === 'statistics' && <StatisticsDashboard />}
            {activeSection === 'products' && <Navigate replace to="/statistics?tab=products" />}
            {activeSection === 'archive' && <ArchiveSection onChanged={handleAccountLifecycleChanged} />}

            {activeSection === 'ai' && (
              <AISettingsSection
                ollamaUrl={ollamaUrl}
                setOllamaUrl={setOllamaUrl}
                ollamaStatus={ollamaStatus}
                testing={testing}
                onTestConnection={handleTestConnection}
                chatModel={chatModel}
                setChatModel={setChatModel}
                embeddingModel={embeddingModel}
                setEmbeddingModel={setEmbeddingModel}
                recommendedModels={recommendedModels}
                downloadingModel={downloadingModel}
                onDownloadModel={handleDownloadModel}
                onDeleteModel={(name) => Promise.resolve(handleDeleteModel(name))}
                isModelInstalled={isModelInstalled}
                getInstalledModelName={getInstalledModelName}
                rewritePromptDe={rewritePromptDe}
                setRewritePromptDe={setRewritePromptDe}
                rewritePromptEn={rewritePromptEn}
                setRewritePromptEn={setRewritePromptEn}
                summaryPrompt={summaryPrompt}
                setSummaryPrompt={setSummaryPrompt}
                onResetPrompts={() => Promise.resolve(handleResetPrompts())}
                autoSaveStatus={autoSaveStatus}
                onOpenAdmin={() => selectSection('admin')}
                focusSwitches={aiSwitchesTarget}
              />
            )}

            {activeSection === 'accounts' && (
              <AccountsSection
                accounts={accounts}
                clusters={clusters}
                persons={persons}
                onCreateAccount={handleCreateAccount}
                onUpdateAccount={handleUpdateAccount}
                onAccountChanged={handleAccountLifecycleChanged}
                onOpenPeople={() => selectSection('persons')}
              />
            )}

            {activeSection === 'persons' && (
              <PersonsSection
                persons={persons}
                accounts={accounts}
                roles={roles}
                onCreatePerson={handleCreatePerson}
                onUpdatePerson={handleUpdatePerson}
                onDeletePerson={(person) => Promise.resolve(handleDeletePerson(person))}
                onArchivePerson={(person) => Promise.resolve(handleArchivePerson(person))}
                onRefresh={loadPersons}
              />
            )}

            {activeSection === 'customers' && (
              <CustomersSection
                customers={customers}
                accounts={accounts}
                onCreateCustomer={handleCreateCustomer}
                onUpdateCustomer={handleUpdateCustomer}
                onDeleteCustomer={(customer) => Promise.resolve(handleDeleteCustomer(customer))}
                onArchiveCustomer={(customer) => Promise.resolve(handleArchiveCustomer(customer))}
              />
            )}

            {activeSection === 'activities' && <ActivitiesSection onMessage={setMessage} />}

            {activeSection === 'voice-notes' && <VoiceNotesSection onMessage={setMessage} />}

            {activeSection === 'sponsorship' && <SponsorshipSection onMessage={setMessage} />}

            {activeSection === 'calendar' && <CalendarSection accounts={accounts} persons={persons} onMessage={setMessage} />}

            {activeSection === 'email-capture' && <EmailCaptureSection accounts={accounts} onMessage={setMessage} />}
            {activeSection === 'my-sources' && <MySourcesSection onMessage={setMessage} onOpenFeatures={() => void openFeatures()} />}

            {activeSection === 'opportunities' && (
              <OpportunitiesSection
                onMessage={setMessage}
              />
            )}

            {activeSection === 'product-highlights' && (
              <ProductHighlightsSection
                productHighlights={productHighlights}
                onCreateHighlight={handleCreateProductHighlight}
                onUpdateHighlight={handleUpdateProductHighlight}
                onDeleteHighlight={(highlight) => Promise.resolve(handleDeleteProductHighlight(highlight))}
              />
            )}

            {activeSection === 'clusters' && (
              <ClustersSection
                clusters={clusters}
                clusterAccounts={clusterAccounts}
                accounts={accounts}
                onCreateCluster={handleCreateCluster}
                onUpdateCluster={handleUpdateCluster}
                onDeleteCluster={(cluster) => Promise.resolve(handleDeleteCluster(cluster))}
                onArchiveCluster={(cluster) => Promise.resolve(handleArchiveCluster(cluster))}
              />
            )}

            {activeSection === 'roles' && (
              <RolesSection
                roles={roles}
                rolePersons={rolePersons}
                onCreateRole={handleCreateRole}
                onUpdateRole={handleUpdateRole}
                onDeleteRole={(role) => Promise.resolve(handleDeleteRole(role))}
              />
            )}

            {activeSection === 'images' && (
              <ImagesSection
                images={images}
                deletingImageId={deletingImageId}
                onDeleteImage={(image) => Promise.resolve(handleDeleteImage(image))}
                formatBytes={formatBytes}
              />
            )}


            {activeSection === 'backup' && (
              <BackupSettingsSection
                backupSettings={backupSettings}
                availableBackups={availableBackups}
                loadingBackups={loadingBackups}
                runningBackup={runningBackup}
                backupResult={backupResult}
                onSaveSettings={handleSaveBackupSettings}
                onRunBackupNow={handleRunBackupNow}
                onLoadAvailableBackups={loadAvailableBackups}
                onSettingsUpdated={setBackupSettings}
              />
            )}

            {(activeSection === 'debug' ||
              activeSection === 'debug-monitoring' ||
              activeSection === 'debug-docs' ||
              activeSection === 'debug-frontend') && (
              <DebugSection
                activeSubsection={
                  activeSection === 'debug-monitoring'
                    ? 'debug-monitoring'
                    : activeSection === 'debug-docs'
                      ? 'debug-docs'
                      : activeSection === 'debug-frontend'
                        ? 'debug-frontend'
                        : 'debug-monitoring'
                }
                onSelectSubsection={selectSection}
              />
            )}

            {activeSection === 'databases-sqlite' && <SQLiteBrowser />}
            {activeSection === 'databases-milvus' && <MilvusBrowser />}
            </Suspense>
            </PanelErrorBoundary>
            
          </div>
        </div>
      </div>

      {duplicates && (
        <DuplicateWarningDialog kind={duplicates.kind} matches={duplicates.matches} onCreateAnyway={() => duplicates.answer(true)} onCancel={() => duplicates.answer(false)} />
      )}
      {confirmDialog && (
        <ModalDialog
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          cancelLabel="Cancel"
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => setConfirmDialog(null)}
        />
      )}
    </div>
  );
}

export default SettingsPage;
