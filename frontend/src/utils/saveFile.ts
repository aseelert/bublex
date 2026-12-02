/**
 * Save a file where the user chooses.
 *
 * In Chrome and Edge the system "Save as" dialog opens (File System Access API). Open it straight from the click,
 * before any other await, because the browser only allows it during a user gesture. Other browsers (Safari,
 * Firefox) fall back to a normal download; the Mac app window shows its own save panel for downloads.
 */

export interface SaveHandle {
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
}

type PickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName?: string;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<SaveHandle>;
};

/** What to do with the file: write to a chosen handle, or download it the normal way. */
export type SaveTarget = { kind: 'handle'; handle: SaveHandle } | { kind: 'download' };

/**
 * Ask where to save. Returns null when the user cancelled the dialog.
 * `description`, `mime` and `extension` describe the file type shown in the dialog.
 */
export async function pickSaveTarget(
  suggestedName: string,
  description: string,
  mime: string,
  extension: string,
  win: PickerWindow = window as PickerWindow,
): Promise<SaveTarget | null> {
  if (typeof win.showSaveFilePicker !== 'function') return { kind: 'download' };
  try {
    const handle = await win.showSaveFilePicker({
      suggestedName,
      types: [{ description, accept: { [mime]: [extension] } }],
    });
    return { kind: 'handle', handle };
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') return null;
    // Not allowed here (no user gesture, iframe, policy): fall back to a download.
    return { kind: 'download' };
  }
}

/** Write the blob to the chosen file. Returns false when the caller should download it instead. */
export async function writeToTarget(target: SaveTarget, blob: Blob): Promise<boolean> {
  if (target.kind !== 'handle') return false;
  const stream = await target.handle.createWritable();
  await stream.write(blob);
  await stream.close();
  return true;
}
