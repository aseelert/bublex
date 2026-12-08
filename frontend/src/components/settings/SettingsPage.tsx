import { lazy, Suspense } from 'react';
import AiBubbles from '../common/AiBubbles';
import {
  Settings,
  RefreshCw,
  Check,
  X,
  AlertCircle,
  ChevronRight,
  Bug,
  BarChart3,
  HardDrive,
  Database,
  Target,
  ListChecks,
  Building2,
  Users,
  Contact,
  UserCog,
  Highlighter,
  Image,
  Cpu,
  Link as LinkIcon,
  Palette,
  ShieldCheck,
  Info,
  Plug,
  Mail,
  FolderSync,
  Mic,
  CalendarDays,
  PackageOpen,
  Linkedin,
  Webhook,
} from 'lucide-react';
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
  ImportExportSection,
  DebugSection,
  LinkedInSection,
  WebhooksSection,
  ArchiveSection,
  AboutSection,
} from './sections/lazySections';
import { useSettingsPage, type SettingsSection } from './useSettingsPage';
import { SETTINGS_NAV_GROUPS } from './sectionData';
import { SettingsNav, SettingsOverview, sectionStatuses, useSettingsOverview } from './settingsNav';
import { useIsBubble } from './sections/SectionHeader';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import TopNav from '../common/TopNav';
import ModalDialog from '../common/ModalDialog';
import PanelErrorBoundary from '../common/PanelErrorBoundary';

