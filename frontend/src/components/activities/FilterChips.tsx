import { X } from 'lucide-react';
import type { FilterChip } from '../../utils/activityViews';

interface FilterChipsProps {
  chips: FilterChip[];
  onRemove: (chip: FilterChip) => void;
  onClearAll: () => void;
  /** Extra control at the end of the row (the saved views menu). */
  trailing?: React.ReactNode;
}

/** Removable chips for every active filter, with Clear all. Renders nothing when no filter is set. */
function FilterChips({ chips, onRemove, onClearAll, trailing }: FilterChipsProps) {
  if (chips.length === 0 && !trailing) return null;
  return (
    <div className="act-chips flex flex-wrap items-center gap-2" data-testid="filter-chips">
      {chips.map((chip) => (
        <span key={chip.key} className="act-chip" data-testid={`chip-${chip.key}`}>
          <span className={chip.kind === 'account' ? 'acct-name' : undefined}>{chip.label}</span>
          <button type="button" aria-label={`Remove filter ${chip.label}`} onClick={() => onRemove(chip)}>
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}
      {chips.length > 0 && (
        <button type="button" className="act-chip-clear" onClick={onClearAll}>Clear all</button>
      )}
      {trailing}
    </div>
  );
}

export default FilterChips;
