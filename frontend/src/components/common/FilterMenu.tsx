import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { anchorPanel, type PanelPos } from '../../utils/layout/anchorPanel';
import { SlidersHorizontal, Eye, EyeOff, X, User, FileText, RotateCcw, Bookmark, Pencil, Trash2, Check, Lock } from 'lucide-react';
import { getPersons, updateUserPreferences } from '../../services/api';
import type { Person } from '../../types';
import { useSavedViews } from '../../hooks/useSavedViews';
import { fromAccountViewFilters, isViewActive, toAccountViewFilters } from '../../utils/savedViews';
import type { SavedView } from '../../services/api/saved-views.api';
import PersonPicker from './PersonPicker';
import { setAccountMask, useAccountMask } from '../../utils/account/accountMask';
import { setHidePersonalAccounts, useHidePersonalAccounts } from '../../utils/account/personalAccounts';

interface FilterMenuProps {
  filters: {
    /** Several people at once; empty = everybody. */
    personIds: number[];
    search?: string;
    onlyWithNotes: boolean;
    maskNames: boolean;
  };
  onFiltersChange: (filters: any) => void;
}

function FilterMenu({ filters, onFiltersChange }: FilterMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [persons, setPersons] = useState<Person[]>([]);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [panelPos, setPanelPos] = useState<PanelPos | null>(null);
  const savedViews = useSavedViews('accounts');
  const [newViewName, setNewViewName] = useState('');
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);

  // Recompute position on open or resize
  useEffect(() => {
    if (!isOpen) return;
    const compute = () => {
      if (!btnRef.current) return;
      setPanelPos(anchorPanel(btnRef.current));
    };
    compute();
    window.addEventListener('resize', compute);
    return () => window.removeEventListener('resize', compute);
  }, [isOpen]);

  useEffect(() => {
    loadPersons();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setIsOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen]);

  const loadPersons = async () => {
    try {
      const data = await getPersons();
      setPersons(data);
    } catch (error) {
      console.error('Failed to load persons:', error);
    }
  };

  // The switch follows the app-wide mask state (pages may pass a fixed filters object)
  const masked = useAccountMask();
  const handleMaskToggle = async () => {
    const newValue = !masked;
    onFiltersChange({ ...filters, maskNames: newValue });
    try {
      await updateUserPreferences({ mask_account_names: newValue });
    } catch (error) {
      console.error('Failed to update user preferences:', error);
      setAccountMask(!newValue);
      onFiltersChange({ ...filters, maskNames: !newValue });
    }
  };

  const hidePersonal = useHidePersonalAccounts();
  const handleHidePersonalToggle = async () => {
    const newValue = !hidePersonal;
    try {
      await updateUserPreferences({ hide_personal_accounts: newValue });
    } catch (error) {
      console.error('Failed to update user preferences:', error);
      setHidePersonalAccounts(!newValue);
    }
  };

  const handleOnlyWithNotesToggle = async () => {
    const newValue = !filters.onlyWithNotes;
    onFiltersChange({ ...filters, onlyWithNotes: newValue });
    try {
      await updateUserPreferences({ only_accounts_with_notes: newValue });
    } catch (error) {
      console.error('Failed to update user preferences:', error);
      onFiltersChange({ ...filters, onlyWithNotes: !newValue });
    }
  };

  const handleClearFilters = async () => {
    onFiltersChange({ ...filters, personIds: [], search: '', onlyWithNotes: false });
    try {
      await updateUserPreferences({ only_accounts_with_notes: false });
    } catch (error) {
      console.error('Failed to update user preferences:', error);
    }
  };

  const applyView = async (view: SavedView) => {
    const next = fromAccountViewFilters(view.filters, new Set(persons.map((person) => person.id)));
    onFiltersChange({ ...filters, ...next });
    // "Only with notes" is also a stored preference (same as the switch above).
    if (next.onlyWithNotes !== filters.onlyWithNotes) {
      try {
        await updateUserPreferences({ only_accounts_with_notes: next.onlyWithNotes });
      } catch (error) {
        console.error('Failed to update user preferences:', error);
      }
    }
  };

  const handleSaveView = async () => {
    const name = newViewName.trim();
    if (!name) return;
    const created = await savedViews.create(name, toAccountViewFilters(filters));
    if (created) setNewViewName('');
  };

  const handleRename = async () => {
    if (!renaming || !renaming.name.trim()) return;
    if (await savedViews.rename(renaming.id, renaming.name.trim())) setRenaming(null);
  };

  const activeCount = (filters.personIds.length > 0 ? 1 : 0) + (filters.onlyWithNotes ? 1 : 0) + (filters.search ? 1 : 0);
  const hasActiveFilters = activeCount > 0;

  return (
    <div className="relative">
      <button
        ref={btnRef}
        onClick={() => setIsOpen((v) => !v)}
        className={`filter-btn${hasActiveFilters ? ' is-active' : ''}${isOpen ? ' is-open' : ''}`}
        title="Filters"
        aria-label="Filters"
      >
        <SlidersHorizontal className="w-4 h-4" />
        <span>Filters</span>
        {hasActiveFilters && <span className="filter-btn-count">{activeCount}</span>}
      </button>

      {isOpen && panelPos && createPortal(
        <>
          {/* backdrop */}
          <div role="presentation"
            className="fixed inset-0"
            style={{ zIndex: 110 }}
            onClick={() => setIsOpen(false)}
          />
          {/* panel */}
          <div className="notif-panel filter-panel" style={{ zIndex: 111, ...panelPos }}>
            <div className="notif-head">
              <div className="notif-title">
                <span className="notif-title-icon"><SlidersHorizontal className="w-4 h-4" /></span>
                <h3>Filters</h3>
                <span className={`notif-unread${hasActiveFilters ? '' : ' is-muted'}`}>
                  {hasActiveFilters ? `${activeCount} active` : 'none'}
                </span>
              </div>
              <button onClick={() => setIsOpen(false)} className="notif-iconbtn" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="filter-body">
              <div className="filter-field">
                <label><User className="w-3.5 h-3.5" /> People</label>
                <PersonPicker
                  variant="field"
                  persons={persons}
                  selectedIds={filters.personIds}
                  onChange={(ids) => onFiltersChange({ ...filters, personIds: ids })}
                  label="People"
                  emptyText="All people"
                  title="Show accounts of these people"
                  noneMeans="None selected: all accounts are shown"
                />
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={filters.onlyWithNotes}
                className={`filter-switch${filters.onlyWithNotes ? ' is-on' : ''}`}
                onClick={handleOnlyWithNotesToggle}
              >
                <span className="filter-switch-ico"><FileText className="w-4 h-4" /></span>
                <span className="filter-switch-text">
                  <b>Only with notes</b>
                  <small>Hide accounts that have no notes</small>
                </span>
                <span className="filter-switch-track"><span /></span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={masked}
                className={`filter-switch${masked ? ' is-on' : ''}`}
                onClick={handleMaskToggle}
              >
                <span className="filter-switch-ico">
                  {masked ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </span>
                <span className="filter-switch-text">
                  <b>Mask account names</b>
                  <small>Blur names for screen sharing</small>
                </span>
                <span className="filter-switch-track"><span /></span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={hidePersonal}
                className={`filter-switch${hidePersonal ? ' is-on' : ''}`}
                onClick={handleHidePersonalToggle}
              >
                <span className="filter-switch-ico"><Lock className="w-4 h-4" /></span>
                <span className="filter-switch-text">
                  <b>Hide personal accounts</b>
                  <small>Remove them from lists, sidebar, Home and Today</small>
                </span>
                <span className="filter-switch-track"><span /></span>
              </button>

              <div className="sv-section">
                <label><Bookmark className="w-3.5 h-3.5" /> Saved views</label>
                {savedViews.views.length === 0 && !savedViews.loading && (
                  <p className="sv-empty">Set filters, then save them here to reuse later.</p>
                )}
                <ul className="sv-list">
                  {savedViews.views.map((view) => {
                    const active = isViewActive(view.filters, filters);
                    return (
                      <li key={view.id} className={`sv-item${active ? ' is-active' : ''}`}>
                        {renaming?.id === view.id ? (
                          <>
                            <input
                              autoFocus
                              className="sv-input"
                              value={renaming.name}
                              maxLength={80}
                              onChange={(e) => setRenaming({ id: view.id, name: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleRename();
                                if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); }
                              }}
                              aria-label="View name"
                            />
                            <button className="sv-icon" onClick={handleRename} title="Save name" aria-label="Save name"><Check className="w-3.5 h-3.5" /></button>
                            <button className="sv-icon" onClick={() => setRenaming(null)} title="Cancel" aria-label="Cancel"><X className="w-3.5 h-3.5" /></button>
                          </>
                        ) : (
                          <>
                            <button className="sv-apply" onClick={() => applyView(view)} title="Apply this view">
                              {view.name}
                            </button>
                            <button className="sv-icon" onClick={() => setRenaming({ id: view.id, name: view.name })} title="Rename" aria-label={`Rename ${view.name}`}><Pencil className="w-3.5 h-3.5" /></button>
                            <button className="sv-icon" onClick={() => savedViews.remove(view.id)} title="Delete" aria-label={`Delete ${view.name}`}><Trash2 className="w-3.5 h-3.5" /></button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <div className="sv-save">
                  <input
                    className="sv-input"
                    placeholder="Name for the current filters"
                    value={newViewName}
                    maxLength={80}
                    onChange={(e) => setNewViewName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleSaveView(); }}
                    aria-label="Name for the current filters"
                    disabled={!hasActiveFilters}
                  />
                  <button className="sv-savebtn" onClick={handleSaveView} disabled={!hasActiveFilters || !newViewName.trim()}>
                    Save view
                  </button>
                </div>
                {savedViews.error && <p className="sv-error" role="alert">{savedViews.error}</p>}
              </div>
            </div>

            <div className="filter-foot">
              <button className="filter-clear" onClick={handleClearFilters} disabled={!hasActiveFilters}>
                <RotateCcw className="w-3.5 h-3.5" /> Clear all filters
              </button>
            </div>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}

export default FilterMenu;
