/**
 * Opportunities & Links Administration Section - ENHANCED
 * ========================================================
 * 
 * Professional management interface for Salesforce Opportunities and external links.
 * Optimized for handling thousands of records with:
 * - Virtual scrolling for performance
 * - Bulk operations (archive, delete, move)
 * - Enhanced filtering and sorting
 * - Export to CSV
 * - Debounced search
 */

import { rowButtonProps } from '../../../utils/a11y';
import { useState, useEffect, useMemo } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { SectionHeader, primaryActionClass, secondaryActionClass, useIsBubble } from './SectionHeader';
import {
  PipelineBoard,
  PipelineEmpty,
  PipelineFilters,
  PipelineList,
  PipelineTiles,
  LinksPanel,
  kindOf,
  type LinkKind,
  type ListSort,
  type RowCtx,
} from './PipelineViews';
import { PipelineSummaryBar } from '../../opportunities/PipelineSummaryBar';
import { StatusPill } from '../../opportunities/StatusPill';
import { opportunityBreakdown } from '../../../utils/counts/countLabels';
import { DEFAULT_STALE_DAYS, formatMoney, isStale, newOpportunityDefaults, summarize, todayIso } from '../../../utils/opportunity/pipeline';
import {
  Link as LinkIcon,
  Search,
  Plus,
  // Edit,
  // Trash2,
  Archive,
  ArchiveRestore,
  ExternalLink,
  FileText,
  X,
  Check,
  Sparkles,
  Download,
  CheckSquare,
  Square,
  ArrowUp,
  ArrowDown,
  Filter,
  Trash,
  ChevronDown,
  ChevronRight,
  Box,
  Cloud,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import {
  getOpportunities,
  createOpportunity,
  updateOpportunity,
  deleteOpportunity,
  archiveOpportunity,
  unarchiveOpportunity,
  getAccounts,
  getAllAccountNotes,
  type Opportunity,
  type OpportunityCreate,
  type OpportunityUpdate,
} from '../../../services/api';
import type { Account, Note } from '../../../types';
import { Globe, LayoutGrid, Calendar } from 'lucide-react';
import UnsavedChangesDialog from '../../common/UnsavedChangesDialog';
import { useDialogClose, useEscapeClose } from '../../../hooks/useDialogClose';
import { detectLinkType } from '../../../utils/ui';
import { getAccountBrand } from '../../../utils/account';
import { getAccountNameClass } from '../../../utils/account/maskAccountNames';
import { getUserPreferences } from '../../../services/api/user-preferences.api';
import { confirmDialog } from '../../common/confirmDialog';
import { getString, setString } from '../../../utils/storage';

interface OpportunitiesSectionProps {
  onMessage: (message: { type: 'success' | 'error'; text: string }) => void;
  /** The Opportunities page reuses this section: no title block and no summary tiles (the page draws its own). */
  page?: boolean;
  /** Days after which an open opportunity counts as stale (default 14). */
  staleDays?: number;
  /** Start with the "not checked for N+ days" filter on. */
  initialStaleOnly?: boolean;
  /** Include opportunities of personal accounts (page chip "Include private"). */
  includePrivate?: boolean;
  /** Bumped by the page to reload (after the pipeline review, or when the page is shown again). */
  reloadKey?: number;
}

type SortField = ListSort;
type SortDirection = 'asc' | 'desc';

export function OpportunitiesSection({ onMessage, page = false, staleDays = DEFAULT_STALE_DAYS, initialStaleOnly = false, includePrivate = false, reloadKey = 0 }: OpportunitiesSectionProps) {
  const bubble = useIsBubble();
  const navigate = useNavigate();
  // Bubble: board or list, extra filters (all client side; Insights keeps its own filter bar).
  const [view, setView] = useState<'board' | 'list'>(() => (getString('pipeline-view') === 'list' ? 'list' : 'board'));
  const [kinds, setKinds] = useState<Set<LinkKind>>(new Set());
  const [stageFilter, setStageFilter] = useState('');
  const [staleOnly, setStaleOnly] = useState(initialStaleOnly);
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedAccountIds, setSelectedAccountIds] = useState<number[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [showSalesforce, setShowSalesforce] = useState(true);
  const [showOtherLinks, setShowOtherLinks] = useState(true);
  const [editingOpportunity, setEditingOpportunity] = useState<Opportunity | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [formData, setFormData] = useState<OpportunityCreate>({
    title: '',
    link: '',
    account_id: 0,
    note_ids: [],
  });

  // Sorting state
  const [sortField, setSortField] = useState<SortField>('account');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  // Bulk operations state
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkMode, setBulkMode] = useState(false);

  // Account picker state
  const [showAccountPopup, setShowAccountPopup] = useState(false);
  const [accountSearchQuery, setAccountSearchQuery] = useState('');
  
  // Collapse state for accounts (start with all collapsed)
  const [collapsedAccounts, setCollapsedAccounts] = useState<Set<number>>(() => {
    // Initialize with all account IDs to collapse them by default
    return new Set(accounts.map(a => a.id));
  });

  // Account name masking and notes for assignment
  const [maskAccountNames, setMaskAccountNames] = useState(false);
  const [accountNotes, setAccountNotes] = useState<Note[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [noteSearchQuery, setNoteSearchQuery] = useState('');
  const [showAccountPickerInForm, setShowAccountPickerInForm] = useState(false);
  
  // Update collapsed state when accounts change
  useEffect(() => {
    if (!bubble && accounts.length > 0 && collapsedAccounts.size === 0) {
      setCollapsedAccounts(new Set(accounts.map(a => a.id)));
    }
  }, [accounts]);
  
  // Helper function to mask account names in text
  const maskAccountNameInText = (text: string): JSX.Element => {
    if (!maskAccountNames || !text) {
      return <>{text}</>;
    }

    // Find all account names in the text and wrap them with blur
    let parts: (string | JSX.Element)[] = [text];
    
    accounts.forEach((account, accountIndex) => {
      const newParts: (string | JSX.Element)[] = [];
      parts.forEach((part, partIndex) => {
        if (typeof part === 'string') {
          const regex = new RegExp(`(${account.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
          const segments = part.split(regex);
          segments.forEach((segment, segmentIndex) => {
            if (segment.toLowerCase() === account.name.toLowerCase()) {
              newParts.push(
                <span key={`${accountIndex}-${partIndex}-${segmentIndex}`} className="blur-sm select-none">
                  {segment}
                </span>
              );
            } else if (segment) {
              newParts.push(segment);
            }
          });
        } else {
          newParts.push(part);
        }
      });
      parts = newParts;
    });

    return <>{parts}</>;
  };

  // Link-type detection delegates to the shared helper (utils/ui/linkIcons)
  // so the classification stays identical across the entire app; this only
  // maps the shared type to the lucide icon + brand color used by this chip.
  const getLinkType = (link: string): { type: string; icon: any; color: string } => {
    switch (detectLinkType(link)) {
      case 'salesforce': return { type: 'Salesforce', icon: Cloud, color: '#00A1E0' };
      case 'box': return { type: 'Box', icon: Box, color: '#0061D5' };
      case 'sharepoint': return { type: 'SharePoint', icon: Cloud, color: '#0078D4' };
      case 'mural': return { type: 'Mural', icon: LayoutGrid, color: '#6366F1' };
      case 'monday': return { type: 'monday.com', icon: Calendar, color: '#FF3D57' };
      case 'sizing': return { type: 'Sizing', icon: SlidersHorizontal, color: '#009D9A' };
      case 'internal': return { type: 'Internal', icon: Globe, color: '#0F62FE' };
      default: return { type: 'Link', icon: ExternalLink, color: '#6B7280' };
    }
  };
  
  const toggleAccountCollapse = (accountId: number) => {
    const newCollapsed = new Set(collapsedAccounts);
    if (newCollapsed.has(accountId)) {
      newCollapsed.delete(accountId);
    } else {
      newCollapsed.add(accountId);
    }
    setCollapsedAccounts(newCollapsed);
  };

  // Load user preferences on mount
  useEffect(() => {
    const loadPreferences = async () => {
      try {
        const prefs = await getUserPreferences();
        setMaskAccountNames(prefs.mask_account_names);
      } catch (error) {
        console.error('Failed to load user preferences:', error);
      }
    };
    loadPreferences();
  }, []);

  // Load account notes when account is selected in form
  useEffect(() => {
    const loadNotes = async () => {
      if (formData.account_id > 0) {
        try {
          setLoadingNotes(true);
          const notes = await getAllAccountNotes(formData.account_id);
          setAccountNotes(notes);
        } catch (error) {
          console.error('Failed to load account notes:', error);
          setAccountNotes([]);
        } finally {
          setLoadingNotes(false);
        }
      } else {
        setAccountNotes([]);
      }
    };
    loadNotes();
  }, [formData.account_id]);

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => {
    loadData();
  }, [debouncedSearch, selectedAccountIds, showArchived, showSalesforce, showOtherLinks, includePrivate, reloadKey]);

  // Esc (shared stack, #156): the account popup first, then the create/edit panel (asks when it
  // holds unsaved input), and bulk mode.
  const formDirty = editingOpportunity
    ? formData.title !== editingOpportunity.title
      || formData.link !== editingOpportunity.link
      || formData.account_id !== editingOpportunity.account_id
    : !!(formData.title.trim() || formData.link.trim() || formData.account_id);
  const panelClose = useDialogClose({
    dirty: formDirty,
    onClose: () => cancelEdit(),
    onSave: () => (isCreating ? handleCreate() : handleUpdate()),
    active: isCreating || !!editingOpportunity,
    onEscape: () => {
      if (showAccountPopup) {
        setShowAccountPopup(false);
        return true;
      }
      return false;
    },
  });
  useEscapeClose(() => {
    setBulkMode(false);
    setSelectedIds(new Set());
  }, bulkMode && !isCreating && !editingOpportunity);

  const loadData = async () => {
    try {
      setLoading(true);
      const [oppsData, accountsData] = await Promise.all([
        getOpportunities({
          search: debouncedSearch || undefined,
          account_id: selectedAccountIds.length === 1 ? selectedAccountIds[0] : undefined,
          archived: showArchived,
          include_private: includePrivate || undefined,
        }),
        getAccounts(),
      ]);
      
      // Filter by multiple accounts on frontend if needed
      let filteredOpps = oppsData;
      if (selectedAccountIds.length > 1) {
        filteredOpps = oppsData.filter(opp => selectedAccountIds.includes(opp.account_id));
      }
      
      // Filter by type (Salesforce vs Other Links)
      if (!showSalesforce || !showOtherLinks) {
        filteredOpps = filteredOpps.filter(opp => {
          if (showSalesforce && !showOtherLinks) return opp.is_salesforce;
          if (!showSalesforce && showOtherLinks) return !opp.is_salesforce;
          return true;
        });
      }
      
      setOpportunities(filteredOpps);
      setAccounts(accountsData);
    } catch (error) {
      console.error('Failed to load opportunities:', error);
      onMessage({ type: 'error', text: 'Failed to load opportunities' });
    } finally {
      setLoading(false);
    }
  };

  // Bubble filters: link kind, stage and stale. Stage and stale only concern opportunities, so links drop out.
  const filteredOpportunities = useMemo(() => {
    if (!bubble && !page) return opportunities;
    return opportunities.filter(opp => {
      if (kinds.size > 0 && !kinds.has(kindOf(opp))) return false;
      if (stageFilter || staleOnly) {
        if (!opp.is_salesforce) return false;
        if (stageFilter === 'none' ? !!opp.stage : stageFilter && opp.stage !== stageFilter) return false;
        if (staleOnly && !isStale(opp, staleDays)) return false;
      }
      return true;
    });
  }, [bubble, page, opportunities, kinds, stageFilter, staleOnly, staleDays]);

  // Sorted and filtered opportunities
  const sortedOpportunities = useMemo(() => {
    const sorted = [...filteredOpportunities];
    
    sorted.sort((a, b) => {
      let comparison = 0;
      
      switch (sortField) {
        case 'title':
          comparison = a.title.localeCompare(b.title);
          break;
        case 'account':
          comparison = a.account_name.localeCompare(b.account_name);
          break;
        case 'type':
          comparison = (a.is_salesforce ? 1 : 0) - (b.is_salesforce ? 1 : 0);
          break;
        case 'notes':
          comparison = a.notes_count - b.notes_count;
          break;
        case 'amount':
          comparison = (a.amount ?? -1) - (b.amount ?? -1);
          break;
        case 'checked':
          comparison = (a.last_checked ?? '').localeCompare(b.last_checked ?? '');
          break;
      }
      
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    
    return sorted;
  }, [filteredOpportunities, sortField, sortDirection]);

  // Label only: what the "shown" total is made of (open + untracked + closed)
  const breakdown = useMemo(() => {
    let open = 0, closed = 0, untracked = 0;
    for (const o of sortedOpportunities) {
      if (!o.stage) untracked += 1;
      else if (o.stage === 'closed') closed += 1;
      else open += 1;
    }
    return { open, untracked, closed };
  }, [sortedOpportunities]);
  const breakdownText = sortedOpportunities.length > 0 ? opportunityBreakdown(breakdown) : '';
  const breakdownTitle = `${sortedOpportunities.length} rows listed: ${breakdownText}. "Open" counts opportunities with a stage that is not closed.`;

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const handleMarkChecked = async (opp: Opportunity) => {
    // Show it at once: only this card loses "Stale" (the reload below confirms it)
    setOpportunities(prev => prev.map(o => (o.id === opp.id ? { ...o, last_checked: todayIso() } : o)));
    try {
      await updateOpportunity(opp.id, { last_checked: todayIso() });
      onMessage({ type: 'success', text: 'Marked as checked' });
      loadData();
    } catch (error) {
      console.error('Failed to mark as checked:', error);
      loadData();
      onMessage({ type: 'error', text: 'Failed to mark as checked' });
    }
  };

  const toggleKind = (kind: LinkKind) =>
    setKinds(prev => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });

  const changeView = (next: 'board' | 'list') => {
    setView(next);
    setString('pipeline-view', next);
  };

  const toggleAccountFilter = (accountId: number) => {
    setSelectedAccountIds(prev =>
      prev.includes(accountId)
        ? prev.filter(id => id !== accountId)
        : [...prev, accountId]
    );
  };

  const handleCreate = async () => {
    if (!formData.title || !formData.link || !formData.account_id) {
      onMessage({ type: 'error', text: 'Please fill in all required fields' });
      return;
    }

    try {
      await createOpportunity({ ...newOpportunityDefaults(detectLinkType(formData.link) === 'salesforce'), ...formData });
      onMessage({ type: 'success', text: 'Opportunity created successfully' });
      setIsCreating(false);
      setFormData({ title: '', link: '', account_id: 0, note_ids: [] });
      loadData();
    } catch (error) {
      console.error('Failed to create opportunity:', error);
      onMessage({ type: 'error', text: 'Failed to create opportunity' });
    }
  };

  const handleUpdate = async () => {
    if (!editingOpportunity) return;

    try {
      const updates: OpportunityUpdate = {
        title: formData.title,
        link: formData.link,
        account_id: formData.account_id,
      };
      await updateOpportunity(editingOpportunity.id, updates);
      onMessage({ type: 'success', text: 'Opportunity updated successfully' });
      setEditingOpportunity(null);
      setFormData({ title: '', link: '', account_id: 0, note_ids: [] });
      loadData();
    } catch (error) {
      console.error('Failed to update opportunity:', error);
      onMessage({ type: 'error', text: 'Failed to update opportunity' });
    }
  };

  // Unused functions - kept for future use
  // const handleDelete = async (id: string) => {
  //   if (!confirm('Are you sure you want to delete this opportunity/link?')) return;
  //   try {
  //     await deleteOpportunity(id);
  //     onMessage({ type: 'success', text: 'Opportunity deleted successfully' });
  //     loadData();
  //   } catch (error) {
  //     console.error('Failed to delete opportunity:', error);
  //     onMessage({ type: 'error', text: 'Failed to delete opportunity' });
  //   }
  // };

  // const handleArchive = async (id: string) => {
  //   try {
  //     await archiveOpportunity(id);
  //     onMessage({ type: 'success', text: 'Opportunity archived successfully' });
  //     loadData();
  //   } catch (error) {
  //     console.error('Failed to archive opportunity:', error);
  //     onMessage({ type: 'error', text: 'Failed to archive opportunity' });
  //   }
  // };

  // const handleUnarchive = async (id: string) => {
  //   try {
  //     await unarchiveOpportunity(id);
  //     onMessage({ type: 'success', text: 'Opportunity unarchived successfully' });
  //     loadData();
  //   } catch (error) {
  //     console.error('Failed to unarchive opportunity:', error);
  //     onMessage({ type: 'error', text: 'Failed to unarchive opportunity' });
  //   }
  // };

  // Bulk operations
  const toggleSelection = (id: number) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedIds(newSelected);
  };

  const selectAll = () => {
    if (selectedIds.size === sortedOpportunities.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(sortedOpportunities.map(opp => opp.id)));
    }
  };

  const handleBulkArchive = async () => {
    if (selectedIds.size === 0) return;
    if (!(await confirmDialog({ title: 'Archive opportunities?', message: `Archive ${selectedIds.size} opportunities?`, confirmLabel: 'Archive' }))) return;

    try {
      await Promise.all(
        Array.from(selectedIds).map(id => archiveOpportunity(id))
      );
      onMessage({ type: 'success', text: `${selectedIds.size} opportunities archived` });
      setSelectedIds(new Set());
      setBulkMode(false);
      loadData();
    } catch (error) {
      console.error('Failed to bulk archive:', error);
      onMessage({ type: 'error', text: 'Failed to archive some opportunities' });
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    if (!(await confirmDialog({ title: 'Delete opportunities?', message: `Delete ${selectedIds.size} opportunities? This cannot be undone.`, confirmLabel: 'Delete' }))) return;

    try {
      await Promise.all(
        Array.from(selectedIds).map(id => deleteOpportunity(id))
      );
      onMessage({ type: 'success', text: `${selectedIds.size} opportunities deleted` });
      setSelectedIds(new Set());
      setBulkMode(false);
      loadData();
    } catch (error) {
      console.error('Failed to bulk delete:', error);
      onMessage({ type: 'error', text: 'Failed to delete some opportunities' });
    }
  };

  const handleBulkUnarchive = async () => {
    if (selectedIds.size === 0) return;

    try {
      await Promise.all(
        Array.from(selectedIds).map(id => unarchiveOpportunity(id))
      );
      onMessage({ type: 'success', text: `${selectedIds.size} opportunities unarchived` });
      setSelectedIds(new Set());
      setBulkMode(false);
      loadData();
    } catch (error) {
      console.error('Failed to bulk unarchive:', error);
      onMessage({ type: 'error', text: 'Failed to unarchive some opportunities' });
    }
  };

  // Export to CSV
  const exportToCSV = () => {
    const headers = ['Title', 'Link', 'Account', 'Type', 'Notes Count', 'Archived'];
    const rows = sortedOpportunities.map(opp => [
      opp.title,
      opp.link,
      opp.account_name,
      opp.is_salesforce ? 'Salesforce' : 'Other',
      opp.notes_count.toString(),
      opp.archived ? 'Yes' : 'No',
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.map(cell => `"${cell.replace(/"/g, '""')}"`).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `opportunities_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    onMessage({ type: 'success', text: `Exported ${sortedOpportunities.length} opportunities to CSV` });
  };

  const startEdit = (opp: Opportunity) => {
    setEditingOpportunity(opp);
    setFormData({
      title: opp.title,
      link: opp.link,
      account_id: opp.account_id,
      note_ids: opp.note_ids,
    });
  };

  const cancelEdit = () => {
    setEditingOpportunity(null);
    setIsCreating(false);
    setFormData({ title: '', link: '', account_id: 0, note_ids: [] });
  };

  // Group opportunities by account and type
  const groupedByAccount = useMemo(() => {
    const groups: Record<number, { account: Account; opportunities: Opportunity[] }> = {};
    
    sortedOpportunities.forEach(opp => {
      if (!groups[opp.account_id]) {
        const account = accounts.find(a => a.id === opp.account_id);
        if (account) {
          groups[opp.account_id] = { account, opportunities: [] };
        }
      }
      if (groups[opp.account_id]) {
        groups[opp.account_id].opportunities.push(opp);
      }
    });
    
    return groups;
  }, [sortedOpportunities, accounts]);

  const rowCtx: RowCtx = {
    accountById: new Map(accounts.map(a => [a.id, a])),
    maskAccountNames,
    maskText: maskAccountNameInText,
    bulkMode,
    selectedIds,
    onToggleSelect: toggleSelection,
    onEdit: startEdit,
    onOpen: opp => navigate(`/opportunities/${opp.id}`),
    onMarkChecked: handleMarkChecked,
    staleDays,
  };

  const toolButtons = (
    <>
            <button onClick={exportToCSV} disabled={sortedOpportunities.length === 0} className={secondaryActionClass}>
              <Download className="w-4 h-4" />
              Export
            </button>
            <button
              onClick={() => {
                setBulkMode(!bulkMode);
                setSelectedIds(new Set());
              }}
              className={bulkMode ? `${secondaryActionClass} !bg-apple-gray-900 !text-white hover:!bg-black` : secondaryActionClass}
              aria-pressed={bulkMode}
            >
              <CheckSquare className="w-4 h-4" />
              Bulk
            </button>
            <button onClick={() => setIsCreating(true)} className={primaryActionClass}>
              <Plus className="w-4 h-4" />
              New link
            </button>
    </>
  );

  return (
    <div className="bx-cs-opps space-y-5">
      {page && (
        <div className="opp-page-tools">
          <span className="opp-page-count" title={breakdownTitle}>{sortedOpportunities.length} shown{breakdownText ? ` · ${breakdownText}` : ''}</span>
          {toolButtons}
        </div>
      )}
      {!page && <SectionHeader
        title={`${bubble ? 'Opportunities & pipeline' : 'Opportunities & Links'} (${sortedOpportunities.length})`}
        description={bubble ? 'Your open deals by stage, plus the links you keep per account.' : 'Salesforce opportunities and external links per account.'}
        actions={
          <>
            <RouterLink to="/opportunities" className={secondaryActionClass}>
              <Target className="w-4 h-4" />
              Open the Opportunities page
            </RouterLink>
            {toolButtons}
          </>
        }
      />}

      {bubble ? (
        <>
          {!page && !showArchived && summarize(filteredOpportunities).tracked > 0 && (
            <PipelineTiles summary={summarize(filteredOpportunities, staleDays)} staleDays={staleDays} />
          )}
          <PipelineFilters
            search={searchTerm}
            onSearch={setSearchTerm}
            accountCount={selectedAccountIds.length}
            onPickAccounts={() => setShowAccountPopup(true)}
            kinds={kinds}
            onToggleKind={toggleKind}
            stage={stageFilter}
            onStage={setStageFilter}
            staleOnly={staleOnly}
            staleLabel={page ? `Not checked for ${staleDays}+ days` : undefined}
            onStaleOnly={() => setStaleOnly(v => !v)}
            showArchived={showArchived}
            onArchived={() => setShowArchived(v => !v)}
            view={view}
            onView={changeView}
          />
        </>
      ) : (
        !page && !showArchived && <PipelineSummaryBar summary={summarize(opportunities, staleDays)} staleDays={staleDays} />
      )}

      {/* Bulk Actions Bar */}
      {bulkMode && (
        <div className="bg-gradient-to-r from-purple-50 to-blue-50 border border-techsales rounded-xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <button
                onClick={selectAll}
                className="flex items-center gap-2 text-sm font-semibold text-techsales-dark hover:text-purple-900 transition-colors"
              >
                {selectedIds.size === sortedOpportunities.length ? (
                  <CheckSquare className="w-5 h-5" />
                ) : (
                  <Square className="w-5 h-5" />
                )}
                {selectedIds.size === sortedOpportunities.length ? 'Deselect All' : 'Select All'}
              </button>
              <div className="h-6 w-px bg-techsales"></div>
              <span className="text-sm text-techsales-dark font-semibold">
                {selectedIds.size} selected
              </span>
            </div>
            <div className="flex gap-2">
              {showArchived ? (
                <button
                  onClick={handleBulkUnarchive}
                  disabled={selectedIds.size === 0}
                  className="px-4 py-2.5 bg-success text-white rounded-xl hover:bg-success-hover transition-all text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 shadow-sm"
                >
                  <ArchiveRestore className="w-4 h-4" />
                  Unarchive Selected
                </button>
              ) : (
                <button
                  onClick={handleBulkArchive}
                  disabled={selectedIds.size === 0}
                  className="px-4 py-2.5 bg-warning text-white rounded-xl hover:bg-warning-hover transition-all text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 shadow-sm"
                >
                  <Archive className="w-4 h-4" />
                  Archive Selected
                </button>
              )}
              <button
                onClick={handleBulkDelete}
                disabled={selectedIds.size === 0}
                className="px-4 py-2.5 bg-error text-white rounded-xl hover:bg-error-hover transition-all text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 shadow-sm"
              >
                <Trash className="w-4 h-4" />
                Delete Selected
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Filters Bar (Insights; Bubble uses PipelineFilters above) */}
      {!bubble && <div className="bx-cs-filters bg-surface rounded-lg border border-gray-200 shadow-sm p-3">
        <div className="grid grid-cols-1 md:grid-cols-[2fr_2fr_3fr_auto_auto] gap-2">
          {/* Search */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Search</label>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 transform -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
              <input
                type="text"
                placeholder="Search title or link..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-8 pr-2.5 py-2 border border-gray-300 rounded focus:ring-1 focus:ring-blue-500 focus:border-primary transition-all text-sm bg-surface"
              />
            </div>
          </div>

          {/* Account Filter */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">
              Accounts
            </label>
            <button
              onClick={() => setShowAccountPopup(true)}
              className="w-full px-2.5 py-2 border border-gray-300 rounded hover:border-gray-400 hover:bg-gray-50 transition-all text-left flex items-center justify-between text-sm bg-surface"
            >
              <span className="text-gray-700 font-medium">
                {selectedAccountIds.length === 0 ? 'All Accounts' : `${selectedAccountIds.length} selected`}
              </span>
              <Filter className="w-3.5 h-3.5 text-gray-400" />
            </button>
          </div>

          {/* Type Filter */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Type</label>
            <div className="bx-cs-seg bx-cs-seg-fill flex gap-1.5">
              <button
                onClick={() => setShowSalesforce(!showSalesforce)}
                className={`flex-1 px-2.5 py-2 rounded-lg text-sm font-semibold transition-all flex items-center justify-center gap-1 ${showSalesforce ? 'is-active' : ''} ${
                  showSalesforce
                    ? 'bg-primary text-white shadow-sm'
                    : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
                }`}
              >
                <Cloud className="w-3.5 h-3.5" />
                Salesforce
              </button>
              <button
                onClick={() => setShowOtherLinks(!showOtherLinks)}
                className={`flex-1 px-2.5 py-2 rounded-lg text-sm font-semibold transition-all flex items-center justify-center gap-1 ${showOtherLinks ? 'is-active' : ''} ${
                  showOtherLinks
                    ? 'bg-primary text-white shadow-sm'
                    : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
                }`}
              >
                <LinkIcon className="w-3.5 h-3.5" />
                Link
              </button>
            </div>
          </div>

          {/* Show Archived */}
          <div className="flex items-end">
            <button
              onClick={() => setShowArchived(!showArchived)}
              className={`px-2.5 py-2 rounded-lg transition-all flex items-center justify-center gap-1 text-sm font-semibold ${
                showArchived
                  ? 'bg-primary text-white shadow-sm'
                  : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
              }`}
            >
              <Archive className="w-3.5 h-3.5" />
              Archived
            </button>
          </div>
          {page && (
            <div className="flex items-end">
              <button
                onClick={() => setStaleOnly(v => !v)}
                aria-pressed={staleOnly}
                className={`px-2.5 py-2 rounded-lg transition-all flex items-center justify-center gap-1 text-sm font-semibold ${
                  staleOnly ? 'bg-primary text-white shadow-sm' : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
                }`}
              >
                Not checked for {staleDays}+ days
              </button>
            </div>
          )}
        </div>

        {/* Sorting Controls */}
        <div className="mt-3 pt-3 border-t border-gray-200">
          <div className="bx-cs-sort flex items-center gap-1.5">
            <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mr-1">Sort:</span>
            {(['title', 'account', 'type', 'notes'] as SortField[]).map((field) => (
              <button
                key={field}
                onClick={() => toggleSort(field)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all flex items-center gap-1 ${sortField === field ? 'is-active' : ''} ${
                  sortField === field
                    ? 'bg-primary text-white shadow-sm'
                    : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                }`}
              >
                {field.charAt(0).toUpperCase() + field.slice(1)}
                {sortField === field && (
                  sortDirection === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                )}
              </button>
            ))}
          </div>
        </div>
      </div>}

      {panelClose.confirming && (
        <UnsavedChangesDialog onSaveAndClose={panelClose.saveAndClose} onDiscard={panelClose.discard} onKeepEditing={panelClose.keepEditing} />
      )}

      {/* Account Selection Popup */}
      {showAccountPopup && (
        <>
          <div role="presentation"
            className="fixed inset-0 bg-black bg-opacity-25 z-40"
            onClick={() => {
              setShowAccountPopup(false);
              setAccountSearchQuery('');
            }}
          />
          <div className="fixed left-1/2 top-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 w-[500px] bg-surface rounded-xl shadow-2xl border border-gray-200 max-h-[600px] flex flex-col">
            <div className="p-4 border-b border-gray-200">
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-base font-semibold text-gray-900">Select Accounts</h4>
                <button
                  onClick={() => {
                    setShowAccountPopup(false);
                    setAccountSearchQuery('');
                  }}
                  className="text-gray-500 hover:text-gray-700 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4.5 h-4.5 text-gray-400" />
                <input
                  type="text"
                  className="w-full pl-11 pr-4 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all text-base"
                  value={accountSearchQuery}
                  onChange={(e) => setAccountSearchQuery(e.target.value)}
                  placeholder="Search accounts..."
                  autoFocus
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {accounts
                .filter(account =>
                  account.name.toLowerCase().includes(accountSearchQuery.toLowerCase())
                )
                .sort((a, b) => a.name.localeCompare(b.name))
                .map(account => {
                  const brand = getAccountBrand(account);
                  const isSelected = selectedAccountIds.includes(account.id);
                  return (
                    <button
                      key={account.id}
                      onClick={() => toggleAccountFilter(account.id)}
                      className={`w-full text-left px-3.5 py-3 rounded-lg text-base transition-all flex items-center gap-3 ${
                        isSelected
                          ? 'bg-primary text-white shadow-sm'
                          : 'hover:bg-gray-100 text-gray-700'
                      }`}
                    >
                      <div
                        className="p-1.5 rounded flex-shrink-0"
                        style={{
                          backgroundColor: isSelected
                            ? 'rgba(255, 255, 255, 0.2)'
                            : (brand.bgColor ? `${brand.bgColor}20` : undefined)
                        }}
                      >
                        <brand.Icon
                          className="w-4 h-4"
                          style={{
                            color: isSelected
                              ? 'white'
                              : (brand.iconColor || brand.bgColor || undefined)
                          }}
                        />
                      </div>
                      <span className={`flex-1 font-medium ${getAccountNameClass(maskAccountNames)}`}>
                        {account.name}
                      </span>
                      {isSelected && <Check className="w-4 h-4" />}
                    </button>
                  );
                })}
            </div>
            <div className="p-3 border-t border-gray-200 flex justify-end">
              <button
                onClick={() => {
                  setShowAccountPopup(false);
                  setAccountSearchQuery('');
                }}
                className="px-4.5 py-2.5 bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors text-base font-medium"
              >
                Done
              </button>
            </div>
          </div>
        </>
      )}

      {/* Create/Edit Form */}
      {(isCreating || editingOpportunity) && (
        <div className="bg-surface rounded-lg border border-gray-200 shadow-sm p-3">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-info" />
              {isCreating ? 'Create Link' : 'Edit Link'}
            </h3>
            <button
              onClick={panelClose.requestClose}
              className="p-1 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition-all"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {/* Title */}
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-0.5">
                Title <span className="text-error">*</span>
              </label>
              <input
                type="text"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                className="w-full px-2.5 py-2 border border-gray-300 rounded focus:ring-1 focus:ring-blue-500 focus:border-primary transition-all text-sm"
                placeholder="e.g., Q1 2024 Opportunity"
              />
            </div>

            {/* Link/URL */}
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-0.5">
                Link/URL <span className="text-error">*</span>
              </label>
              <input
                type="url"
                value={formData.link}
                onChange={(e) => setFormData({ ...formData, link: e.target.value })}
                className="w-full px-2.5 py-2 border border-gray-300 rounded focus:ring-1 focus:ring-blue-500 focus:border-primary transition-all text-sm font-mono"
                placeholder="https://..."
              />
            </div>

            {/* Account */}
            <div className="col-span-2">
              <label className="block text-xs font-medium text-gray-700 mb-0.5">
                Account <span className="text-error">*</span>
              </label>
              <button
                onClick={() => setShowAccountPickerInForm(true)}
                className="w-full px-2.5 py-2 border border-gray-300 rounded hover:border-gray-400 hover:bg-gray-50 transition-all text-left flex items-center justify-between text-sm"
              >
                <span className={formData.account_id > 0 ? 'text-gray-900 font-medium' : 'text-gray-500'}>
                  {formData.account_id > 0
                    ? accounts.find(a => a.id === formData.account_id)?.name || 'Select an account...'
                    : 'Select an account...'}
                </span>
                <Filter className="w-3.5 h-3.5 text-gray-400" />
              </button>
            </div>

            {/* Note Assignment Section */}
            {formData.account_id > 0 && (
              <div className="col-span-2 border-t border-gray-200 pt-2 mt-1">
                <label className="block text-xs font-medium text-gray-700 mb-1 flex items-center gap-0.5">
                  <FileText className="w-3.5 h-3.5" />
                  Assign to Notes
                </label>
                {loadingNotes ? (
                  <div className="text-center py-2">
                    <div className="inline-block animate-spin rounded-full h-4 w-4 border-2 border-blue-600 border-t-transparent"></div>
                  </div>
                ) : accountNotes.length === 0 ? (
                  <p className="text-xs text-gray-500 italic py-1">No notes available</p>
                ) : (
                  <>
                    <div className="relative mb-1">
                      <Search className="absolute left-2.5 top-1/2 transform -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                      <input
                        type="text"
                        placeholder="Search notes..."
                        value={noteSearchQuery}
                        onChange={(e) => setNoteSearchQuery(e.target.value)}
                        className="w-full pl-8 pr-2.5 py-1.5 border border-gray-300 rounded focus:ring-1 focus:ring-blue-500 focus:border-primary transition-all text-xs"
                      />
                    </div>
                    <div className="max-h-24 overflow-y-auto space-y-0.5 border border-gray-200 rounded p-1">
                      {accountNotes
                        .filter(note =>
                          !noteSearchQuery ||
                          note.title.toLowerCase().includes(noteSearchQuery.toLowerCase())
                        )
                        .map((note) => {
                          const isAssigned = formData.note_ids?.includes(note.id) || false;
                          return (
                            <label
                              key={note.id}
                              className={`flex items-center gap-1.5 p-1 rounded cursor-pointer transition-all ${
                                isAssigned
                                  ? 'bg-info-light border border-info'
                                  : 'hover:bg-gray-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isAssigned}
                                onChange={(e) => {
                                  const currentNoteIds = formData.note_ids || [];
                                  const newNoteIds = e.target.checked
                                    ? [...currentNoteIds, note.id]
                                    : currentNoteIds.filter(id => id !== note.id);
                                  setFormData({ ...formData, note_ids: newNoteIds });
                                }}
                                className="rounded text-info focus:ring-blue-500 w-3.5 h-3.5"
                              />
                              <div className="flex-1 min-w-0">
                                <div className="text-xs font-medium text-gray-900 truncate">
                                  {note.title}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                    </div>
                    {(formData.note_ids?.length || 0) > 0 && (
                      <div className="mt-1 text-xs">
                        <p className="text-info font-medium">
                          {formData.note_ids?.length} total linked item{formData.note_ids?.length !== 1 ? 's' : ''}
                        </p>
                        {formData.note_ids && formData.note_ids.length > accountNotes.filter(n => formData.note_ids?.includes(n.id)).length && (
                          <p className="text-gray-500 italic">
                            (includes {formData.note_ids.length - accountNotes.filter(n => formData.note_ids?.includes(n.id)).length} activity/activities)
                          </p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex gap-1.5 pt-2 mt-2 border-t border-gray-200">
            <button
              onClick={isCreating ? handleCreate : handleUpdate}
              disabled={!formData.title || !formData.link || !formData.account_id}
              className="flex-1 px-3.5 py-2 bg-primary text-white rounded hover:bg-primary-hover transition-all flex items-center justify-center gap-1 font-medium text-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Check className="w-3.5 h-3.5" />
              {isCreating ? 'Create' : 'Save'}
            </button>
            {!isCreating && editingOpportunity && (
              <button
                onClick={async () => {
                  if (editingOpportunity.archived) {
                    await unarchiveOpportunity(editingOpportunity.id);
                    onMessage({ type: 'success', text: 'Link unarchived' });
                  } else {
                    await archiveOpportunity(editingOpportunity.id);
                    onMessage({ type: 'success', text: 'Link archived' });
                  }
                  cancelEdit();
                  loadData();
                }}
                className={`px-3.5 py-2 rounded hover:opacity-90 transition-all font-medium text-sm flex items-center gap-1 ${
                  editingOpportunity.archived
                    ? 'bg-success text-white'
                    : 'bg-warning text-white'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                {editingOpportunity.archived ? 'Unarchive' : 'Archive'}
              </button>
            )}
            <button
              onClick={cancelEdit}
              className="px-3.5 py-2 bg-gray-100 text-gray-700 rounded hover:bg-gray-200 transition-all font-medium text-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Account Picker Popup for Form */}
      {showAccountPickerInForm && (
        <>
          <div role="presentation"
            className="fixed inset-0 bg-black bg-opacity-25 z-40"
            onClick={() => setShowAccountPickerInForm(false)}
          />
          <div className="fixed left-1/2 top-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 w-[400px] bg-surface rounded-xl shadow-2xl border border-gray-200 max-h-[500px] flex flex-col">
            <div className="p-3 border-b border-gray-200">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-sm font-semibold text-gray-900">Select Account</h4>
                <button
                  onClick={() => setShowAccountPickerInForm(false)}
                  className="text-gray-500 hover:text-gray-700 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 transform -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                <input
                  type="text"
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all text-sm"
                  value={accountSearchQuery}
                  onChange={(e) => setAccountSearchQuery(e.target.value)}
                  placeholder="Search accounts..."
                  autoFocus
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {accounts
                .filter(account =>
                  account.name.toLowerCase().includes(accountSearchQuery.toLowerCase())
                )
                .sort((a, b) => a.name.localeCompare(b.name))
                .map(account => {
                  const brand = getAccountBrand(account);
                  const isSelected = formData.account_id === account.id;
                  return (
                    <button
                      key={account.id}
                      onClick={() => {
                        setFormData({ ...formData, account_id: account.id });
                        setShowAccountPickerInForm(false);
                        setAccountSearchQuery('');
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-sm transition-all flex items-center gap-2.5 ${
                        isSelected
                          ? 'bg-primary text-white'
                          : 'hover:bg-gray-100 text-gray-700'
                      }`}
                    >
                      <div
                        className="p-1 rounded flex-shrink-0"
                        style={{
                          backgroundColor: isSelected
                            ? 'rgba(255, 255, 255, 0.2)'
                            : (brand.bgColor ? `${brand.bgColor}20` : undefined)
                        }}
                      >
                        <brand.Icon
                          className="w-3.5 h-3.5"
                          style={{
                            color: isSelected
                              ? 'white'
                              : (brand.iconColor || brand.bgColor || undefined)
                          }}
                        />
                      </div>
                      <span className="flex-1 font-medium truncate">{account.name}</span>
                      {isSelected && <Check className="w-3.5 h-3.5" />}
                    </button>
                  );
                })}
            </div>
          </div>
        </>
      )}

      {/* Opportunities List with Virtual Scrolling */}
      {loading ? (
        <div className="text-center py-16">
          <div className="inline-block animate-spin rounded-full h-10 w-10 border-4 border-blue-600 border-t-transparent"></div>
          <p className="mt-4 text-base text-gray-600 font-medium">Loading opportunities...</p>
        </div>
      ) : sortedOpportunities.length === 0 && bubble ? (
        <PipelineEmpty
          filtered={!!(searchTerm || selectedAccountIds.length > 0 || kinds.size > 0 || stageFilter || staleOnly || showArchived)}
          onCreate={() => setIsCreating(true)}
        />
      ) : sortedOpportunities.length === 0 ? (
        <div className="bg-surface rounded-xl border-2 border-dashed border-gray-300 p-20 text-center">
          <div className="inline-flex p-5 bg-gradient-to-br from-blue-50 to-purple-50 rounded-2xl shadow-sm mb-5">
            <LinkIcon className="w-10 h-10 text-info" />
          </div>
          <h3 className="text-2xl font-bold text-gray-900 mb-2">No opportunities found</h3>
          <p className="text-base text-gray-500 mb-8 max-w-md mx-auto">
            {searchTerm || selectedAccountIds.length > 0 || (!showSalesforce || !showOtherLinks)
              ? 'Try adjusting your filters to see more results'
              : 'Create your first opportunity or link to get started'}
          </p>
          {!searchTerm && selectedAccountIds.length === 0 && (
            <button
              onClick={() => setIsCreating(true)}
              className="px-6 py-3 bg-primary text-white rounded-xl hover:bg-primary-hover transition-all shadow-sm hover:shadow inline-flex items-center gap-2 font-semibold"
            >
              <Plus className="w-5 h-5" />
              Create Opportunity
            </button>
          )}
        </div>
      ) : bubble ? (
        <>
          {view === 'board' ? (
            <>
              <PipelineBoard items={sortedOpportunities.filter(o => o.is_salesforce)} ctx={rowCtx} />
              <LinksPanel items={sortedOpportunities.filter(o => !o.is_salesforce)} ctx={rowCtx} />
            </>
          ) : (
            <PipelineList
              groups={Object.values(groupedByAccount).map(g => ({ account: g.account, items: g.opportunities }))}
              ctx={rowCtx}
              sortField={sortField}
              sortDirection={sortDirection}
              onSort={toggleSort}
              collapsed={collapsedAccounts}
              onToggleCollapse={toggleAccountCollapse}
              allCollapsed={collapsedAccounts.size >= Object.keys(groupedByAccount).length}
              onToggleAll={() =>
                setCollapsedAccounts(collapsedAccounts.size >= Object.keys(groupedByAccount).length ? new Set() : new Set(Object.values(groupedByAccount).map(g => g.account.id)))
              }
            />
          )}
        </>
      ) : (
        <div className="bx-cs-oplist bg-surface rounded-xl border border-gray-200 shadow-sm">
          <div className="overflow-y-auto scrollbar-thin scrollbar-thumb-gray-300 scrollbar-track-transparent" style={{ maxHeight: '600px' }}>
            {Object.entries(groupedByAccount).map(([accountId, { account, opportunities }]) => {
              const brand = getAccountBrand(account);
              const isCollapsed = collapsedAccounts.has(Number(accountId));
              const accountOpps = opportunities;
              
              // Group by type within account
              const salesforceLinks = accountOpps.filter(o => o.is_salesforce);
              const otherLinks = accountOpps.filter(o => !o.is_salesforce);
              
              return (
                <div key={accountId} className="border-b border-gray-100 last:border-b-0">
                  {/* Account Header */}
                  <button
                    onClick={() => toggleAccountCollapse(Number(accountId))}
                    className="bx-cs-acc w-full px-4 py-3 flex items-center gap-3 hover:bg-gray-50 transition-colors"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4 text-gray-400 flex-shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-gray-400 flex-shrink-0" />
                    )}
                    <div
                      className="p-1.5 rounded-lg flex-shrink-0"
                      style={{
                        backgroundColor: brand.bgColor ? `${brand.bgColor}15` : '#f3f4f6'
                      }}
                    >
                      <brand.Icon
                        className="w-4 h-4"
                        style={{
                          color: brand.iconColor || brand.bgColor || '#6b7280'
                        }}
                      />
                    </div>
                    <div className="flex-1 text-left">
                      <div className={`font-semibold text-base text-gray-900 ${getAccountNameClass(maskAccountNames)}`}>
                        {account.name}
                      </div>
                      <div className="text-sm text-gray-500">{accountOpps.length} link{accountOpps.length !== 1 ? 's' : ''}</div>
                    </div>
                  </button>
                  
                  {/* Opportunities List */}
                  {!isCollapsed && (
                    <div className="bg-gray-50">
                      {/* Salesforce Links */}
                      {salesforceLinks.length > 0 && (
                        <div className="px-4 py-2">
                          <div className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2 pl-7">
                            Salesforce ({salesforceLinks.length})
                          </div>
                          <div className="space-y-1">
                            {salesforceLinks.map(opp => {
                              const linkType = getLinkType(opp.link);
                              const isSelected = selectedIds.has(opp.id);
                              const LinkTypeIcon = linkType.icon;
                              
                              return (
                                <div
                                  key={opp.id}
                                  {...rowButtonProps(() => { if (!bulkMode) startEdit(opp); })}
                                  className={`bx-cs-oprow group flex items-center gap-2 px-3 py-2 rounded-lg transition-all ${
                                    isSelected ? 'bg-info-light border border-info' : 'bg-surface hover:bg-gray-50 border border-gray-200'
                                  } ${!bulkMode ? 'cursor-pointer' : ''}`}
                                >
                                  {bulkMode && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleSelection(opp.id);
                                      }}
                                      className="flex-shrink-0"
                                    >
                                      {isSelected ? (
                                        <CheckSquare className="w-3.5 h-3.5 text-info" />
                                      ) : (
                                        <Square className="w-3.5 h-3.5 text-gray-300" />
                                      )}
                                    </button>
                                  )}
                                  <div
                                    className="p-1 rounded flex-shrink-0"
                                    style={{ backgroundColor: `${linkType.color}15` }}
                                  >
                                    <LinkTypeIcon
                                      className="w-3 h-3"
                                      style={{ color: linkType.color }}
                                    />
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <RouterLink
                                      to={`/opportunities/${opp.id}`}
                                      onClick={(e) => e.stopPropagation()}
                                      className="flex items-center gap-2 hover:underline"
                                    >
                                      <span className="text-sm font-medium text-gray-900 truncate">
                                        {maskAccountNameInText(opp.title)}
                                      </span>
                                      <StatusPill pipeline={opp} className="flex-shrink-0" />
                                      {opp.amount != null && (
                                        <span className="text-xs font-medium text-gray-700 flex-shrink-0">{formatMoney(opp.amount, opp.currency)}</span>
                                      )}
                                      {opp.archived && (
                                        <span className="px-2 py-1 bg-gray-100 text-gray-600 text-xs rounded font-medium">
                                          Archived
                                        </span>
                                      )}
                                    </RouterLink>
                                    <div className="text-xs text-gray-500 truncate">
                                      {opp.link}
                                    </div>
                                  </div>
                                  <a
                                    href={opp.link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    title="Open in Salesforce"
                                    className="p-1 rounded text-gray-400 hover:text-primary flex-shrink-0"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                  {opp.notes_count > 0 && (
                                    <div className="flex items-center gap-1 text-xs text-gray-500 flex-shrink-0" title={`${opp.notes_count} linked item${opp.notes_count !== 1 ? 's' : ''} (notes/activities)`}>
                                      <FileText className="w-3.5 h-3.5" />
                                      <span>{opp.notes_count}</span>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                      
                      {/* Other Links */}
                      {otherLinks.length > 0 && (
                        <div className="px-4 py-2">
                          <div className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2 pl-7">
                            Other Links ({otherLinks.length})
                          </div>
                          <div className="space-y-1">
                            {otherLinks.map(opp => {
                              const linkType = getLinkType(opp.link);
                              const isSelected = selectedIds.has(opp.id);
                              const LinkTypeIcon = linkType.icon;
                              
                              return (
                                <div
                                  key={opp.id}
                                  {...rowButtonProps(() => { if (!bulkMode) startEdit(opp); })}
                                  className={`bx-cs-oprow group flex items-center gap-2 px-3 py-2 rounded-lg transition-all ${
                                    isSelected ? 'bg-info-light border border-info' : 'bg-surface hover:bg-gray-50 border border-gray-200'
                                  } ${!bulkMode ? 'cursor-pointer' : ''}`}
                                >
                                  {bulkMode && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleSelection(opp.id);
                                      }}
                                      className="flex-shrink-0"
                                    >
                                      {isSelected ? (
                                        <CheckSquare className="w-3.5 h-3.5 text-info" />
                                      ) : (
                                        <Square className="w-3.5 h-3.5 text-gray-300" />
                                      )}
                                    </button>
                                  )}
                                  <div
                                    className="p-1 rounded flex-shrink-0"
                                    style={{ backgroundColor: `${linkType.color}15` }}
                                  >
                                    <LinkTypeIcon
                                      className="w-3 h-3"
                                      style={{ color: linkType.color }}
                                    />
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <a
                                      href={opp.link}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="flex items-center gap-2 hover:underline"
                                    >
                                      <span className="text-sm font-medium text-gray-900 truncate">
                                        {maskAccountNameInText(opp.title)}
                                      </span>
                                      <span
                                        className="px-2 py-1 text-xs rounded font-medium flex-shrink-0"
                                        style={{
                                          backgroundColor: `${linkType.color}15`,
                                          color: linkType.color
                                        }}
                                      >
                                        {linkType.type}
                                      </span>
                                      {opp.archived && (
                                        <span className="px-2 py-1 bg-gray-100 text-gray-600 text-xs rounded font-medium flex-shrink-0">
                                          Archived
                                        </span>
                                      )}
                                    </a>
                                    <div className="text-xs text-gray-500 truncate">
                                      {opp.link}
                                    </div>
                                  </div>
                                  {opp.notes_count > 0 && (
                                    <div className="flex items-center gap-1 text-xs text-gray-500 flex-shrink-0" title={`${opp.notes_count} linked item${opp.notes_count !== 1 ? 's' : ''} (notes/activities)`}>
                                      <FileText className="w-3.5 h-3.5" />
                                      <span>{opp.notes_count}</span>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}