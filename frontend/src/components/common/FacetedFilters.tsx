/**
 * FacetedFilters Component
 * ========================
 * 
 * Advanced filtering component with multiple simultaneous filters (facets).
 * Supports notes and action items with different filter configurations.
 * 
 * Features:
 * - Multiple filter types (dropdowns, date ranges, search, checkboxes)
 * - Real-time filter application
 * - Active filter badges with remove option
 * - Clear all filters
 * - Responsive design
 * - Collapsible filter panel
 * - Filter presets (save/load common filter combinations)
 * 
 * Usage:
 * ```tsx
 * <FacetedFilters
 *   type="notes"
 *   filters={filters}
 *   onFiltersChange={setFilters}
 *   persons={availablePersons}
 *   tags={availableTags}
 * />
 * ```
 */

import React, { useState } from 'react';
import { X, Filter, ChevronDown, ChevronUp, Save, Trash2 } from 'lucide-react';
import { useSavedViews } from '../../hooks/useSavedViews';
import type { SavedView } from '../../services/api/saved-views.api';
import PersonPicker from './PersonPicker';
import { readStoredPersonIds } from '../../utils/personPicker';
import { useDialogClose } from '../../hooks/useDialogClose';
import UnsavedChangesDialog from './UnsavedChangesDialog';
import BxSelect from './BxSelect';

export interface NoteFilters {
  meeting_type?: 'internal' | 'online' | 'customer' | 'onsite' | 'email' | 'partner' | 'generic';
  tags?: string[];
  /** Several people (any of them). Older saved views hold a single `assigned_person_id`, still read. */
  person_ids?: number[];
  assigned_person_id?: number;
  date_from?: string;
  date_to?: string;
  location_visited?: boolean;
  search?: string;
}

export interface ActionItemFilters {
  status?: 'open' | 'in_progress' | 'completed' | 'cancelled';
  priority?: 'low' | 'medium' | 'high' | 'critical';
  /** Several people (any of them). Older saved views hold a single `assigned_person_id`, still read. */
  person_ids?: number[];
  assigned_person_id?: number;
  due_date_from?: string;
  due_date_to?: string;
  search?: string;
}

export type FilterType = 'notes' | 'action-items';

interface Person {
  id: number;
  name: string;
}

interface FacetedFiltersProps {
  type: FilterType;
  filters: NoteFilters | ActionItemFilters;
  onFiltersChange: (filters: NoteFilters | ActionItemFilters) => void;
  persons?: Person[];
  tags?: string[];
  className?: string;
}