const SQLiteBrowser = lazy(() => import('../dev-tools/SQLiteBrowser').then((m) => ({ default: m.SQLiteBrowser })));
const MilvusBrowser = lazy(() => import('../dev-tools/MilvusBrowser').then((m) => ({ default: m.MilvusBrowser })));
const StatisticsDashboard = lazy(() => import('../statistics/StatisticsDashboard').then((m) => ({ default: m.StatisticsDashboard })));
const ProductHeatmapPage = lazy(() => import('../products/ProductHeatmapPage'));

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
  const bubble = useIsBubble();
  const overviewData = useSettingsOverview(bubble);
  const status = sectionStatuses(ollamaStatus ? ollamaStatus.connected : undefined, overviewData);
  const selectSection = (id: SettingsSection) => {
    if (id.startsWith('databases-')) setDatabasesExpanded(true);
    setActiveSection(id);
  };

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

  const sections: Array<{ id: SettingsSection; label: string; icon: React.ComponentType<{ className?: string }>; hasSubsections?: boolean }> = [
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'statistics', label: 'Statistics & Analytics', icon: BarChart3 },
    { id: 'products', label: 'Products', icon: BarChart3 },
    { id: 'clusters', label: 'Clusters / Groups', icon: Target },
    { id: 'accounts', label: 'Accounts', icon: Building2 },
    { id: 'persons', label: 'People', icon: Users },
    { id: 'customers', label: 'Customers', icon: Contact },
    { id: 'roles', label: 'Roles', icon: UserCog },
    { id: 'activities', label: 'Activities', icon: ListChecks },
    { id: 'email-capture', label: 'Email capture', icon: Mail },
    { id: 'my-sources', label: 'My sources', icon: FolderSync },
    { id: 'calendar', label: 'Calendar', icon: CalendarDays },
    { id: 'voice-notes', label: 'Voice notes', icon: Mic },
    { id: 'opportunities', label: 'Opportunities & Links', icon: LinkIcon },
    { id: 'product-highlights', label: 'Product Highlights', icon: Highlighter },
    { id: 'images', label: 'Images', icon: Image },
    { id: 'ai', label: 'AI / Ollama', icon: Cpu },
    { id: 'backup', label: 'Backup & Scheduler', icon: HardDrive },
    { id: 'import-export', label: 'Import / Export', icon: PackageOpen },
    ...(linkedInEnabled ? [{ id: 'linkedin' as const, label: 'LinkedIn', icon: Linkedin }] : []),
    { id: 'webhooks', label: 'Webhooks', icon: Webhook },
    { id: 'mcp', label: 'MCP', icon: Plug },
    { id: 'admin', label: 'Admin', icon: ShieldCheck },
    { id: 'about', label: 'About', icon: Info },
    { id: 'debug', label: 'Debug', icon: Bug, hasSubsections: true },
    { id: 'databases', label: 'Databases', icon: Database, hasSubsections: true },
  ];

  const debugSubsections: Array<{ id: 'debug-monitoring' | 'debug-docs' | 'debug-frontend'; label: string }> = [
    { id: 'debug-monitoring', label: 'Backend Monitoring' },
    { id: 'debug-frontend', label: 'Frontend Console' },
    { id: 'debug-docs', label: 'FastAPI Docs' },
  ];

  const databaseSubsections: Array<{ id: 'databases-sqlite' | 'databases-milvus'; label: string }> = [
    { id: 'databases-sqlite', label: 'SQLite Browser' },
    { id: 'databases-milvus', label: 'Milvus Browser' },
  ];

  return (
    <div className="min-h-screen bg-apple-gray-50 bx-set">
      <TopNav />

      <div className="flex bx-set-wrap">
        <div className="w-64 min-h-[calc(100vh-64px)] bg-surface border-r border-apple-gray-200 p-4 bx-set-nav">
          <div className="flex items-center gap-2 mb-6 bx-set-navtitle">
            <Settings className="w-5 h-5 text-apple-gray-700" />
            <h1 className="text-lg font-semibold text-apple-gray-900">Settings</h1>
          </div>
          {bubble ? (
            <SettingsNav
              active={activeSection}
              onSelect={selectSection}
              linkedInEnabled={linkedInEnabled}
              status={status}
              debugExpanded={debugExpanded}
              setDebugExpanded={setDebugExpanded}
              databasesExpanded={databasesExpanded}
              setDatabasesExpanded={setDatabasesExpanded}
            />
          ) : (
          <nav className="space-y-1">
            {SETTINGS_NAV_GROUPS.map((group) => (
              <div key={group.label} className="pb-2">
                <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-apple-gray-400">{group.label}</div>
            {group.ids.map((id) => sections.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => !!s).map((section) => {
              const isDebug = section.id === 'debug';
              const isDatabases = section.id === 'databases';
              const isExpanded = (isDebug && debugExpanded) || (isDatabases && databasesExpanded);
              const isActive = activeSection === section.id;
              const SectionIcon = section.icon;
              return (
                <div key={section.id}>
                  <button
                    onClick={() => {
                      if (section.hasSubsections) {
                        if (isDebug) {
                          const newExpanded = !debugExpanded;
                          setDebugExpanded(newExpanded);
                          if (newExpanded) setActiveSection('debug-monitoring');
                        } else if (isDatabases) {
                          const newExpanded = !databasesExpanded;
                          setDatabasesExpanded(newExpanded);
                          if (newExpanded) setActiveSection('databases-sqlite');
                        }
                      } else {
                        setActiveSection(section.id);
                      }
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors ${
                      isActive ? 'bg-apple-blue-50 text-apple-blue-700' : 'text-apple-gray-700 hover:bg-apple-gray-100'
                    }`}
                  >
                    <SectionIcon className="w-4 h-4" />
                    {section.label}
                    {section.hasSubsections && (
                      <ChevronRight className={`w-4 h-4 ml-auto transition-transform ${isExpanded ? 'rotate-90' : ''}`} />
                    )}
                  </button>
                  {isDebug && isExpanded && (
                    <div className="ml-4 mt-1 space-y-1">
                      {debugSubsections.map((subsection) => (
                        <button
                          key={subsection.id}
                          onClick={() => setActiveSection(subsection.id)}
                          className={`w-full flex items-center gap-3 px-3 py-2 text-xs font-medium rounded-lg transition-colors ${
                            activeSection === subsection.id
                              ? 'bg-apple-blue-100 text-apple-blue-800'
                              : 'text-apple-gray-600 hover:bg-apple-gray-50'
                          }`}
                        >
                          <div className="w-1.5 h-1.5 bg-apple-gray-400 rounded-full" />
                          {subsection.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {isDatabases && isExpanded && (
                    <div className="ml-4 mt-1 space-y-1">
                      {databaseSubsections.map((subsection) => (
                        <button
                          key={subsection.id}
                          onClick={() => setActiveSection(subsection.id)}
                          className={`w-full flex items-center gap-3 px-3 py-2 text-xs font-medium rounded-lg transition-colors ${
                            activeSection === subsection.id
                              ? 'bg-apple-blue-100 text-apple-blue-800'
                              : 'text-apple-gray-600 hover:bg-apple-gray-50'
                          }`}
                        >
                          <div className="w-1.5 h-1.5 bg-apple-gray-400 rounded-full" />
                          {subsection.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
              </div>
            ))}
          </nav>
          )}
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
              <SettingsOverview onSelect={selectSection} linkedInEnabled={linkedInEnabled} status={status} data={overviewData} />
            )}
            {activeSection === 'appearance' && <AppearanceSection />}
            {activeSection === 'admin' && <AdminSection />}
            {activeSection === 'about' && <AboutSection />}
            {activeSection === 'mcp' && <McpSection />}
            {activeSection === 'linkedin' && <LinkedInSection />}
            {activeSection === 'webhooks' && <WebhooksSection onMessage={setMessage} />}
            {activeSection === 'import-export' && <ImportExportSection accounts={accounts} onOpenAdmin={() => setActiveSection('admin')} />}
            {activeSection === 'statistics' && <StatisticsDashboard onOpenProducts={() => selectSection('products')} />}
            {activeSection === 'products' && <ProductHeatmapPage embedded />}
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
                onOpenAdmin={() => setActiveSection('admin')}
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

            {activeSection === 'calendar' && <CalendarSection accounts={accounts} persons={persons} onMessage={setMessage} />}

            {activeSection === 'email-capture' && <EmailCaptureSection accounts={accounts} onMessage={setMessage} />}
            {activeSection === 'my-sources' && <MySourcesSection onMessage={setMessage} onOpenFeatures={() => {
              setActiveSection('admin');
              window.setTimeout(() => document.getElementById('admin-features')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
            }} />}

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
              />
            )}

            {activeSection === 'databases-sqlite' && <SQLiteBrowser />}
            {activeSection === 'databases-milvus' && <MilvusBrowser />}
            </Suspense>
            </PanelErrorBoundary>
            
          </div>
        </div>
      </div>

      {confirmDialog && (
        <ModalDialog
          title={confirmDialog.title}
          message={confirmDialog.message}
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => setConfirmDialog(null)}
        />
      )}
    </div>
  );
}

export default SettingsPage;
