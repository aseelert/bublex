import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import NoteViewer from './NoteViewer';
import type { Note } from '../../types';

vi.mock('../../services/api', async (orig) => ({
  ...(await orig<typeof import('../../services/api')>()),
  getProductHighlights: vi.fn().mockResolvedValue([{ id: 1, product_name: 'Nimbus', is_active: true }]),
  getAccounts: vi.fn().mockResolvedValue([]),
}));
vi.mock('../personal-sources/wikiTopics', async (orig) => ({
  ...(await orig<typeof import('../personal-sources/wikiTopics')>()),
  useWikiTopics: () => null,
}));

const content = [
  '# Plan', //                                1
  '', //                                      2
  '```', //                                   3
  '- [ ] in a code block', //                 4
  '```', //                                   5
  '- [ ] Call Priya on 30.06.2027 about Nimbus', // 6
  '- [x] Mail a@b.example <u>today</u>', //   7
  '  - [ ] nested https://acme.example', //   8
  '- plain', //                               9
  '', //                                     10
  '1. [ ] loose', //                         11
  '', //                                     12
  '   more text', //                         13
  '', //                                     14
  '> - [ ] quoted `- [ ] code`', //          15
].join('\n');
const note = { id: 5, account_id: 1, title: 'Plan', content, position: 0, created_at: '', updated_at: '' } as unknown as Note;

const show = async (props: Partial<Parameters<typeof NoteViewer>[0]>) => {
  const view = render(<MemoryRouter><NoteViewer note={note} isInlineMode onClose={() => {}} onEdit={() => {}} {...props} /></MemoryRouter>);
  await act(async () => {});
  return [...view.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
};

afterEach(cleanup);

describe('NoteViewer checkboxes', () => {
  it('reports the line of the note for every box', async () => {
    const onToggleTask = vi.fn();
    const boxes = await show({ onToggleTask });
    expect(boxes.map(b => [Number(b.dataset.taskLine), b.checked, b.disabled])).toEqual([
      [6, false, false], [7, true, false], [8, false, false], [11, false, false], [15, false, false],
    ]);
    fireEvent.click(boxes[1]);
    fireEvent.click(boxes[2]);
    expect(onToggleTask.mock.calls).toEqual([[7, false], [8, true]]);
  });

  it('stays read-only without a handler and while the note is masked', async () => {
    expect((await show({})).every(b => b.disabled)).toBe(true);
    cleanup();
    expect((await show({ onToggleTask: vi.fn(), masked: true })).every(b => b.disabled)).toBe(true);
  });
});
