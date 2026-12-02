import { describe, expect, it } from 'vitest';
import { readOptions } from './BxSelect';

describe('readOptions', () => {
  it('reads options, values, groups and disabled flags', () => {
    const opts = readOptions(
      <>
        <option value="">Auto</option>
        <option value={3}>Three</option>
        {[<option key="x" value="x" disabled>X {'(off)'}</option>]}
        <optgroup label="Team">
          <option>Plain</option>
        </optgroup>
        {false}
      </>,
    );
    expect(opts).toEqual([
      { value: '', label: 'Auto', disabled: false, group: undefined },
      { value: '3', label: 'Three', disabled: false, group: undefined },
      { value: 'x', label: 'X (off)', disabled: true, group: undefined },
      { value: 'Plain', label: 'Plain', disabled: false, group: 'Team' },
    ]);
  });
});
