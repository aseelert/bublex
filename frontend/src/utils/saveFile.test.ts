import { describe, expect, it, vi } from 'vitest';
import { pickSaveTarget, writeToTarget } from './saveFile';

describe('pickSaveTarget', () => {
  it('downloads when the browser has no save dialog', async () => {
    expect(await pickSaveTarget('a.pdf', 'PDF', 'application/pdf', '.pdf', {} as never)).toEqual({ kind: 'download' });
  });

  it('returns null when the user cancels', async () => {
    const win = { showSaveFilePicker: vi.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'AbortError' })) };
    expect(await pickSaveTarget('a.pdf', 'PDF', 'application/pdf', '.pdf', win as never)).toBeNull();
  });

  it('falls back to a download when the dialog is not allowed', async () => {
    const win = { showSaveFilePicker: vi.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'SecurityError' })) };
    expect(await pickSaveTarget('a.pdf', 'PDF', 'application/pdf', '.pdf', win as never)).toEqual({ kind: 'download' });
  });

  it('writes to the chosen file', async () => {
    const stream = { write: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined) };
    const handle = { createWritable: vi.fn().mockResolvedValue(stream) };
    const win = { showSaveFilePicker: vi.fn().mockResolvedValue(handle) };
    const target = await pickSaveTarget('Note.pdf', 'PDF', 'application/pdf', '.pdf', win as never);
    expect(win.showSaveFilePicker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: 'Note.pdf' }));
    const blob = new Blob(['x']);
    expect(await writeToTarget(target!, blob)).toBe(true);
    expect(stream.write).toHaveBeenCalledWith(blob);
    expect(stream.close).toHaveBeenCalled();
  });
});
