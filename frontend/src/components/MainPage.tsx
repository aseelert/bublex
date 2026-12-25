import { newerNote } from '../utils/notes/newerNote';
import { useEffect, useRef, useState, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { getNote, getAccount, getAccountNotes, getMostRecentNote, getPersons } from '../services/api';
import TopNav from './common/TopNav';
import { NoteEditor } from './common/lazyModals';
import { useHotkey } from '../hooks/useHotkeys';
import AccountBubbler from './ai/AccountBubbler';
import BubbleLayout from './layouts/BubbleLayout';
import type { Account, Note, Person } from '../types';
import { readStoredPersonIds, selectionText, type PickerPerson } from '../utils/personPicker';
import { useAccountMask } from '../utils/account/accountMask';
import { NEW_NOTE_DRAFT_KEY } from '../utils/newNoteDraft';
import { useAgentDataChanged } from '../utils/agent/dataChanged';
import PanelErrorBoundary from './common/PanelErrorBoundary';
import { getString, setString } from '../utils/storage';
import { showToast } from './common/Toast';
import { currentPaneState, usePhonePane } from '../hooks/usePhonePane';

function MainPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  // setSearchParams changes identity on every URL change; keep it out of effect deps (see "Sync URL with state").
  const setSearchParamsRef = useRef(setSearchParams);
  setSearchParamsRef.current = setSearchParams;
  const navigate = useNavigate();
  const phone = usePhonePane();
  
  // URL state management
  const accountIdParam = searchParams.get('account');
  const noteIdParam = searchParams.get('note');
  
  // Main state
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(
    accountIdParam ? parseInt(accountIdParam) : null
  );
  const [selectedNoteId, setSelectedNoteId] = useState<number | null>(
    noteIdParam ? parseInt(noteIdParam) : null
  );
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  // Account page shown in the content area instead of a note (null = show the note).
  const [accountView, setAccountView] = useState<{ section: string | null } | null>(null);
  // Opportunity shown in the content area instead of the note (null = show the note).
  const [openOppId, setOpenOppId] = useState<number | null>(null);
  // An opportunity belongs to one account: leave it when another account is picked.
  useEffect(() => { setOpenOppId(null); }, [selectedAccountId]);

  // The assistant (My AI Bubbler) changed something: refresh the open note, the notes list and the account at once
  const openRef = useRef({ noteId: selectedNoteId, accountId: selectedAccountId });
  openRef.current = { noteId: selectedNoteId, accountId: selectedAccountId };
  useAgentDataChanged((change) => {
    const { noteId, accountId } = openRef.current;
    const touchesNote = noteId !== null && change.noteIds.includes(noteId);
    const touchesAccount = accountId !== null && (change.accountIds.includes(accountId) || touchesNote || !change.accountIds.length);
    if (touchesNote && change.kinds.includes('note')) {
      getNote(noteId).then((fresh) => { if (openRef.current.noteId === fresh.id) setSelectedNote(cur => newerNote(cur, fresh)); }).catch((error) => {
        if (error?.response?.status === 404 && openRef.current.noteId === noteId) {
          setSelectedNote(null);
          setSelectedNoteId(null);
        }
      });
    }
    if (touchesAccount && change.kinds.includes('note')) setRefreshNotesList((n) => n + 1);
    if (change.kinds.some((kind) => ['account', 'note', 'person', 'customer'].includes(kind))) setRefreshAccountsList((n) => n + 1);
    if (touchesAccount) {
      getAccount(accountId).then((acc) => { if (openRef.current.accountId === acc.id) setSelectedAccount(acc); }).catch(() => {});
    }
  });
  
  // Modal states
  const [showNoteEditor, setShowNoteEditor] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | undefined>(undefined);
  const [duplicateFromNote, setDuplicateFromNote] = useState<Note | undefined>(undefined);
  const [showAIChat, setShowAIChat] = useState(false);
  
  // Filters (managed by AccountsSidebar, passed down)
  // App-wide "Mask account names" (follows every toggle, not only this page's filters)
  const masked = useAccountMask();
  const [filters, setFilters] = useState(() => {
    // Load filters from localStorage on initial mount
    const savedFilters = getString('accountFilters');
    if (savedFilters) {
      try {
        const parsed = JSON.parse(savedFilters);
        return {
          // Several people; older saves hold a single personId (or the even older techsalesId)
          personIds: readStoredPersonIds({ ...parsed, personId: parsed.personId ?? parsed.techsalesId }),
          search: parsed.search || '',
          onlyWithNotes: parsed.onlyWithNotes || false,
          maskNames: parsed.maskNames || false,
        };
      } catch (error) {
        console.error('Failed to parse saved filters:', error);
      }
    }
    return {
      personIds: [] as number[],
      search: '',
      onlyWithNotes: false,
      maskNames: false,
    };
  });
  
  // Persons for filter display
  const [persons, setPersons] = useState<Person[]>([]);
  
  // Account counts for display
  const [totalAccountCount, setTotalAccountCount] = useState<number>(0);
  const [filteredAccountCount, setFilteredAccountCount] = useState<number>(0);
  
  // Refresh triggers
  const [refreshNotesList, setRefreshNotesList] = useState(0);
  const [refreshAccountsList, setRefreshAccountsList] = useState(0);

  // Load persons for filter display
  useEffect(() => {
    const loadPersons = async () => {
      try {
        const data = await getPersons();
        setPersons(data);
      } catch (error) {
        console.error('Failed to load persons:', error);
      }
    };
    loadPersons();
  }, []);

  // Get current selected person name for display
  const currentPersonName = useMemo(() => {
    if (filters.personIds.length === 0) return undefined;
    const known: PickerPerson[] = persons.map(p => ({ id: p.id, name: p.name, role: '' }));
    // "Alex" or "2 people": the avatar stack in the header shows who, so the text stays short
    return selectionText(filters.personIds, known, 1) || undefined;
  }, [filters.personIds, persons]);

  // Names of the selected people (for the avatar stack in the header)
  const currentPersonNames = useMemo(() => {
    const byId = new Map(persons.map(p => [p.id, p.name]));
    return filters.personIds.map(id => byId.get(id)).filter((n): n is string => !!n);
  }, [filters.personIds, persons]);

  // Count of accounts the filtered person is assigned to
  const filteredPersonAccountCount = useMemo(() => {
    if (filters.personIds.length === 0) return undefined;
    return filteredAccountCount;
  }, [filters.personIds, filteredAccountCount]);

  // Save filters to localStorage whenever they change
  useEffect(() => {
    // Save to both old key (for backward compatibility) and new global key
    setString('accountFilters', JSON.stringify(filters));

    // Save to global filters with additional metadata
    const globalFilters = {
      personIds: filters.personIds,
      personName: currentPersonName,
      personNames: currentPersonNames,
      personAccountCount: filteredPersonAccountCount,
      search: filters.search,
      onlyWithNotes: filters.onlyWithNotes,
      accountCount: totalAccountCount,
      filteredAccountCount: filteredAccountCount,
    };
    setString('globalFilters', JSON.stringify(globalFilters));
  }, [filters, currentPersonName, currentPersonNames, filteredPersonAccountCount, totalAccountCount, filteredAccountCount]);

  const selection = `${selectedAccountId}/${selectedNoteId}`;
  const selectionNow = useRef(selection);
  selectionNow.current = selection;
  /** Takes a freshly loaded account, unless another one was opened while it loaded. */
  const refreshAccount = async (id: number) => {
    const account = await getAccount(id);
    setSelectedAccount(cur => (cur?.id === account.id ? account : cur));
  };

  // Load account and note from URL on initial mount, or auto-select most recent note
  useEffect(() => {
    const atStart = selectionNow.current;
    const show = async (accountId: number, note?: Note) => {
      const account = await getAccount(accountId);
      if (selectionNow.current !== atStart) { // something was chosen while this loaded, maybe in this very account
        if (selectionNow.current.startsWith(`${account.id}/`)) setSelectedAccount(cur => cur ?? account);
        return;
      }
      setSelectedAccountId(account.id);
      setSelectedAccount(account);
      if (!note) return;
      setSelectedNoteId(note.id);
      setSelectedNote(note);
    };
    const showNote = (note: Note) => show(note.account_id, note); // the note knows its account, also after it was moved
    const loadFromUrl = async () => {
      if (noteIdParam) {
        try {
          return await showNote(await getNote(parseInt(noteIdParam)));
        } catch (error) {
          console.error('Failed to load note from URL:', error);
        }
      }
      try {
        if (accountIdParam) await show(parseInt(accountIdParam));
        else if (!noteIdParam) await showNote(await getMostRecentNote());
      } catch (error) {
        console.error('Failed to load account or most recent note:', error);
      }
    };
    loadFromUrl();
  }, []); // Only run on mount

  // Follow in-app navigation to another note (Related Notes, Parent, browser back/forward):
  // those change ?note= while MainPage stays mounted, so the mount-only load above never sees them.
  useEffect(() => {
    if (!noteIdParam) return;
    const targetId = parseInt(noteIdParam);
    // After "Move to account" the note is the same and only its account is another one
    const moved = !!accountIdParam && parseInt(accountIdParam) !== selectedAccountId;
    if (Number.isNaN(targetId) || (targetId === selectedNoteId && !moved)) return;
    let cancelled = false;
    (async () => {
      try {
        const note = await getNote(targetId);
        if (cancelled) return;
        if (note.account_id !== selectedAccount?.id) { // not the id from the address: that one may still be loading
          const account = await getAccount(note.account_id);
          if (cancelled) return;
          setSelectedAccountId(note.account_id);
          setSelectedAccount(account);
        }
        setAccountView(null);
        setOpenOppId(null);
        setSelectedNoteId(targetId);
        setSelectedNote(cur => newerNote(cur, note)); // a checkbox may have been ticked while it loaded
      } catch (error) {
        if (cancelled) return;
        console.error('Failed to open linked note:', error);
        // Deleted meanwhile: its account, not the note that was open before under this address
        const accountId = parseInt(accountIdParam ?? '');
        if (!Number.isNaN(accountId) && accountId !== selectedAccount?.id) {
          const account = await getAccount(accountId).catch(() => null);
          if (cancelled) return;
          if (account) {
            setSelectedAccountId(account.id);
            setSelectedAccount(account);
          }
        }
        setSelectedNoteId(null);
        setSelectedNote(null);
      }
    })();
    return () => { cancelled = true; };
    // Only a changed URL param should trigger this; state changes are written back to the URL below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteIdParam, accountIdParam]);

  // Browser Back/Forward to an account without a note (it has none, or none was picked yet)
  useEffect(() => {
    const targetId = parseInt(accountIdParam ?? '');
    if (noteIdParam || Number.isNaN(targetId)) return;
    if (targetId === selectedAccountId) {
      if (wantsNewNote && !phone.pane) return; // the editor opens over the note that is open
      setSelectedNoteId(null);
      setSelectedNote(null);
      return;
    }
    let cancelled = false;
    getAccount(targetId).then((account) => {
      if (cancelled) return;
      setSelectedAccountId(account.id);
      setSelectedAccount(account);
      setSelectedNoteId(null);
      setSelectedNote(null);
    }).catch((error) => console.error('Failed to open the account of the address:', error));
    return () => { cancelled = true; };
    // Only a changed address should trigger this, like the note above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountIdParam, noteIdParam]);

  // Sync URL with state
  useEffect(() => {
    const newParams = new URLSearchParams();
    if (selectedAccountId) {
      newParams.set('account', selectedAccountId.toString());
    }
    if (selectedNoteId) {
      newParams.set('note', selectedNoteId.toString());
    }
    // "New note" waits for an account: its flags stay until the editor opens
    const now = new URLSearchParams(window.location.search);
    ['new', 'record'].forEach((flag) => { if (now.get(flag)) newParams.set(flag, now.get(flag)!); });
    setSearchParamsRef.current(newParams, { replace: true, state: currentPaneState() });
    // Run on state changes only. Depending on setSearchParams would re-run this on every URL change and
    // overwrite a freshly navigated ?note= (Related Notes link) with the old selection before it loads.
  }, [selectedAccountId, selectedNoteId]);

  // Handle account selection
  const handleAccountSelect = async (account: Account) => {
    // While Back still loads, the address is ahead of what is shown; this click then counts as a new choice
    const address = new URLSearchParams(window.location.search);
    const settled = address.get('account') === String(selectedAccountId) && address.get('note') === (selectedNoteId ? String(selectedNoteId) : null);
    // The account that is already open: its note stays until another one is known to be the newest
    const openNote = settled && !phone.pane && !wantsNewNote && account.id === selectedAccountId ? selectedNoteId : null;
    setSelectedAccountId(account.id);
    setSelectedAccount(account);
    if (!openNote) {
      setSelectedNoteId(null); // Clear note selection when switching accounts
      setSelectedNote(null);
    }
    if (wantsNewNote) {
      // "New note" waited for this choice: the flags move on to the new entry, Back must not open the editor again
      setSearchParams({}, { replace: true, state: currentPaneState() });
      phone.show('notes', `?account=${account.id}&new=1${wantsRecording ? '&record=1' : ''}`);
    } else if (!openNote) {
      phone.show('notes', `?account=${account.id}`);
    }
    
    // Auto-select note: if only one note, select it; if multiple, select the most recently created/updated
    if (account.notes_count && account.notes_count >= 1) {
      try {
        // Only the most recently touched note is needed: ask for exactly that one instead of a capped list.
        const [newest] = await getAccountNotes(account.id, { sort: 'updated', skip: 0, limit: 1 });
        // The answer can come late: by now a note, another account or Back may have been chosen
        const now = new URLSearchParams(window.location.search);
        if (newest && now.get('account') === String(account.id) && now.get('note') === (openNote ? String(openNote) : null)) {
          if (openNote && newest.id !== openNote) phone.show('notes', `?account=${account.id}&note=${newest.id}`);
          setSelectedNoteId(newest.id);
          setSelectedNote(cur => newerNote(cur, newest));
        }
      } catch (error) {
        console.error('Failed to auto-select note:', error);
      }
    }
  };

  // Handle note selection
  const handleNoteSelect = async (note: Note) => {
    setAccountView(null);
    setOpenOppId(null);
    setSelectedNoteId(note.id);
    setSelectedNote(note);
    phone.show('note', `?account=${note.account_id}&note=${note.id}`);
    
    // Optionally fetch the full note data in the background to ensure we have the latest version
    try {
      const fullNote = await getNote(note.id);
      // The user may have opened another note, or ticked a checkbox in this one, while it loaded
      setSelectedNote(cur => (cur?.id === fullNote.id ? newerNote(cur, fullNote) : cur));
      
      // Also refresh the account to ensure we have the latest opportunities/links
      if (selectedAccountId && selectedAccount) {
        await refreshAccount(selectedAccountId);
      }
    } catch (error) {
      console.error('Failed to load note:', error);
    }
  };

  // The account of the open editor: Back may show another account behind it, the text stays with this one
  const [editorAccountId, setEditorAccountId] = useState<number | null>(null);

  // Handle new note
  const handleNewNote = () => {
    setEditorAccountId(selectedAccount?.id ?? null);
    setEditingNote(undefined);
    setDuplicateFromNote(undefined);
    setShowNoteEditor(true);
  };

  // `?new=1` (Capture on the Home board) opens the editor for a new note once an account is selected
  // `&record=1` (Voice) starts the recorder at once; a draft in sessionStorage (Teams transcript) fills the new note.
  const wantsNewNote = searchParams.get('new') === '1';
  const wantsRecording = searchParams.get('record') === '1';
  const [newNoteDraft, setNewNoteDraft] = useState<{ title?: string; content?: string } | null>(null);
  useEffect(() => {
    // A link can name another account than the one that is still shown: wait until that one is loaded
    if (!wantsNewNote || !selectedAccount || (accountIdParam && parseInt(accountIdParam) !== selectedAccount.id)) return;
    const raw = sessionStorage.getItem(NEW_NOTE_DRAFT_KEY);
    // Read once (React runs this effect twice in development, so a missing draft must not clear the one just read).
    if (raw) {
      sessionStorage.removeItem(NEW_NOTE_DRAFT_KEY);
      try { setNewNoteDraft(JSON.parse(raw)); } catch { /* ignore a broken draft */ }
    }
    handleNewNote();
    // The flags did their job: drop them so closing the editor does not reopen it on the next render.
    const next = new URLSearchParams(window.location.search); // the selection may have been written into it just now
    next.delete('new'); next.delete('record');
    if (!phone.pane && selectedNoteId && selectedNote?.account_id === selectedAccount.id) next.set('note', String(selectedNoteId)); // it stays open behind the editor
    setSearchParams(next, { replace: true, state: currentPaneState() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsNewNote, selectedAccount?.id, accountIdParam]);
  const [recordOnOpen, setRecordOnOpen] = useState(false);
  useEffect(() => { if (wantsNewNote) setRecordOnOpen(wantsRecording); }, [wantsNewNote, wantsRecording]);
  // A draft or "record" only applies to the editor it was opened for: forget both once that editor closes or saves.
  const editorWasOpen = useRef(false);
  useEffect(() => {
    if (editorWasOpen.current && !showNoteEditor) { setNewNoteDraft(null); setRecordOnOpen(false); }
    editorWasOpen.current = showNoteEditor;
  }, [showNoteEditor]);

  // Handle edit note
  const handleEditNote = (note: Note) => {
    setEditorAccountId(note.account_id);
    setEditingNote(note);
    setDuplicateFromNote(undefined);
    setShowNoteEditor(true);
  };

  // Handle duplicate note
  const handleDuplicateNote = (note: Note) => {
    setEditorAccountId(note.account_id);
    setDuplicateFromNote(note);
    setEditingNote(undefined);
    setShowNoteEditor(true);
  };

  // Handle note editor close
  const handleCloseNoteEditor = () => {
    setShowNoteEditor(false);
    setEditingNote(undefined);
    setDuplicateFromNote(undefined);
  };

  // Handle note editor save
  const handleSaveNote = async (updatedNote?: Note) => {
    // If we have an updated note and it's the currently selected note, update it
    if (updatedNote && selectedNoteId === updatedNote.id) {
      setSelectedNote(updatedNote);
    } else if (updatedNote && !editingNote && (!selectedAccountId || updatedNote.account_id === selectedAccountId)) {
      // A new (or duplicated) note was created: show it in the reader instead of the note that was open before.
      setAccountView(null);
      setOpenOppId(null);
      setSelectedNoteId(updatedNote.id);
      setSelectedNote(updatedNote);
      phone.show('note', `?account=${updatedNote.account_id}&note=${updatedNote.id}`);
    }
    // Refresh notes list and account to show changes (including OI/Links updates)
    setRefreshNotesList(prev => prev + 1);
    setRefreshAccountsList(prev => prev + 1);
    
    // Also refresh the selected account to get updated opportunities/links
    if (selectedAccountId && selectedAccount) {
      try {
        await refreshAccount(selectedAccountId);
      } catch (error) {
        console.error('Failed to refresh account:', error);
      }
    }
  };

  // Handle AI Chat toggle
  const handleToggleAIChat = () => {
    setShowAIChat(!showAIChat);
  };

  // Navigate to the Activities dashboard and open an activity editor. When a
  // note/account is in context, include return-nav params so the editor can
  // navigate back to this note on close.
  const handleNavigateToActivity = (activityId: number) => {
    const returnParams =
      selectedNoteId && selectedAccountId
        ? `&returnTo=note&noteId=${selectedNoteId}&accountId=${selectedAccountId}`
        : '';
    navigate(`/activity?edit=${activityId}${returnParams}`);
    setRefreshAccountsList(prev => prev + 1);
  };

  // Cmd/Ctrl+/ toggles the account chat (shortcut registry, see hooks/useHotkeys; Esc is handled by the dialog stack)
  useHotkey({
    combo: 'mod+/', description: 'Open or close the account chat', group: 'Notes',
    enabled: !!selectedAccountId, allowInInput: true,
    handler: () => setShowAIChat((v) => !v),
  });

  return (
    <div className="h-screen flex flex-col bg-apple-gray-50 overflow-hidden">
      <TopNav
        filters={filters}
        onFiltersChange={setFilters}
      />
      
      {/* Workspace — the Bubble layout arranges the panels below. */}
      <BubbleLayout
        phone={phone}
        accountsSidebar={{
          selectedAccountId,
          onAccountSelect: handleAccountSelect,
          filters,
          onFiltersChange: setFilters,
          refreshTrigger: refreshAccountsList,
          onAccountCountsChange: (total, filtered) => {
            setTotalAccountCount(total);
            setFilteredAccountCount(filtered);
          },
        }}
        notesList={{
          account: selectedAccount,
          selectedNoteId,
          onNoteSelect: handleNoteSelect,
          onNoteEdit: handleEditNote,
          onNotePinned: (noteId, pinned) => setSelectedNote(cur => (cur?.id === noteId ? { ...cur, is_pinned: pinned } : cur)),
          onNewNote: handleNewNote,
          onToggleAIChat: handleToggleAIChat,
          onOpenAccountPage: (section) => { setOpenOppId(null); setAccountView({ section: section ?? null }); phone.show('note'); },
          accountPageOpen: accountView !== null,
          refreshTrigger: refreshNotesList,
          maskAccountNames: masked,
          onAccountUpdate: (updatedAccount) => {
            setSelectedAccount(updatedAccount);
            setRefreshAccountsList(prev => prev + 1);
          },
        }}
        noteContent={{
          note: selectedNote,
          account: selectedAccount,
          maskAccountNames: masked,
          onEdit: handleEditNote,
          onDuplicate: handleDuplicateNote,
          onNoteUpdate: (updatedNote) => {
            // Undo can answer when another note is open: that one stays
            setSelectedNote(cur => (cur?.id === updatedNote.id ? updatedNote : cur));
            setRefreshNotesList(prev => prev + 1);
          },
          onNoteRestored: () => {
            setRefreshNotesList(prev => prev + 1);
            setRefreshAccountsList(prev => prev + 1);
          },
          onNoteDeleted: () => {
            setSelectedNoteId(null);
            setSelectedNote(null);
            phone.goBack();
            setRefreshNotesList(prev => prev + 1);
            setRefreshAccountsList(prev => prev + 1);
          },
          onNavigateToActivity: handleNavigateToActivity,
          onOpenOpportunity: setOpenOppId,
          opportunityView:
            openOppId !== null
              ? {
                  opportunityId: openOppId,
                  onClose: () => {
                    setOpenOppId(null);
                    // The opportunity page saves through its own API: pick up the changes
                    if (selectedAccountId) refreshAccount(selectedAccountId).catch(() => {});
                  },
                }
              : null,
        }}
        accountPage={
          accountView && selectedAccountId
            ? {
                accountId: selectedAccountId,
                focusSection: accountView.section,
                onClose: () => setAccountView(null),
                onOpenNote: handleNoteSelect,
                onAccountChanged: (updatedAccount) => {
                  setSelectedAccount(updatedAccount);
                  setRefreshAccountsList(prev => prev + 1);
                },
              }
            : null
        }
      />

      {/* Modals/Overlays */}
      {showNoteEditor && editorAccountId !== null && (
        <PanelErrorBoundary panel="note editor"><NoteEditor
          accountId={editorAccountId}
          note={editingNote}
          duplicateFrom={duplicateFromNote}
          startRecording={!editingNote && !duplicateFromNote && recordOnOpen}
          initialTitle={!editingNote && !duplicateFromNote ? newNoteDraft?.title : undefined}
          initialContent={!editingNote && !duplicateFromNote ? newNoteDraft?.content : undefined}
          onClose={handleCloseNoteEditor}
          onSave={handleSaveNote}
          onOpenExistingNote={async (noteId) => {
            // Duplicate warning -> "Open existing": leave the editor without saving and show that note.
            handleCloseNoteEditor();
            try {
              const existing = await getNote(noteId);
              if (existing.account_id === selectedAccountId) handleNoteSelect(existing);
              else phone.show('note', `?account=${existing.account_id}&note=${existing.id}`); // the address opens it with its account
            } catch (error) {
              console.error('Failed to open existing note:', error);
              showToast('Could not open the existing note.', 'error');
            }
          }}
        /></PanelErrorBoundary>
      )}

      {showAIChat && selectedAccount && (
        <div data-ai-hide className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-surface rounded-lg shadow-2xl w-full max-w-4xl h-[80vh] flex flex-col">
            <AccountBubbler
              accountId={selectedAccount.id}
              onClose={handleToggleAIChat}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default MainPage;
