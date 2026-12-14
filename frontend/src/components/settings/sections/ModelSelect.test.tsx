import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ModelSelect } from './AISettingsSection';
import { sameModel } from '../../../utils/models';

// These tests drive the component through a native <select>; BxSelect's own menu has its own tests (BxSelect.test.tsx).
vi.mock('../../common/BxSelect', async (orig) => ({
  ...(await orig<typeof import('../../common/BxSelect')>()),
  default: (p: import('react').SelectHTMLAttributes<HTMLSelectElement> & { triggerIcon?: unknown }) => {
    const { triggerIcon: _icon, ...rest } = p;
    return <select {...rest} />;
  },
}));


const INSTALLED = ['mxbai-embed-large:latest', 'nomic-embed-text:latest', 'qwen2.5:14b'];

describe('ModelSelect', () => {
  it('keeps a saved model that is not installed selected and warns', () => {
    render(<ModelSelect value="llama3.2" onChange={() => {}} installed={INSTALLED} />);
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('llama3.2');
    expect(screen.getByRole('option', { name: 'llama3.2 (not installed)' })).toBeTruthy();
    expect(screen.getByText(/llama3.2 is not installed/)).toBeTruthy();
  });

  it('matches a saved name without :latest to the installed tag', () => {
    render(<ModelSelect value="mxbai-embed-large" onChange={() => {}} installed={INSTALLED} />);
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('mxbai-embed-large:latest');
    expect(screen.queryByText(/not installed/)).toBeNull();
  });

  it('treats name and name:latest as the same model', () => {
    expect(sameModel('llama3.2', 'llama3.2:latest')).toBe(true);
    expect(sameModel('qwen2.5:14b', 'qwen2.5')).toBe(false);
  });
});
