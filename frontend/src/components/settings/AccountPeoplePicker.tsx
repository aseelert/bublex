import { useEffect, useId, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Check, Search, Users, X } from 'lucide-react';
import { Avatar } from '../activities/PersonAvatar';
import { moveActive, peopleCount, togglePerson } from '../../utils/personPicker';
import {
  assignedText,
  flatOrder,
  groupPeopleByRole,
  roleFullySelected,
  selectedPeople,
  toAccountPickerPeople,
  toggleRole,
  type AccountPickerSource,
} from '../../utils/settings/accountPeople';

/**
 * AccountPeoplePicker
 * ===================
 * "People on this account" in Settings → Accounts (edit and new-account form). The chosen people sit on
 * top as removable chips with a count and Clear; below, a search and everybody grouped by role (role
 * colour, count, "Add all" / "Remove all"), chosen people checked. Nothing is saved here: the form's
 * Save / Create sends the ids.
 *
 * Keyboard: type to filter (the search has focus), Arrow keys move through the list, Enter adds or
 * removes the highlighted person, Esc clears the search. All pure logic is in utils/settings/accountPeople.ts.
 * Styles: styles/bubble/people-picker.css.
 */
interface AccountPeoplePickerProps {
  persons: readonly AccountPickerSource[];
  selectedIds: number[];
  onChange: (ids: number[]) => void;
  /** Opens Settings → People (shown in the empty state and under the list). */
  onOpenPeople?: () => void;
  /** Prefix for element ids when the picker appears more than once. */
  idPrefix?: string;
}

export default function AccountPeoplePicker({ persons, selectedIds, onChange, onOpenPeople, idPrefix }: AccountPeoplePickerProps) {
  const autoId = useId().replace(/:/g, '');
  const base = idPrefix ?? `pp-${autoId}`;
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);

  const people = useMemo(() => toAccountPickerPeople(persons), [persons]);
  const chosen = useMemo(() => selectedPeople(selectedIds, people), [selectedIds, people]);
  const groups = useMemo(() => groupPeopleByRole(people, selectedIds, query), [people, selectedIds, query]);
  const order = useMemo(() => flatOrder(groups), [groups]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const roleCount = useMemo(() => groupPeopleByRole(people, []).length, [people]);
  const activeId = active >= 0 && active < order.length ? order[active] : null;
  const optionId = (id: number) => `${base}-p${id}`;

  // A new search highlights its first hit, so Enter picks it at once.
  useEffect(() => {
    setActive(query.trim() ? 0 : -1);
  }, [query]);

  // Keep the highlighted row visible while the arrow keys move.
  useEffect(() => {
    if (activeId === null) return;
    document.getElementById(`${base}-p${activeId}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId, base]);

  const toggle = (id: number) => onChange(togglePerson(selectedIds, id));

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((current) => moveActive(current, e.key === 'ArrowDown' ? 1 : -1, order.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeId !== null) toggle(activeId);
    } else if (e.key === 'Escape' && query) {
      e.preventDefault();
      e.stopPropagation();
      setQuery('');
    }
  };

  const labelId = `${base}-label`;
  const listId = `${base}-list`;
  const openPeople = onOpenPeople && (
    <button type="button" className="bx-pp-link" onClick={onOpenPeople}>
      Settings → People
    </button>
  );

  return (
    <div className="bx-pp" data-testid="account-people-picker" role="group" aria-labelledby={labelId}>
      <div className="bx-pp-head">
        <span id={labelId} className="bx-pp-label">
          <Users className="w-3.5 h-3.5" aria-hidden="true" /> People on this account
        </span>
        <span className={`bx-pp-count${chosen.length ? ' is-on' : ''}`} data-testid="people-count" aria-live="polite">
          {assignedText(chosen.length)}
        </span>
        {chosen.length > 0 && (
          <button type="button" className="bx-pp-clear" onClick={() => onChange([])} aria-label="Remove everybody from this account">
            Clear
          </button>
        )}
      </div>
      <p className="bx-pp-hint">Optional. They show in the Team card of the account page, and filtering by one of them lists this account.</p>

      {chosen.length > 0 && (
        <ul className="bx-pp-chips" aria-label="Assigned people" data-testid="people-chips">
          {chosen.map((person) => (
            <li key={person.id} className="bx-pp-chip" title={person.role || undefined}>
              <Avatar name={person.name} size="xs" />
              <span className="bx-pp-chipname">{person.name}</span>
              {person.role && <span className="bx-pp-chiprole">{person.role}</span>}
              <button type="button" className="bx-pp-x" onClick={() => toggle(person.id)} aria-label={`Remove ${person.name}`} title={`Remove ${person.name}`}>
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {people.length === 0 ? (
        <div className="bx-pp-empty" data-testid="people-empty">
          No people yet. Add your colleagues in {openPeople ?? 'Settings → People'}, then pick them here.
        </div>
      ) : (
        <>
          <div className="bx-pp-search">
            <Search className="bx-pp-sicon w-4 h-4" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={`Search ${peopleCount(people.length)} by name or role…`}
              aria-label="Search people by name or role"
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={activeId !== null ? optionId(activeId) : undefined}
              className="pl-9 pr-9"
            />
            {query && (
              <button type="button" className="bx-pp-sclear" onClick={() => setQuery('')} aria-label="Clear the search">
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div id={listId} className="bx-pp-list" role="listbox" aria-multiselectable="true" aria-labelledby={labelId} data-testid="people-list">
            {groups.length === 0 ? (
              <div className="bx-pp-none">
                No one matches “{query}”.
              </div>
            ) : (
              groups.map((group, gi) => {
                const full = roleFullySelected(group);
                const headId = `${base}-g${gi}`;
                return (
                  <div key={group.role} role="group" aria-labelledby={headId} className="bx-pp-group" data-testid="people-role-group">
                    <div className="bx-pp-ghead">
                      <span className="bx-pp-dot" style={group.color ? { background: group.color } : undefined} aria-hidden="true" />
                      <span id={headId} className="bx-pp-gname">{group.role}</span>
                      <span className="bx-pp-gcount" aria-label={`${group.selectedCount} of ${group.people.length} assigned`}>
                        {group.selectedCount > 0 ? `${group.selectedCount} / ${group.people.length}` : group.people.length}
                      </span>
                      <button
                        type="button"
                        className="bx-pp-gbtn"
                        onClick={() => onChange(toggleRole(selectedIds, group))}
                        aria-label={full ? `Remove all ${group.role} people${query ? ' shown' : ''}` : `Add all ${group.role} people${query ? ' shown' : ''}`}
                      >
                        {full ? 'Remove all' : 'Add all'}
                      </button>
                    </div>
                    {group.people.map((person) => {
                      const on = selected.has(person.id);
                      return (
                        <div
                          key={person.id}
                          id={optionId(person.id)}
                          role="option"
                          aria-selected={on}
                          className={`bx-pp-row${on ? ' is-on' : ''}${activeId === person.id ? ' is-active' : ''}`}
                          onClick={() => toggle(person.id)}
                        >
                          <span className="bx-pp-check" aria-hidden="true">{on && <Check className="w-3 h-3" />}</span>
                          <Avatar name={person.name} size="sm" />
                          <span className="bx-pp-name">{person.name}</span>
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
          <div className="bx-pp-foot">
            {peopleCount(people.length)} in {roleCount} {roleCount === 1 ? 'role' : 'roles'}
            {openPeople && <> · Missing someone? Add them in {openPeople}.</>}
          </div>
        </>
      )}
    </div>
  );
}
