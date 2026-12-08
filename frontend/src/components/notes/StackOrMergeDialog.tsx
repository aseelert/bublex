import { GitMerge, Layers, X } from 'lucide-react';
import { useEscapeClose } from '../../hooks/useDialogClose';
import type { Note } from '../../types';

/**
 * Asked after a note card was dropped onto another one: stack it under that note (keeps both, reversible)
 * or merge the two (opens the merge preview, where the main note and the originals are chosen).
 */
export default function StackOrMergeDialog({
  dragged,
  target,
  stackBlocked,
  onStack,
  onMerge,
  onCancel,
}: {
  dragged: Note;
  target: Note;
  /** Why stacking is not possible (it would loop), or null. */
  stackBlocked: string | null;
  onStack: () => void;
  onMerge: () => void;
  onCancel: () => void;
}) {
  useEscapeClose(onCancel);
  return (
    <div role="presentation" className="modal-backdrop" onClick={onCancel}>
      <div className="modal-content max-w-lg nsdlg" role="dialog" aria-modal="true" aria-labelledby="nsdlg-title" onClick={e => e.stopPropagation()}>
        <div className="nsdlg-head">
          <h3 id="nsdlg-title">Put these notes together</h3>
          <button type="button" className="nsdlg-x" onClick={onCancel} aria-label="Cancel"><X /></button>
        </div>
        <p className="nsdlg-pair">
          <b title={dragged.title}>{dragged.title}</b>
          <span>onto</span>
          <b title={target.title}>{target.title}</b>
        </p>
        <div className="nsdlg-choices">
          <button type="button" className="nsdlg-choice is-primary" onClick={onStack} disabled={!!stackBlocked} autoFocus={!stackBlocked}>
            <Layers aria-hidden="true" />
            <span>
              <b>Stack it under this note</b>
              <small>{stackBlocked ?? `Both notes stay as they are. "${dragged.title}" sits under "${target.title}" in a framed stack. You can take it out again.`}</small>
            </span>
          </button>
          <button type="button" className="nsdlg-choice" onClick={onMerge} autoFocus={!!stackBlocked}>
            <GitMerge aria-hidden="true" />
            <span>
              <b>Merge into one note</b>
              <small>Shows the merged text first. You choose the main note, the title and what happens to the originals.</small>
            </span>
          </button>
        </div>
        <div className="nsdlg-foot">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
