import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, User, UserX, Users, X } from 'lucide-react';
import type { Person } from '../../types';
import { Avatar, AvatarStack, getRoleLabel } from '../activities/PersonAvatar';
import {
  allShownSelected,
  deselectShown,
  filterPeople,
  moveActive,
  peopleCount,
  roleOptions,
  selectAllShown,
  selectionChips,
  togglePerson,
  type PickerPerson,
} from '../../utils/personPicker';

/**
 * PersonPicker
 * ============
 * The one person filter of the app (issue #137): a trigger that shows the selection as chips and a
 * popup with search, role filter, avatars, check marks and several people at once. Used by the account
 * filters, the activities toolbar and the calendar feed settings.
 *
 * The selection is a list of person ids; an empty list means "everybody" (no filter). Every change is
 * reported at once through `onChange`, so the page behind the popup already shows the result.
 *
 * Keyboard: type to search (the search box has focus), Arrow keys move, Enter toggles the highlighted
 * person, Esc closes the popup only (the page behind keeps its state), Tab stays inside the popup.
 * All pure logic (toggle, select all shown, search and role filter, chip text) is in utils/personPicker.ts.
 */

export interface PersonPickerExtra {
  id: number;
  name: string;
  /** Second line, e.g. "Activities nobody owns yet". */
  hint?: string;
}

/** The part of a person the picker needs (the role is optional). */
export type PickerSourcePerson = Pick<Person, 'id' | 'name'> & Partial<Pick<Person, 'role' | 'role_type'>>;

export interface PersonPickerProps {
  persons: PickerSourcePerson[];
  selectedIds: number[];
  onChange: (ids: number[]) => void;
  /** Text in front of the chips ("Owner"); also names the popup. */
  label?: string;
  icon?: ReactNode;
  /** Shown in the field variant while nothing is selected. */
  emptyText?: string;
  /** Popup title, default "Select people". */
  title?: string;
  /** Stand-ins listed first without an avatar, e.g. "Unassigned". */
  extraOptions?: PersonPickerExtra[];
  /** Offers "Only people on <label>" when an account (or several) is in scope. */
  scope?: { ids: number[]; label: string } | null;
  /** toolbar = compact pill (filter bars), field = full width (forms and settings). */
  variant?: 'toolbar' | 'field';
  /** Show `label` inside the trigger; default: yes in the toolbar, no in a field (the form shows its own caption). */
  showLabel?: boolean;
  className?: string;
  /** Sentence under the title while nothing is selected. */
  noneMeans?: string;
}

const toPickerPerson = (person: PickerSourcePerson): PickerPerson => ({ id: person.id, name: person.name, role: getRoleLabel(person) });

