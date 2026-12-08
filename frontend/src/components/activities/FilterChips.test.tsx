import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import FilterChips from './FilterChips';
import type { FilterChip } from '../../utils/activityViews';

const chips: FilterChip[] = [
  { key: 'account:1', kind: 'account', value: 1, label: 'Account: Acme Retail' },
  { key: 'status:open', kind: 'status', value: 'open', label: 'Status: Open' },
];

describe('FilterChips', () => {
  it('renders nothing without filters', () => {
    const { container } = render(<FilterChips chips={[]} onRemove={vi.fn()} onClearAll={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it('removes one chip or clears all', () => {
    const onRemove = vi.fn();
    const onClearAll = vi.fn();
    render(<FilterChips chips={chips} onRemove={onRemove} onClearAll={onClearAll} />);
    expect(screen.getByText('Account: Acme Retail')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Remove filter Status: Open'));
    expect(onRemove).toHaveBeenCalledWith(chips[1]);
    fireEvent.click(screen.getByText('Clear all'));
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });
});
