import { act, cleanup, render } from '@testing-library/react';
import { BrowserRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, Note } from '../types';
import type { LayoutProps } from './layouts/types';

/** Address, selection and browser history of the notes page; the panels are replaced by a probe. */
const accounts: Record<number, Account> = Object.fromEntries(
  [[1, 'Acme Retail', 1], [2, 'Bluefield Energy', 2], [3, 'Harbor Insurance', 0]].map(([id, name, n]) => [id, { id, name, notes_count: n } as Account]),
);
let notes: Record<number, Note> = {};
let delay = 1;
const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), delay));

vi.mock('../services/api', () => ({
  getNote: (id: number) => (notes[id] ? later(notes[id]) : Promise.reject(new Error('404'))),
  getAccount: (id: number) => later(accounts[id]),
  getAccountNotes: (id: number) => later(Object.values(notes).filter((n) => n.account_id === id).slice(0, 1)),
  getMostRecentNote: () => later(notes[11]),
  getPersons: () => later([]),
}));
let layout: LayoutProps;
let editor: { accountId: number; startRecording?: boolean; onOpenExistingNote: (id: number) => Promise<void> } | null = null;
let navigate: NavigateFunction;
vi.mock('./layouts/BubbleLayout', () => ({ default: (props: LayoutProps) => { layout = props; return null; } }));
vi.mock('./common/TopNav', () => ({ default: () => null }));
vi.mock('./ai/AccountBubbler', () => ({ default: () => null }));
vi.mock('./common/lazyModals', () => ({ NoteEditor: (props: { accountId: number; startRecording?: boolean; onOpenExistingNote: (id: number) => Promise<void> }) => { editor = props; return null; } }));

import MainPage from './MainPage';

