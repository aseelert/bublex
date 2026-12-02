/**
 * AssignedPersonRow Component
 * ===========================
 *
 * Reusable row used in the account team view to render a single person
 * assigned to an account. Each row shows:
 *   - the person's name
 *   - an ALWAYS-VISIBLE role label (person.role?.name)
 *
 * When the row's person matches the currently header-filtered person, the
 * row is highlighted and a count badge is shown indicating how many
 * accounts that filtered person is assigned to (passed in via
 * `filteredPersonAccountCount` from the parent).
 *
 * Data sources (kept intentionally simple):
 *   - `person`                       -> the assigned person (carries nested .role)
 *   - `filteredPersonId`             -> currently header-filtered person id (or null)
 *   - `filteredPersonAccountCount`   -> account count for the filtered person
 *   - `onRemove`                     -> optional remove handler (account-centric edit)
 */
import { User, X } from 'lucide-react';
import type { Person } from '../../types';

interface AssignedPersonRowProps {
  person: Person;
  filteredPersonId?: number | null;
  filteredPersonAccountCount?: number | null;
  onRemove?: (personId: number) => void;
}

function AssignedPersonRow({
  person,
  filteredPersonId,
  filteredPersonAccountCount,
  onRemove,
}: AssignedPersonRowProps) {
  const isFiltered = filteredPersonId != null && person.id === filteredPersonId;
  const roleName = person.role?.name || person.role_type || 'No role';
  const roleColor = person.role?.color;

  return (
    <div
      className={`flex items-center gap-2 px-2 py-1 rounded ${
        isFiltered
          ? 'bg-apple-blue-50 ring-1 ring-apple-blue-400'
          : 'hover:bg-apple-gray-50'
      }`}
    >
      <User
        className={`w-3.5 h-3.5 flex-shrink-0 ${
          isFiltered ? 'text-apple-blue-600' : 'text-apple-gray-500'
        }`}
      />
      <span className="text-[11px] text-apple-gray-900 truncate">{person.name}</span>

      {/* Count badge for the currently filtered person */}
      {isFiltered && filteredPersonAccountCount != null && (
        <span
          className="px-1.5 py-0.5 rounded-full text-[10px] bg-apple-blue-600 text-white flex-shrink-0"
          title={`${person.name} is assigned to ${filteredPersonAccountCount} account${
            filteredPersonAccountCount === 1 ? '' : 's'
          }`}
        >
          {filteredPersonAccountCount} {filteredPersonAccountCount === 1 ? 'account' : 'accounts'}
        </span>
      )}

      {/* Always-visible role label */}
      <span
        className={`ml-auto px-1.5 py-0.5 rounded-full text-[10px] flex-shrink-0 flex items-center gap-1 ${
          roleColor ? '' : 'bg-apple-gray-100 text-apple-gray-700'
        }`}
        style={roleColor ? { backgroundColor: `${roleColor}22`, color: roleColor } : undefined}
        title={person.role?.description || roleName}
      >
        {roleColor && (
          <span
            className="inline-block w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: roleColor }}
          />
        )}
        {roleName}
      </span>

      {onRemove && (
        <button
          type="button"
          onClick={() => onRemove(person.id)}
          className="text-apple-gray-400 hover:text-error flex-shrink-0"
          title={`Remove ${person.name}`}
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

export default AssignedPersonRow;
