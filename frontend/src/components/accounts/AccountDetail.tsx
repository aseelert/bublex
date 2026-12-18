import { useEffect, useState, useRef } from 'react';
import { rowButtonProps } from '../../utils/a11y';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  MessageSquare,
  Plus,
  Eye,
  EyeOff,
  Pencil,
} from 'lucide-react';
import TopNav from '../common/TopNav';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { getAccount, getAllAccountNotes, updateAccount, updateNotePosition, getUserPreferences, updateUserPreferences, getNote, getAccounts, getPersons, getPersonAccounts } from '../../services/api';
import type { Account, Note, Person, SalesforceOpportunity } from '../../types';
import AccountsSection from './AccountsSection';
import { getLinkIconInfo, separateOpportunitiesAndLinks } from '../../utils/ui';
import { MaskedText } from '../common/MaskedText';
import NoteCard from '../notes/NoteCard';
import { NoteEditor } from '../common/lazyModals';
import AccountBubbler from '../ai/AccountBubbler';
import NoteViewer from '../notes/NoteViewer';
import ModalDialog from '../common/ModalDialog';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { getString } from '../../utils/storage';

function AccountDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [account, setAccount] = useState<Account | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [showEditor, setShowEditor] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | undefined>(undefined);
  const [viewingNote, setViewingNote] = useState<Note | undefined>(undefined);
  const [duplicateFromNote, setDuplicateFromNote] = useState<Note | undefined>(undefined);
  const [showChat, setShowChat] = useState(false);
  const [salesforceOpportunities, setSalesforceOpportunities] = useState<SalesforceOpportunity[]>([]);
  const [opportunityTitle, setOpportunityTitle] = useState('');
  const [opportunityLink, setOpportunityLink] = useState('');
  const [editingSalesforce, setEditingSalesforce] = useState(false);
  const [savingSalesforce, setSavingSalesforce] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [maskAccountNames, setMaskAccountNames] = useState(false);
  const [editingAccountName, setEditingAccountName] = useState(false);
  const [accountNameInput, setAccountNameInput] = useState('');
  const accountNameInputRef = useRef<HTMLInputElement>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [allPersons, setAllPersons] = useState<Person[]>([]);
  // Currently header-filtered person id (read from the account-list filter persisted in localStorage)
  const [filteredPersonId, setFilteredPersonId] = useState<number | null>(null);
  // How many accounts the filtered person is assigned to (count badge in team view)
  const [filteredPersonAccountCount, setFilteredPersonAccountCount] = useState<number | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  useEffect(() => {
    if (id) {
      loadAccount();
      loadNotes();
      loadUserPreferences();
    }
  }, [id]);

  // Load accounts for masking
  useEffect(() => {
    const loadAccounts = async () => {
      try {
        const data = await getAccounts();
        setAccounts(data);
      } catch (error) {
        console.error('Failed to load accounts:', error);
      }
    };
    loadAccounts();
  }, []);

  // Load all persons (for the team assignment multi-select) and read the
  // currently header-filtered person id from the persisted account filters.
  useEffect(() => {
    const loadPersons = async () => {
      try {
        const data = await getPersons();
        setAllPersons(data);
      } catch (error) {
        console.error('Failed to load persons:', error);
      }
    };
    loadPersons();

    try {
      const saved = getString('accountFilters');
      if (saved) {
        const parsed = JSON.parse(saved);
        const pid = parsed?.techsalesId;
        setFilteredPersonId(typeof pid === 'number' ? pid : null);
      }
    } catch (error) {
      console.error('Failed to read account filters:', error);
    }
  }, []);

  // Load the account count for the currently filtered person (count badge).
  useEffect(() => {
    if (filteredPersonId == null) {
      setFilteredPersonAccountCount(null);
      return;
    }
    let cancelled = false;
    const loadCount = async () => {
      try {
        const personAccounts = await getPersonAccounts(filteredPersonId);
        if (!cancelled) setFilteredPersonAccountCount(personAccounts.length);
      } catch (error) {
        console.error('Failed to load filtered person account count:', error);
        if (!cancelled) setFilteredPersonAccountCount(null);
      }
    };
    loadCount();
    return () => {
      cancelled = true;
    };
  }, [filteredPersonId]);

  // Handle navigation state and URL params (e.g., from activity dashboard or search)
  useEffect(() => {
    // Wait for account to be loaded before trying to open a note
    if (loading || !account) return;
    
    // Check URL parameter first (more reliable than state)
    const noteIdFromUrl = searchParams.get('noteId');
    if (noteIdFromUrl) {
      const noteId = parseInt(noteIdFromUrl, 10);
      if (!isNaN(noteId)) {
        const loadAndViewNote = async () => {
          try {
            const note = await getNote(noteId);
            setViewingNote(note);
            // Remove the noteId from URL
            const newSearchParams = new URLSearchParams(searchParams);
            newSearchParams.delete('noteId');
            setSearchParams(newSearchParams, { replace: true });
          } catch (error) {
            console.error('Failed to load note for viewing:', error);
          }
        };
        loadAndViewNote();
        return; // Don't check state if URL param is present
      }
    }
    
    // Fallback to navigation state
    const state = location.state as { openEditor?: boolean; editingNoteId?: number; openNoteId?: number } | null;
    if (state?.openEditor && state.editingNoteId) {
      // Load the note and open the editor
      const loadAndEditNote = async () => {
        try {
          const note = await getNote(state.editingNoteId!);
          setEditingNote(note);
          setShowEditor(true);
          // Clear the state so it doesn't re-trigger
          navigate(location.pathname, { replace: true, state: {} });
        } catch (error) {
          console.error('Failed to load note for editing:', error);
        }
      };
      loadAndEditNote();
    } else if (state?.openNoteId) {
      // Load the note and open the viewer (from search results)
      const loadAndViewNote = async () => {
        try {
          const note = await getNote(state.openNoteId!);
          setViewingNote(note);
          // Clear the state so it doesn't re-trigger
          navigate(location.pathname, { replace: true, state: {} });
        } catch (error) {
          console.error('Failed to load note for viewing:', error);
        }
      };
      loadAndViewNote();
    }
  }, [location.state, location.pathname, navigate, loading, account, searchParams, setSearchParams]);

  // Esc goes back to the account list, but only when no dialog is open (shared Esc stack: a dialog on top takes it first)
  useEscapeClose(() => navigate('/'), !showEditor && !viewingNote && !showChat && !editingSalesforce);

  const loadUserPreferences = async () => {
    try {
      const prefs = await getUserPreferences();
      setMaskAccountNames(prefs.mask_account_names);
    } catch (error) {
      console.error('Failed to load user preferences:', error);
    }
  };

  const handleMaskToggle = async () => {
    const newValue = !maskAccountNames;
    setMaskAccountNames(newValue);
    try {
      await updateUserPreferences({ mask_account_names: newValue });
    } catch (error) {
      console.error('Failed to update user preferences:', error);
      setMaskAccountNames(!newValue);
    }
  };

  useEffect(() => {
    if (account) {
      setSalesforceOpportunities(account.salesforce_opportunities || []);
    }
  }, [account]);

  // Focus account name input when editing starts
  useEffect(() => {
    if (editingAccountName && accountNameInputRef.current) {
      accountNameInputRef.current.focus();
      accountNameInputRef.current.select();
    }
  }, [editingAccountName]);

  const handleStartEditAccountName = () => {
    if (account && !maskAccountNames) {
      setAccountNameInput(account.name);
      setEditingAccountName(true);
    }
  };

  const handleSaveAccountName = async () => {
    if (!account || !accountNameInput.trim()) {
      setEditingAccountName(false);
      return;
    }
    
    const trimmedName = accountNameInput.trim();
    if (trimmedName === account.name) {
      setEditingAccountName(false);
      return;
    }

    try {
      await updateAccount(account.id, { name: trimmedName });
      setAccount({ ...account, name: trimmedName });
      setEditingAccountName(false);
    } catch (error) {
      console.error('Failed to update account name:', error);
      setErrorMessage('Failed to save account name');
    }
  };

  const handleAccountNameKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleSaveAccountName();
    } else if (e.key === 'Escape') {
      setEditingAccountName(false);
    }
  };

  const loadAccount = async () => {
    if (!id) return;
    try {
      const data = await getAccount(parseInt(id));
      setAccount(data);
    } catch (error) {
      console.error('Failed to load account:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadNotes = async () => {
    if (!id) return;
    try {
      const data = await getAllAccountNotes(parseInt(id));
      setNotes(data);
    } catch (error) {
      console.error('Failed to load notes:', error);
    }
  };

  const refreshAccountAndNotes = async () => {
    await Promise.all([loadAccount(), loadNotes()]);
  };

  const handleDragEnd = async (event: any) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      const oldIndex = notes.findIndex((note) => note.id === active.id);
      const newIndex = notes.findIndex((note) => note.id === over.id);

      const newNotes = arrayMove(notes, oldIndex, newIndex);
      setNotes(newNotes);

      // Update positions in backend - update all notes to ensure consistency
      try {
        // Update all positions in parallel for better performance
        await Promise.all(
          newNotes.map((note, index) => updateNotePosition(note.id, index))
        );
        
        // Reload notes to ensure we have the latest data from backend with correct positions
        await loadNotes();
      } catch (error) {
        console.error('Failed to update note positions:', error);
        // Reload notes on error to restore correct order
        await loadNotes();
      }
    }
  };

  const handleNewNote = () => {
    setEditingNote(undefined);
    setDuplicateFromNote(undefined);
    setShowEditor(true);
  };

  const handleEditNote = (note: Note) => {
    setEditingNote(note);
    setDuplicateFromNote(undefined);
    setShowEditor(true);
  };

  const handleViewNote = (note: Note) => {
    setViewingNote(note);
  };

  const handleCloseEditor = () => {
    setShowEditor(false);
    setEditingNote(undefined);
    setDuplicateFromNote(undefined);
  };

  const handleCloseViewer = () => {
    setViewingNote(undefined);
  };

  const handleSaveSalesforce = async () => {
    if (!account) return;
    setSavingSalesforce(true);
    try {
      const draftTitle = opportunityTitle.trim();
      const draftLink = opportunityLink.trim();
      const opportunitiesToSave =
        draftTitle && draftLink
          ? [
              ...salesforceOpportunities,
              { title: draftTitle, link: draftLink },
            ]
          : salesforceOpportunities;
      const updated = await updateAccount(account.id, {
        salesforce_opportunities: opportunitiesToSave.length ? opportunitiesToSave : undefined,
      });
      setAccount(updated);
      setEditingSalesforce(false);
      setOpportunityTitle('');
      setOpportunityLink('');
    } catch (error) {
      console.error('Failed to update Salesforce link:', error);
      setErrorMessage('Failed to update Salesforce opportunities.');
    } finally {
      setSavingSalesforce(false);
    }
  };

  const addOpportunity = () => {
    const title = opportunityTitle.trim();
    const link = opportunityLink.trim();
    if (!title || !link) return;
    setSalesforceOpportunities((prev) => [
      ...prev,
      {
        title,
        link,
        note_ids: [],
      },
    ]);
    setOpportunityTitle('');
    setOpportunityLink('');
  };

  const removeOpportunity = (index: number) => {
    setSalesforceOpportunities((prev) => prev.filter((_, idx) => idx !== index));
  };

  const updateOpportunity = (index: number, field: 'title' | 'link', value: string) => {
    setSalesforceOpportunities((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
  };



  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-apple-gray-600">Loading...</div>
      </div>
    );
  }

  if (!account) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-apple-gray-600">Account not found</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-apple-gray-50">
      <TopNav />
      <div className="p-6 lg:p-8">
      <div className="max-w-screen-2xl mx-auto">
        {/* Top Row: Navigation and Action Buttons */}
        <div className="flex items-center justify-between mb-6">
          <button
            onClick={() => navigate('/')}
            className="flex items-center gap-2 text-apple-gray-600 hover:text-apple-gray-900 transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
            Back to Accounts
          </button>
          <div className="flex gap-2">
            <button
              data-ai-hide
              onClick={() => setShowChat(true)}
              className="btn bg-black text-white hover:bg-apple-gray-900 text-sm py-1.5 px-3 flex items-center gap-1.5 whitespace-nowrap"
            >
              <MessageSquare className="w-4 h-4 flex-shrink-0" />
              <span>AI Chat</span>
            </button>
            <button 
              onClick={handleNewNote} 
              className="btn bg-black text-white hover:bg-apple-gray-900 text-sm py-1.5 px-3 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4 flex-shrink-0" />
              <span>New Note</span>
            </button>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
          {/* Left Column: Account Details */}
          <div className="card">
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-2">
                  {editingAccountName ? (
                    <input
                      ref={accountNameInputRef}
                      type="text"
                      value={accountNameInput}
                      onChange={(e) => setAccountNameInput(e.target.value)}
                      onBlur={handleSaveAccountName}
                      onKeyDown={handleAccountNameKeyDown}
                      className="text-3xl font-semibold text-apple-gray-900 bg-transparent border-b-2 border-apple-blue-500 outline-none w-full mr-2"
                    />
                  ) : (
                    <h1 
                      className={`text-3xl font-semibold text-apple-gray-900 ${
                        maskAccountNames ? 'blur-sm select-none' : 'cursor-pointer hover:text-apple-blue-600 group'
                      }`}
                      {...(maskAccountNames ? {} : rowButtonProps(handleStartEditAccountName))}
                      title={maskAccountNames ? '' : 'Click to edit account name'}
                    >
                      {maskAccountNames ? '••••••••' : account.name}
                      {!maskAccountNames && (
                        <Pencil className="w-4 h-4 inline-block ml-2 opacity-0 group-hover:opacity-50 transition-opacity" />
                      )}
                    </h1>
                  )}
                  <button
                    className={`text-sm py-1.5 px-3 rounded whitespace-nowrap transition-colors flex items-center gap-1.5 flex-shrink-0 ${
                      maskAccountNames
                        ? 'bg-apple-gray-700 text-white hover:bg-apple-gray-800'
                        : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                    }`}
                    onClick={handleMaskToggle}
                    title={maskAccountNames ? 'Show account name' : 'Hide account name (privacy mode)'}
                  >
                    {maskAccountNames ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                {account.regional_zuordnung && (
                  <p className="text-base text-apple-gray-600">
                    {account.regional_zuordnung}
                  </p>
                )}

                <div className="mt-4 space-y-3 text-xs text-apple-gray-600">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="px-3 py-1 rounded-full bg-apple-gray-100">
                    Notes: {notes.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingSalesforce((prev) => !prev)}
                    className="text-xs text-apple-gray-600 underline hover:text-apple-gray-800"
                  >
                    {editingSalesforce ? 'Done' : 'Edit links'}
                  </button>
                </div>

                {(() => {
                  const { opportunities: oiLinks, otherLinks } = separateOpportunitiesAndLinks(salesforceOpportunities);
                  return (
                    <>
                      <div>
                        <div className="text-[11px] font-semibold text-apple-gray-500 uppercase mb-1">
                          Salesforce Opportunities (OI)
                        </div>
                        {oiLinks.length > 0 ? (
                          <div className="space-y-2">
                            {oiLinks.map((opportunity) => {
                              const actualIndex = salesforceOpportunities.findIndex(o => o.link === opportunity.link && o.title === opportunity.title);
                              const linkInfo = getLinkIconInfo(opportunity.link);
                              return (
                                <div
                                  key={`${opportunity.link}-${opportunity.title}`}
                                  className="flex flex-wrap items-center gap-2 text-sm"
                                >
                                  {editingSalesforce ? (
                                    <>
                                      <span className="flex-shrink-0">
                                        {linkInfo.icon}
                                      </span>
                                      <input
                                        type="text"
                                        value={opportunity.title}
                                        onChange={(e) => updateOpportunity(actualIndex, 'title', e.target.value)}
                                        className="input text-sm py-1.5 max-w-xs"
                                        placeholder="Link title"
                                      />
                                      <input
                                        type="url"
                                        value={opportunity.link}
                                        onChange={(e) => updateOpportunity(actualIndex, 'link', e.target.value)}
                                        className="input text-sm py-1.5 max-w-md"
                                        placeholder="https://..."
                                      />
                                      <button
                                        type="button"
                                        onClick={() => removeOpportunity(actualIndex)}
                                        className="text-xs text-error hover:text-error-dark"
                                      >
                                        Remove
                                      </button>
                                    </>
                                  ) : (
                                    <a
                                      href={opportunity.link}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="flex items-center gap-2 text-xs text-apple-blue-600 hover:text-apple-blue-700 underline"
                                      title={linkInfo.name}
                                    >
                                      <span className="flex-shrink-0">
                                        {linkInfo.icon}
                                      </span>
                                      <span><MaskedText text={opportunity.title} accounts={accounts} maskEnabled={maskAccountNames} /></span>
                                    </a>
                                  )}
                                  {opportunity.note_ids && opportunity.note_ids.length > 0 && (
                                    <span className="text-xs text-apple-gray-500">
                                      Notes:{' '}
                                      {opportunity.note_ids
                                        .map(
                                          (noteId) =>
                                            notes.find((note) => note.id === noteId)?.title || `#${noteId}`
                                        )
                                        .join(', ')}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-[11px] text-apple-gray-400">No OI added</div>
                        )}
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-apple-gray-500 uppercase mb-1">
                          Links
                        </div>
                        {otherLinks.length > 0 ? (
                          <div className="space-y-2">
                            {otherLinks.map((link) => {
                              const actualIndex = salesforceOpportunities.findIndex(o => o.link === link.link && o.title === link.title);
                              const linkInfo = getLinkIconInfo(link.link);
                              return (
                                <div
                                  key={`${link.link}-${link.title}`}
                                  className="flex flex-wrap items-center gap-2 text-sm"
                                >
                                  {editingSalesforce ? (
                                    <>
                                      <span className="flex-shrink-0">
                                        {linkInfo.icon}
                                      </span>
                                      <input
                                        type="text"
                                        value={link.title}
                                        onChange={(e) => updateOpportunity(actualIndex, 'title', e.target.value)}
                                        className="input text-sm py-1.5 max-w-xs"
                                        placeholder="Link title"
                                      />
                                      <input
                                        type="url"
                                        value={link.link}
                                        onChange={(e) => updateOpportunity(actualIndex, 'link', e.target.value)}
                                        className="input text-sm py-1.5 max-w-md"
                                        placeholder="https://..."
                                      />
                                      <button
                                        type="button"
                                        onClick={() => removeOpportunity(actualIndex)}
                                        className="text-xs text-error hover:text-error-dark"
                                      >
                                        Remove
                                      </button>
                                    </>
                                  ) : (
                                    <a
                                      href={link.link}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="flex items-center gap-2 text-xs text-apple-blue-600 hover:text-apple-blue-700 underline"
                                      title={linkInfo.name}
                                    >
                                      <span className="flex-shrink-0">
                                        {linkInfo.icon}
                                      </span>
                                      <span><MaskedText text={link.title} accounts={accounts} maskEnabled={maskAccountNames} /></span>
                                    </a>
                                  )}
                                  {link.note_ids && link.note_ids.length > 0 && (
                                    <span className="text-xs text-apple-gray-500">
                                      Notes:{' '}
                                      {link.note_ids
                                        .map(
                                          (noteId) =>
                                            notes.find((note) => note.id === noteId)?.title || `#${noteId}`
                                        )
                                        .join(', ')}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-[11px] text-apple-gray-400">No links added</div>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>

              {editingSalesforce && (
                <div className="mt-3 space-y-2">
                  <div className="grid gap-2">
                    <div className="text-[11px] font-semibold text-apple-gray-500 uppercase">
                      Add Link
                    </div>
                    <div className="flex flex-wrap gap-2 items-center">
                      <input
                        type="text"
                        value={opportunityTitle}
                        onChange={(e) => setOpportunityTitle(e.target.value)}
                        className="input text-sm py-1.5 max-w-xs"
                        placeholder="Link title"
                      />
                      <input
                        type="url"
                        value={opportunityLink}
                        onChange={(e) => setOpportunityLink(e.target.value)}
                        className="input text-sm py-1.5 max-w-md"
                        placeholder="https://..."
                      />
                    </div>
                  </div>

                  <div className="flex gap-2 flex-nowrap">
                    <button
                      type="button"
                      onClick={addOpportunity}
                      className="bg-black text-white hover:bg-apple-gray-900 text-sm py-1.5 px-3 rounded whitespace-nowrap"
                      disabled={!opportunityTitle.trim() || !opportunityLink.trim()}
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveSalesforce}
                      className="bg-black text-white hover:bg-apple-gray-900 text-sm py-1.5 px-3 rounded whitespace-nowrap"
                      disabled={savingSalesforce}
                    >
                      {savingSalesforce ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSalesforceOpportunities(account.salesforce_opportunities || []);
                        setOpportunityTitle('');
                        setOpportunityLink('');
                        setEditingSalesforce(false);
                      }}
                      className="bg-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-300 text-sm py-1.5 px-3 rounded whitespace-nowrap"
                      disabled={savingSalesforce}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              </div>

              <AccountsSection
                account={account}
                allPersons={allPersons}
                filteredPersonId={filteredPersonId}
                filteredPersonAccountCount={filteredPersonAccountCount}
                onAccountUpdated={(updated) => setAccount(updated)}
              />
            </div>
          </div>

          {/* Right Column: Notes */}
          <div>
            <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={notes.map((n) => n.id)} strategy={verticalListSortingStrategy}>
            <div className="space-y-4">
              {notes.map((note) => (
                <NoteCard
                  key={note.id}
                  note={note}
                  accountId={account.id}
          opportunities={(account?.salesforce_opportunities || []).filter(
            (opportunity) => opportunity.note_ids?.includes(note.id)
          )}
                  maskAccountNames={maskAccountNames}
                  onUpdate={loadNotes}
                  onEdit={() => handleEditNote(note)}
                  onView={() => handleViewNote(note)}
                  onDuplicate={() => {
                    setEditingNote(undefined);
                    setDuplicateFromNote(note);
                    setShowEditor(true);
                  }}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>

            {notes.length === 0 && (
              <div className="text-center py-16">
                <p className="text-apple-gray-600 mb-4">No notes yet</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {showEditor && account && (
        <NoteEditor
          accountId={account.id}
          note={editingNote}
          duplicateFrom={duplicateFromNote}
          onClose={handleCloseEditor}
          onSave={refreshAccountAndNotes}
          onOpenExistingNote={async (noteId) => {
            // Duplicate warning -> "Open existing": leave the editor without saving and view that note.
            handleCloseEditor();
            try {
              setViewingNote(await getNote(noteId));
            } catch (error) {
              console.error('Failed to open existing note:', error);
            }
          }}
        />
      )}

      {viewingNote && account && (
        <NoteViewer
          note={viewingNote}
          accountId={account.id}
          opportunities={(account?.salesforce_opportunities || []).filter(
            (opportunity) => {
              // Show opportunity if it's assigned to this note via note_ids
              if (opportunity.note_ids && Array.isArray(opportunity.note_ids)) {
                return opportunity.note_ids.includes(viewingNote.id);
              }
              return false;
            }
          )}
          onClose={handleCloseViewer}
          onEdit={() => {
            handleCloseViewer();
            handleEditNote(viewingNote);
          }}
          onDuplicate={() => {
            handleCloseViewer();
            setEditingNote(undefined);
            setDuplicateFromNote(viewingNote);
            setShowEditor(true);
          }}
        />
      )}

      {showChat && account && (
        <div data-ai-hide className="fixed inset-0 bg-black/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-4xl h-[80vh]">
            <AccountBubbler accountId={account.id} onClose={() => setShowChat(false)} />
          </div>
        </div>
      )}

      {errorMessage && (
        <ModalDialog
          title="Something went wrong"
          message={errorMessage}
          onConfirm={() => setErrorMessage(null)}
        />
      )}
      </div>
    </div>
  );
}

export default AccountDetail;
