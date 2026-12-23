import { describe, expect, it } from 'vitest';
import type { MovePlan } from '../../services/api/setup.api';
import { confirmText, doneText, planText, stepText } from './moveData';

const plan: MovePlan = {
  what: 'everything', from_folder: '/old', folder: '/new', backup_folder: '/new/backups', files: 1, bytes: 2048, free_bytes: null,
  existing: null, stays: [], error: null, warning: null, browse_from: '/',
};

describe('moving the data folder', () => {
  it('says what is copied and that the old files stay', () => {
    expect(planText(plan)).toMatch(/^New folder: \/new · 1 file, /);
    expect(confirmText(plan)).toContain('pauses');
    expect(confirmText(plan)).toContain('old files stay');
    expect(confirmText({ ...plan, what: 'backups' })).not.toContain('pauses');
  });

  it('names the database that is set aside', () => {
    expect(confirmText({ ...plan, existing: { path: '/new/x', notes: 3, accounts: 2, modified_at: '' } })).toContain('3 notes, 2 accounts');
  });

  it('shows the step and the result', () => {
    expect(stepText({ state: 'running', step: 'copy', files_done: 4, files: 4 })).toBe('Copying file 4 of 4');
    expect(stepText({ state: 'running', step: 'check' })).toBe('Checking the copy');
    expect(doneText({ state: 'done', what: 'data', folder: '/new', old_folder: '/old', old_copy: ['structured', 'unstructured'] })).toContain('nothing else: structured, unstructured.');
    expect(doneText({ state: 'done', folder: '/new', old_folder: '/old' })).not.toContain('search index');
    expect(doneText({ state: 'done', folder: '/new', old_folder: '/old', index_rebuilt: true })).toContain('search index');
  });
});
