import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import FolderChips, { addFolder, folderLabel } from './FolderChips';

vi.mock('../common/DirectoryPicker', () => ({
  DirectoryPicker: ({ onSelect, onClose }: { onSelect: (p: string) => void; onClose: () => void }) => (
    <button onClick={() => { onSelect('/Users/me/Box/Acme'); onClose(); }}>pick-acme</button>
  ),
}));

describe('folder helpers', () => {
  it('labels a folder by its last part', () => {
    expect(folderLabel('~/Box/Customers/Acme/')).toBe('Acme');
    expect(folderLabel('/')).toBe('/');
  });
  it('adds a folder once and replaces it in single mode', () => {
    expect(addFolder([], ' ~/a ')).toEqual([{ path: '~/a' }]);
    expect(addFolder([{ path: '~/a' }], '~/a/')).toEqual([{ path: '~/a' }]);
    expect(addFolder([{ path: '~/a' }], '~/b')).toEqual([{ path: '~/a' }, { path: '~/b' }]);
    expect(addFolder([{ path: '~/a' }], '~/b', true)).toEqual([{ path: '~/b' }]);
    expect(addFolder([{ path: '~/a' }], '   ')).toEqual([{ path: '~/a' }]);
  });
});

describe('FolderChips', () => {
  it('shows a chip per folder and removes one with its x', () => {
    const onChange = vi.fn();
    render(<FolderChips label="Folders" entries={[{ path: '~/a' }, { path: '~/b' }]} onChange={onChange} />);
    expect(screen.getAllByTestId('folder-chip')).toHaveLength(2);
    fireEvent.click(screen.getByLabelText('Remove ~/a'));
    expect(onChange).toHaveBeenCalledWith([{ path: '~/b' }]);
  });
  it('adds a typed path on Enter and a chosen folder from the picker', () => {
    const onChange = vi.fn();
    render(<FolderChips label="Folders" entries={[]} onChange={onChange} />);
    const input = screen.getByLabelText('Folders: type or paste a path');
    fireEvent.change(input, { target: { value: '~/wiki' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith([{ path: '~/wiki' }]);
    fireEvent.click(screen.getByText('Choose folder…'));
    fireEvent.click(screen.getByText('pick-acme'));
    expect(onChange).toHaveBeenLastCalledWith([{ path: '/Users/me/Box/Acme' }]);
  });
  it('sets an account per folder and marks a missing folder', () => {
    const onChange = vi.fn();
    render(<FolderChips label="Docs" withAccount entries={[{ path: '~/Box/Globex' }]} missing={['~/Box/Globex']} onChange={onChange} />);
    expect(screen.getByText('not found')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Account for Globex'), { target: { value: 'Globex' } });
    expect(onChange).toHaveBeenCalledWith([{ path: '~/Box/Globex', account: 'Globex' }]);
  });
  it('single mode offers Change folder and replaces the folder', () => {
    const onChange = vi.fn();
    render(<FolderChips label="Wiki" single entries={[{ path: '~/old' }]} onChange={onChange} />);
    fireEvent.click(screen.getByText('Change folder…'));
    fireEvent.click(screen.getByText('pick-acme'));
    expect(onChange).toHaveBeenCalledWith([{ path: '/Users/me/Box/Acme' }]);
  });
});