export const FacetedFilters: React.FC<FacetedFiltersProps> = ({
  type,
  filters,
  onFiltersChange,
  persons = [],
  tags = [],
  className = '',
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  // Presets are saved views stored on the server (activity filters are the `activities` scope).
  const { views: presets, create: createView, remove: removeView } = useSavedViews(type === 'notes' ? 'notes' : 'activities');
  const [showPresetDialog, setShowPresetDialog] = useState(false);
  const [presetName, setPresetName] = useState('');

  const isNoteFilters = (_f: any): _f is NoteFilters => type === 'notes';
  const isActionItemFilters = (_f: any): _f is ActionItemFilters => type === 'action-items';

  // Count active filters
  const activeFilterCount = Object.keys(filters).filter(key => {
    const value = filters[key as keyof typeof filters];
    if (Array.isArray(value)) return value.length > 0;
    return value !== undefined && value !== null && value !== '';
  }).length;

  const handleFilterChange = (key: string, value: any) => {
    onFiltersChange({
      ...filters,
      [key]: value,
    });
  };

  const removeFilter = (key: string) => {
    const newFilters = { ...filters };
    delete newFilters[key as keyof typeof newFilters];
    onFiltersChange(newFilters);
  };

  const clearAllFilters = () => {
    onFiltersChange({});
  };

  const presetClose = useDialogClose({
    dirty: presetName.trim() !== '',
    onClose: () => { setShowPresetDialog(false); setPresetName(''); },
    onSave: () => savePreset(),
    active: showPresetDialog,
  });

  const savePreset = async () => {
    if (!presetName.trim()) return;
    const created = await createView(presetName.trim(), { ...filters });
    if (!created) return;
    setPresetName('');
    setShowPresetDialog(false);
  };

  const loadPreset = (preset: SavedView) => {
    onFiltersChange(preset.filters as NoteFilters | ActionItemFilters);
  };

  const deletePreset = (presetId: number) => {
    removeView(presetId);
  };

  return (
    <div className={`bg-surface border border-apple-gray-200 rounded-lg shadow-sm ${className}`}>
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-apple-gray-200">
        <div className="flex items-center gap-2">
          <Filter className="w-5 h-5 text-apple-gray-600" />
          <h3 className="font-semibold text-apple-gray-900">Filters</h3>
          {activeFilterCount > 0 && (
            <span className="px-2 py-0.5 text-xs font-medium bg-info-light text-info-dark rounded-full">
              {activeFilterCount} active
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {activeFilterCount > 0 && (
            <button
              onClick={clearAllFilters}
              className="text-sm text-apple-gray-600 hover:text-apple-gray-900 transition-colors"
            >
              Clear all
            </button>
          )}
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-1 hover:bg-apple-gray-100 rounded transition-colors"
          >
            {isExpanded ? (
              <ChevronUp className="w-5 h-5 text-apple-gray-600" />
            ) : (
              <ChevronDown className="w-5 h-5 text-apple-gray-600" />
            )}
          </button>
        </div>
      </div>

      {/* Filter Content */}
      {isExpanded && (
        <div className="p-4 space-y-4">
          {/* Search */}
          <div>
            <label className="block text-sm font-medium text-apple-gray-700 mb-1">
              Search
            </label>
            <input
              type="text"
              value={filters.search || ''}
              onChange={(e) => handleFilterChange('search', e.target.value)}
              placeholder="Search in title and content..."
              className="w-full px-3 py-2 border border-apple-gray-300 rounded-md focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>

          {/* Note-specific filters */}
          {isNoteFilters(filters) && (
            <>
              {/* Meeting Type */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Meeting Type
                </label>
                <BxSelect
                  value={filters.meeting_type || ''}
                  onChange={(e) => handleFilterChange('meeting_type', e.target.value || undefined)}
                  className="w-full px-3 py-2 border border-apple-gray-300 rounded-md focus:ring-2 focus:ring-primary focus:border-transparent"
                >
                  <option value="">All types</option>
                  <option value="internal">Internal</option>
                  <option value="customer">Customer</option>
                  <option value="onsite">On-site Customer</option>
                  <option value="email">E-Mail</option>
                  <option value="partner">Partner</option>
                  <option value="generic">Generic</option>
                </BxSelect>
              </div>

              {/* Tags */}
              {tags.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Tags
                  </label>
                  <BxSelect
                    multiple
                    value={filters.tags || []}
                    onChange={(e) => {
                      const selected = Array.from(e.target.selectedOptions, option => option.value);
                      handleFilterChange('tags', selected.length > 0 ? selected : undefined);
                    }}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    size={Math.min(tags.length, 5)}
                  >
                    {tags.map(tag => (
                      <option key={tag} value={tag}>{tag}</option>
                    ))}
                  </BxSelect>
                  <p className="mt-1 text-xs text-gray-500">Hold Ctrl/Cmd to select multiple</p>
                </div>
              )}

              {/* Location Visited */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filters.location_visited || false}
                    onChange={(e) => handleFilterChange('location_visited', e.target.checked || undefined)}
                    className="w-4 h-4 text-info border-gray-300 rounded focus:ring-blue-500"
                  />
                  <span className="text-sm font-medium text-gray-700">
                    On-site visits only
                  </span>
                </label>
              </div>
            </>
          )}

          {/* Action Item-specific filters */}
          {isActionItemFilters(filters) && (
            <>
              {/* Status */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Status
                </label>
                <BxSelect
                  value={filters.status || ''}
                  onChange={(e) => handleFilterChange('status', e.target.value || undefined)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                >
                  <option value="">All statuses</option>
                  <option value="open">Open</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </BxSelect>
              </div>

              {/* Priority */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Priority
                </label>
                <BxSelect
                  value={filters.priority || ''}
                  onChange={(e) => handleFilterChange('priority', e.target.value || undefined)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                >
                  <option value="">All priorities</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </BxSelect>
              </div>
            </>
          )}

          {/* Assigned Person (common) */}
          {persons.length > 0 && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Assigned people
              </label>
              <PersonPicker
                variant="field"
                persons={persons}
                selectedIds={readStoredPersonIds(filters)}
                onChange={(ids) => {
                  // store the list; drop the old single key so the two never disagree
                  const next: Record<string, unknown> = { ...filters };
                  delete next.assigned_person_id;
                  if (ids.length > 0) next.person_ids = ids;
                  else delete next.person_ids;
                  onFiltersChange(next as NoteFilters | ActionItemFilters);
                }}
                label="Assigned people"
                emptyText="All people"
                title="Filter by assigned people"
              />
            </div>
          )}

          {/* Date Range */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Date Range
            </label>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-gray-600 mb-1">From</label>
                <input
                  type="date"
                  value={isNoteFilters(filters) ? filters.date_from || '' : filters.due_date_from || ''}
                  onChange={(e) => handleFilterChange(
                    isNoteFilters(filters) ? 'date_from' : 'due_date_from',
                    e.target.value || undefined
                  )}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-600 mb-1">To</label>
                <input
                  type="date"
                  value={isNoteFilters(filters) ? filters.date_to || '' : filters.due_date_to || ''}
                  onChange={(e) => handleFilterChange(
                    isNoteFilters(filters) ? 'date_to' : 'due_date_to',
                    e.target.value || undefined
                  )}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                />
              </div>
            </div>
          </div>

          {/* Filter Presets */}
          <div className="pt-4 border-t border-gray-200">
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-medium text-gray-700">
                Filter Presets
              </label>
              {activeFilterCount > 0 && (
                <button
                  onClick={() => setShowPresetDialog(true)}
                  className="flex items-center gap-1 text-sm text-info hover:text-info-dark"
                >
                  <Save className="w-4 h-4" />
                  Save
                </button>
              )}
            </div>
            
            {presets.length > 0 ? (
              <div className="space-y-2">
                {presets.map(preset => (
                  <div
                    key={preset.id}
                    className="flex items-center justify-between p-2 bg-gray-50 rounded hover:bg-gray-100 transition-colors"
                  >
                    <button
                      onClick={() => loadPreset(preset)}
                      className="flex-1 text-left text-sm text-gray-700 hover:text-gray-900"
                    >
                      {preset.name}
                    </button>
                    <button
                      onClick={() => deletePreset(preset.id)}
                      className="p-1 text-gray-400 hover:text-error transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-500 italic">No saved presets</p>
            )}
          </div>
        </div>
      )}

      {/* Active Filter Badges */}
      {activeFilterCount > 0 && (
        <div className="px-4 py-3 border-t border-apple-gray-200 bg-apple-gray-50">
          <div className="flex flex-wrap gap-2">
            {Object.entries(filters).map(([key, value]) => {
              if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) {
                return null;
              }

              let displayValue = String(value);
              if (Array.isArray(value)) {
                displayValue = value.join(', ');
              } else if (typeof value === 'boolean') {
                displayValue = value ? 'Yes' : 'No';
              }

              const displayKey = key.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

              return (
                <span
                  key={key}
                  className="inline-flex items-center gap-1 px-2 py-1 bg-info-light text-info-dark text-sm rounded-full"
                >
                  <span className="font-medium">{displayKey}:</span>
                  <span>{displayValue}</span>
                  <button
                    onClick={() => removeFilter(key)}
                    className="ml-1 hover:bg-info rounded-full p-0.5 transition-colors"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Save Preset Dialog */}
      {presetClose.confirming && (
        <UnsavedChangesDialog onSaveAndClose={presetClose.saveAndClose} onDiscard={presetClose.discard} onKeepEditing={presetClose.keepEditing} />
      )}
      {showPresetDialog && (
        <div role="presentation" className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={presetClose.requestClose}>
          <div role="presentation" className="bg-surface rounded-lg p-6 max-w-md w-full mx-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold mb-4">Save Filter Preset</h3>
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Enter preset name..."
              className="w-full px-3 py-2 border border-apple-gray-300 rounded-md focus:ring-2 focus:ring-primary focus:border-transparent mb-4"
              autoFocus
              onKeyPress={(e) => e.key === 'Enter' && savePreset()}
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  setShowPresetDialog(false);
                  setPresetName('');
                }}
                className="px-4 py-2 text-apple-gray-700 hover:bg-apple-gray-100 rounded transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={savePreset}
                disabled={!presetName.trim()}
                className="px-4 py-2 bg-primary text-white rounded hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FacetedFilters;