// In short steps: React runs the effects at the end of each act
const settle = async (ms = 60) => { for (let t = 0; t < ms; t += 5) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const back = async () => { window.history.back(); await settle(100); };
const pickNote = async (id: number) => { act(() => { layout.notesList.onNoteSelect(notes[id]); }); await settle(); };
const pickAccount = async (id: number) => { act(() => { layout.accountsSidebar.onAccountSelect(accounts[id]); }); await settle(); };
const shown = () => [layout.notesList.account?.id, layout.noteContent.note?.id];

function Nav() { navigate = useNavigate(); return null; }

async function open(address: string, phone = false) {
  window.matchMedia = ((q: string) => ({ matches: phone && q.includes('max-width'), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.history.pushState(null, '', address);
  render(<BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Nav /><MainPage /></BrowserRouter>);
  await settle();
}

beforeEach(() => {
  cleanup();
  notes = Object.fromEntries([[11, 1], [21, 2], [22, 2]].map(([id, account_id]) => [id, { id, account_id } as Note]));
  delay = 1;
  editor = null;
});

describe('browser history of the notes page', () => {
  it('goes back note by note, also to another account', async () => {
    await open('/');
    await pickAccount(2);
    await pickNote(22);
    await pickNote(22); // the same note again makes no entry
    await back();
    expect(shown()).toEqual([2, 21]);
    await back();
    expect(shown()).toEqual([1, 11]);
    window.history.forward();
    await settle();
    expect(shown()).toEqual([2, 21]);
    expect(window.location.search).toBe('?account=2&note=21');
  });

  it('does not show another note under the address of a deleted one', async () => {
    await open('/?account=2&note=21');
    await pickNote(22);
    delete notes[21];
    await back();
    expect(shown()).toEqual([2, undefined]);
  });

  it.each([['another note', '?account=2&note=22', 22], ['the account', '?account=2', undefined]])('shows the account when the address moves on to %s during the first load', async (_, address, note) => {
    delay = 40;
    window.history.pushState(null, '', '/?account=2&note=21');
    render(<BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Nav /><MainPage /></BrowserRouter>);
    await settle(10);
    act(() => { navigate(`/${address}`); });
    await settle(300);
    expect(shown()).toEqual([2, note]);
  });

  it('opens an existing note of another account together with its account', async () => {
    await open('/?account=1&note=11');
    act(() => { navigate('/?account=1&note=11&new=1'); });
    await settle();
    await act(async () => { await editor!.onOpenExistingNote(21); });
    await settle();
    expect(shown()).toEqual([2, 21]);
  });

  it('ignores the newest note of an account that was left meanwhile', async () => {
    await open('/?account=1&note=11');
    delay = 30;
    act(() => { layout.accountsSidebar.onAccountSelect(accounts[2]); });
    act(() => { layout.notesList.onNoteSelect(notes[22]); });
    await settle(150);
    expect(shown()).toEqual([2, 22]);
    act(() => { layout.accountsSidebar.onAccountSelect(accounts[1]); });
    window.history.back();
    await settle(150);
    expect(shown()).toEqual([2, 22]);
  });

  it('goes back from the newest note of the open account to the one before', async () => {
    await open('/?account=2&note=22');
    await pickAccount(2);
    expect(shown()).toEqual([2, 21]);
    await back();
    expect(shown()).toEqual([2, 22]);
  });

  it('makes no entry for the account that is already open', async () => {
    await open('/?account=1&note=11');
    await pickAccount(2);
    await pickAccount(2);
    await back();
    expect(shown()).toEqual([1, 11]);
  });

  it('keeps a new note with its account when Back shows another one', async () => {
    await open('/?account=1&note=11');
    await pickAccount(2);
    act(() => { layout.notesList.onNewNote(); });
    expect(editor).toMatchObject({ accountId: 2 });
    await back();
    expect(shown()).toEqual([1, 11]);
    expect(editor).toMatchObject({ accountId: 2 });
  });

  it('keeps what was picked while the first page still loaded', async () => {
    delay = 40;
    await open('/');
    act(() => { layout.accountsSidebar.onAccountSelect(accounts[2]); });
    act(() => { layout.notesList.onNoteSelect(notes[22]); });
    await settle(250);
    expect(shown()).toEqual([2, 22]);
  });

  it('ignores the late answer about an account that was left', async () => {
    await open('/?account=2&note=21');
    delay = 30;
    act(() => { layout.notesList.onNoteSelect(notes[22]); });
    await settle(40);
    act(() => { layout.accountsSidebar.onAccountSelect(accounts[1]); });
    await settle(200);
    expect(shown()).toEqual([1, 11]);
  });

  it('keeps the panes of the phone view', async () => {
    await open('/', true);
    await pickAccount(2);
    await pickNote(22);
    expect(layout.phone.pane).toBe('note');
    await back();
    expect(layout.phone.pane).toBe('notes');
    await back();
    expect(layout.phone.pane).toBe('accounts');
  });
});

describe('a note that moved', () => {
  it('shows the new account at once', async () => {
    await open('/?account=2&note=21');
    notes[21] = { ...notes[21], account_id: 3 };
    act(() => { layout.noteContent.onNoteUpdate?.(notes[21]); navigate('/?account=3&note=21'); });
    await settle();
    expect(shown()).toEqual([3, 21]);
    expect(window.location.search).toBe('?account=3&note=21');
  });

  it('opens an old link in the account it is in now', async () => {
    await open('/?account=1&note=21');
    expect(shown()).toEqual([2, 21]);
    expect(window.location.search).toBe('?account=2&note=21');
  });
});

describe('?new=1', () => {
  it('opens the editor for the account of the link, not for the one still shown', async () => {
    await open('/?account=1&note=11');
    delay = 20;
    act(() => { navigate('/?account=3&new=1&record=1'); });
    await settle(10);
    expect(editor).toBeNull();
    await settle(120);
    expect(editor).toMatchObject({ accountId: 3, startRecording: true });
    expect(window.location.search).toBe('?account=3');
  });

  it('waits until an account is chosen when there is no note yet', async () => {
    notes = {};
    await open('/?new=1');
    expect(editor).toBeNull();
    await pickAccount(3);
    expect(editor).toMatchObject({ accountId: 3 });
    expect(window.location.search).toBe('?account=3');
    act(() => { (editor as unknown as { onClose: () => void }).onClose(); });
    editor = null;
    await back();
    expect(editor).toBeNull(); // the address before the choice does not open it again
  });
});

describe('small navigation gaps (#270)', () => {
  it('keeps the open note when an archived one comes back with Undo', async () => {
    await open('/?account=2&note=21');
    await pickNote(22);
    act(() => { layout.noteContent.onNoteUpdate({ ...notes[21], title: 'back' } as Note); });
    await settle();
    expect(shown()).toEqual([2, 22]);
    act(() => { layout.noteContent.onNoteUpdate({ ...notes[22], title: 'new title' } as Note); });
    expect(layout.noteContent.note?.title).toBe('new title');
  });

  it('shows the account of the address when its note was deleted', async () => {
    await open('/?account=2&note=21');
    await pickAccount(1);
    delete notes[21];
    await back();
    expect(shown()).toEqual([2, undefined]);
    expect(window.location.search).toBe('?account=2');
  });

  it('takes a click on the highlighted account while Back still loads', async () => {
    await open('/?account=2&note=21');
    await pickAccount(1);
    delay = 60;
    window.history.back();
    await settle(20);
    expect(layout.accountsSidebar.selectedAccountId).toBe(1);
    act(() => { layout.accountsSidebar.onAccountSelect(accounts[1]); });
    await settle(300);
    expect(shown()).toEqual([1, 11]);
    expect(window.location.search).toBe('?account=1&note=11');
  });

  it('keeps the note behind the editor of a new one', async () => {
    await open('/?account=1&note=11');
    act(() => { navigate('/?account=1&new=1'); });
    await settle();
    expect(editor).toMatchObject({ accountId: 1 });
    expect(shown()).toEqual([1, 11]);
    expect(window.location.search).toBe('?account=1&note=11');
  });

  it('opens an existing note of another account on the phone', async () => {
    await open('/', true);
    await pickAccount(1);
    await pickNote(11);
    act(() => { layout.noteContent.onDuplicate(notes[11]); });
    await settle();
    await act(async () => { await editor!.onOpenExistingNote(21); });
    await settle();
    expect(shown()).toEqual([2, 21]);
    expect(layout.phone.pane).toBe('note');
    act(() => { layout.phone.goBack(); });
    await settle();
    expect(layout.phone.pane).toBe('notes');
  });
});
