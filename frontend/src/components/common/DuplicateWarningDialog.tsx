import { useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { DuplicateKind, DuplicateMatch } from '../../services/api/duplicates.api';
import { createAnywayLabel, duplicateTitle, matchDetail, matchLabel, useExistingLabel } from '../../utils/duplicates/duplicateWarning';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';

interface DuplicateWarningDialogProps {
  kind: DuplicateKind;
  matches: DuplicateMatch[];
  /** Called with the match the user picked ("Open existing" / "Use existing"). Omit to hide the buttons. */
  onUseExisting?: (match: DuplicateMatch) => void;
  onCreateAnyway: () => void;
  onCancel: () => void;
}

/** Warning shown before something is created that already seems to exist. Nothing is blocked. */
function DuplicateWarningDialog({ kind, matches, onUseExisting, onCreateAnyway, onCancel }: DuplicateWarningDialogProps) {
  useEscapeClose(onCancel);
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box);
  return (
    <div role="presentation" className="modal-backdrop" style={{ zIndex: 260 }} onClick={onCancel}>
      <div ref={box} className="modal-content max-w-lg" role="alertdialog" aria-modal="true" aria-label="Possible duplicate" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3 mb-3">
          <AlertTriangle className="w-5 h-5 text-amber-500 mt-0.5 shrink-0" />
          <h3 className="text-lg font-semibold text-apple-gray-900">{duplicateTitle(kind, matches.length)}</h3>
        </div>
        <ul className="mb-5 divide-y divide-apple-gray-100 border border-apple-gray-200 rounded-lg">
          {matches.map((match) => (
            <li key={`${kind}-${match.id}`} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-medium text-apple-gray-900 truncate">
                  {matchLabel(match)}
                  {match.is_sensitive && <span className="ml-2 text-[10px] uppercase text-apple-gray-500">sensitive</span>}
                </div>
                <div className="text-xs text-apple-gray-500 truncate">{matchDetail(match)}</div>
              </div>
              {kind === 'opportunity' && match.link ? (
                <a href={match.link} target="_blank" rel="noreferrer" className="btn btn-secondary text-xs whitespace-nowrap">
                  {useExistingLabel(kind)}
                </a>
              ) : (
                onUseExisting && (
                  <button type="button" className="btn btn-secondary text-xs whitespace-nowrap" onClick={() => onUseExisting(match)}>
                    {useExistingLabel(kind)}
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-3">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={onCreateAnyway}>{createAnywayLabel(kind)}</button>
        </div>
      </div>
    </div>
  );
}

export default DuplicateWarningDialog;