function PersonPicker({
  persons,
  selectedIds,
  onChange,
  label = 'People',
  icon,
  emptyText = 'All people',
  title = 'Select people',
  extraOptions,
  scope,
  variant = 'toolbar',
  showLabel = variant === 'toolbar',
  className = '',
  noneMeans = 'None selected: everybody is included',
}: PersonPickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  const people = useMemo<PickerPerson[]>(
    () => [
      ...(extraOptions ?? []).map((extra) => ({ id: extra.id, name: extra.name, role: extra.hint ?? '', virtual: true })),
      ...persons.map(toPickerPerson),
    ],
    [persons, extraOptions],
  );

  // Give the focus back to the trigger when the popup closes.
  useEffect(() => {
    if (wasOpen.current && !open) triggerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const chips = selectionChips(selectedIds, people);
  const active = chips.kind !== 'none';
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const removeOne = (id: number) => onChange(selectedIds.filter((value) => value !== id));
  const clearAll = () => onChange([]);

  const shell =
    variant === 'toolbar'
      ? `inline-flex flex-wrap items-center gap-1.5 pl-3 pr-2 py-1.5 rounded-lg border text-sm transition-colors cursor-pointer ${
          active
            ? 'bg-primary-light border-primary text-primary font-medium'
            : 'bg-surface border-apple-gray-300 text-apple-gray-700 hover:border-apple-gray-400'
        }`
      : 'flex flex-wrap items-center gap-1.5 w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-apple-gray-300 bg-surface text-sm text-apple-gray-800 hover:border-apple-gray-400 cursor-pointer';

  const chipClass =
    'inline-flex items-center gap-1 max-w-[11rem] pl-1 pr-0.5 py-0.5 rounded-full bg-surface border border-apple-gray-200 text-xs text-apple-gray-800 font-medium';

  return (
    <>
      <div className={`${shell} ${className}`} role="presentation" onClick={() => setOpen(true)} data-testid="person-picker">
        <button
          ref={triggerRef}
          type="button"
          className="inline-flex items-center gap-2 min-w-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={active ? `${label}: ${chips.kind === 'summary' ? chips.text : chips.items.map((i) => i.label).join(', ')}. Change` : `${label}: ${emptyText}. Choose`}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
        >
          {icon ?? <User className="w-4 h-4 flex-shrink-0" />}
          {showLabel && <span>{label}</span>}
          {!active && variant === 'field' && <span className="text-apple-gray-500 font-normal">{emptyText}</span>}
        </button>

        {chips.kind === 'people' &&
          chips.items.map((item) => (
            <span key={item.id} className={chipClass}>
              {byId.get(item.id)?.virtual ? (
                <span className="w-5 h-5 rounded-full flex items-center justify-center bg-amber-100 text-amber-700 flex-shrink-0">
                  <UserX className="w-3 h-3" />
                </span>
              ) : (
                <Avatar name={item.label} size="xs" />
              )}
              <span className="truncate">{item.label}</span>
              <button
                type="button"
                aria-label={`Remove ${item.label}`}
                className="p-0.5 rounded-full text-apple-gray-500 hover:text-apple-gray-900 hover:bg-apple-gray-100"
                onClick={(e) => {
                  e.stopPropagation();
                  removeOne(item.id);
                }}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}

        {chips.kind === 'summary' && (
          <span className={chipClass}>
            <AvatarStack names={chips.ids.map((id) => byId.get(id)?.name ?? '?')} size="xs" />
            <span className="truncate pl-0.5">{chips.text}</span>
            <button
              type="button"
              aria-label={`Clear ${chips.text}`}
              className="p-0.5 rounded-full text-apple-gray-500 hover:text-apple-gray-900 hover:bg-apple-gray-100"
              onClick={(e) => {
                e.stopPropagation();
                clearAll();
              }}
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        )}

        <ChevronDown className="w-3.5 h-3.5 opacity-60 ml-auto flex-shrink-0" aria-hidden="true" />
      </div>

      {open &&
        createPortal(
          <PersonPickerDialog
            title={title}
            label={label}
            people={people}
            selectedIds={selectedIds}
            onChange={onChange}
            onClose={() => setOpen(false)}
            scope={scope}
            noneMeans={noneMeans}
          />,
          document.body,
        )}
    </>
  );
}

interface DialogProps {
  title: string;
  label: string;
  people: PickerPerson[];
  selectedIds: number[];
  onChange: (ids: number[]) => void;
  onClose: () => void;
  scope?: { ids: number[]; label: string } | null;
  noneMeans: string;
}

function PersonPickerDialog({ title, label, people, selectedIds, onChange, onClose, scope, noneMeans }: DialogProps) {
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<string | null>(null);
  const [onlyScope, setOnlyScope] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const roles = useMemo(() => roleOptions(people), [people]);
  const scopeSet = useMemo(() => (scope && scope.ids.length > 0 ? new Set(scope.ids) : null), [scope]);
  const shown = useMemo(
    () => filterPeople(people, query, role, onlyScope ? scopeSet : null),
    [people, query, role, onlyScope, scopeSet],
  );
  const realPeople = people.filter((p) => !p.virtual).length;
  const everythingShownSelected = allShownSelected(selectedIds, shown);

  // The highlighted row starts at the first match whenever the list changes.
  useEffect(() => setActiveIndex(shown.length > 0 ? 0 : -1), [query, role, onlyScope, shown.length]);

  // Esc closes this popup only: capture it before any page behind (filter menu, editor) can react.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  useEffect(() => {
    if (activeIndex < 0) return;
    listRef.current?.querySelector(`[data-idx="${activeIndex}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      // Keep the focus inside the popup.
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input, [tabindex]:not([tabindex="-1"])');
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((current) => moveActive(current, e.key === 'ArrowDown' ? 1 : -1, shown.length));
    } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
      e.preventDefault();
      const person = shown[activeIndex];
      if (person) onChange(togglePerson(selectedIds, person.id));
    }
  };

  const selectedCount = selectedIds.length;
  const subtitle = selectedCount === 0 ? noneMeans : `${peopleCount(selectedCount)} selected`;

  return (
    <>
      <div role="presentation" className="fixed inset-0 bg-black/30 backdrop-blur-[1px]" style={{ zIndex: 200 }} onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={onKeyDown}
        style={{ zIndex: 201 }}
        className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[480px] max-w-[94vw] max-h-[85vh] bg-surface rounded-2xl shadow-2xl border border-apple-gray-200 flex flex-col"
      >
        <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-apple-gray-200">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="min-w-0">
              <h4 className="text-sm font-semibold text-apple-gray-900 truncate">{title}</h4>
              <p className="text-xs text-apple-gray-500">{subtitle}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded-lg text-apple-gray-500 hover:text-apple-gray-800 hover:bg-apple-gray-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-apple-gray-400" aria-hidden="true" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or role..."
              aria-label={`Search ${label.toLowerCase()}`}
              aria-controls="person-picker-list"
              className="w-full pl-9 pr-8 py-2 rounded-lg border border-apple-gray-300 bg-surface text-sm text-apple-gray-900 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear the search text"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-apple-gray-400 hover:text-apple-gray-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {(roles.length > 1 || scopeSet) && (
            <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Filter by role">
              {roles.length > 1 && (
                <>
                  <RoleChip active={role === null} onClick={() => setRole(null)}>
                    All roles
                  </RoleChip>
                  {roles.map((option) => (
                    <RoleChip key={option.role} active={role === option.role} onClick={() => setRole(role === option.role ? null : option.role)}>
                      {option.role} <span className="opacity-60">{option.count}</span>
                    </RoleChip>
                  ))}
                </>
              )}
              {scopeSet && scope && (
                <RoleChip active={onlyScope} onClick={() => setOnlyScope((v) => !v)} accent>
                  <Users className="w-3 h-3 inline -mt-0.5 mr-1" aria-hidden="true" />
                  Only people on {scope.label}
                </RoleChip>
              )}
            </div>
          )}
        </div>

        <div ref={listRef} id="person-picker-list" role="listbox" aria-multiselectable="true" aria-label={title} className="flex-1 min-h-[8rem] overflow-y-auto p-2">
          {shown.length === 0 ? (
            <EmptyState
              noPeople={realPeople === 0}
              query={query}
              role={role}
              onlyScope={onlyScope}
              onClearSearch={() => setQuery('')}
              onAllRoles={() => setRole(null)}
              onAllPeople={() => setOnlyScope(false)}
            />
          ) : (
            shown.map((person, index) => {
              const selected = selectedIds.includes(person.id);
              const highlighted = index === activeIndex;
              return (
                <button
                  key={person.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-idx={index}
                  onClick={() => {
                    setActiveIndex(index);
                    onChange(togglePerson(selectedIds, person.id));
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center gap-3 ${
                    selected ? 'bg-primary-light text-primary' : 'text-apple-gray-700 hover:bg-apple-gray-100'
                  } ${highlighted ? 'ring-2 ring-inset ring-primary/60' : ''}`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 ${
                      selected ? 'bg-primary border-primary text-white' : 'border-apple-gray-300 bg-surface'
                    }`}
                  >
                    {selected && <Check className="w-3 h-3" />}
                  </span>
                  {person.virtual ? (
                    <span className="w-7 h-7 rounded-full flex items-center justify-center bg-amber-100 text-amber-700 flex-shrink-0">
                      <UserX className="w-3.5 h-3.5" />
                    </span>
                  ) : (
                    <Avatar name={person.name} size="sm" />
                  )}
                  <span className="flex-1 min-w-0">
                    <span className={`block truncate ${selected ? 'font-medium' : 'text-apple-gray-900'}`}>{person.name}</span>
                    {person.role && <span className="block text-[11px] text-apple-gray-500 truncate capitalize">{person.role}</span>}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 sm:px-5 py-3 border-t border-apple-gray-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => onChange(everythingShownSelected ? deselectShown(selectedIds, shown) : selectAllShown(selectedIds, shown))}
              disabled={shown.length === 0}
              className="px-3 py-1.5 text-sm font-medium text-apple-gray-600 hover:bg-apple-gray-100 rounded-lg transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
            >
              {everythingShownSelected ? 'Deselect shown' : `Select all shown (${shown.length})`}
            </button>
            <button
              type="button"
              onClick={() => onChange([])}
              disabled={selectedCount === 0}
              className="px-3 py-1.5 text-sm font-medium text-apple-gray-600 hover:bg-apple-gray-100 rounded-lg transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
            >
              Clear
            </button>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-apple-gray-500" aria-live="polite">
              {shown.length} shown
            </span>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors shadow-sm"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function RoleChip({ active, onClick, children, accent = false }: { active: boolean; onClick: () => void; children: ReactNode; accent?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex-shrink-0 px-2.5 py-1 rounded-full border text-xs transition-colors whitespace-nowrap ${
        active
          ? 'bg-primary text-white border-primary font-medium'
          : accent
            ? 'bg-surface border-primary/40 text-primary hover:bg-primary-light'
            : 'bg-surface border-apple-gray-300 text-apple-gray-700 hover:border-apple-gray-400'
      }`}
    >
      {children}
    </button>
  );
}

function EmptyState(props: {
  noPeople: boolean;
  query: string;
  role: string | null;
  onlyScope: boolean;
  onClearSearch: () => void;
  onAllRoles: () => void;
  onAllPeople: () => void;
}) {
  const { noPeople, query, role, onlyScope } = props;
  if (noPeople) {
    return (
      <div className="px-4 py-10 text-center">
        <Users className="w-8 h-8 mx-auto mb-2 text-apple-gray-300" aria-hidden="true" />
        <p className="text-sm text-apple-gray-700">There are no people yet.</p>
        <p className="text-xs text-apple-gray-500 mt-1">Add people in Settings, then pick them here.</p>
      </div>
    );
  }
  const reasons: string[] = [];
  if (query.trim()) reasons.push(`matching "${query.trim()}"`);
  if (role) reasons.push(`with the role ${role}`);
  if (onlyScope) reasons.push('on this account');
  return (
    <div className="px-4 py-10 text-center">
      <Search className="w-8 h-8 mx-auto mb-2 text-apple-gray-300" aria-hidden="true" />
      <p className="text-sm text-apple-gray-700">No one {reasons.join(' ') || 'found'}.</p>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {query.trim() && (
          <button type="button" onClick={props.onClearSearch} className="px-3 py-1 rounded-full border border-apple-gray-300 text-xs text-apple-gray-700 hover:bg-apple-gray-100">
            Clear search
          </button>
        )}
        {role && (
          <button type="button" onClick={props.onAllRoles} className="px-3 py-1 rounded-full border border-apple-gray-300 text-xs text-apple-gray-700 hover:bg-apple-gray-100">
            Show all roles
          </button>
        )}
        {onlyScope && (
          <button type="button" onClick={props.onAllPeople} className="px-3 py-1 rounded-full border border-apple-gray-300 text-xs text-apple-gray-700 hover:bg-apple-gray-100">
            Show everybody
          </button>
        )}
      </div>
    </div>
  );
}

export default PersonPicker;
