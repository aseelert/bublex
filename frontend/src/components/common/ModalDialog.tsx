import { X } from 'lucide-react';
import { useEscapeClose } from '../../hooks/useDialogClose';

interface ModalDialogProps {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Optional middle button (e.g. "Discard changes" between "Keep editing" and "Save and close"). */
  secondaryLabel?: string;
  onSecondary?: () => void;
  onConfirm: () => void;
  onCancel?: () => void;
}

function ModalDialog({
  title,
  message,
  confirmLabel = 'OK',
  cancelLabel,
  secondaryLabel,
  onSecondary,
  onConfirm,
  onCancel,
}: ModalDialogProps) {
  // Esc = the safe choice (cancel when there is one, otherwise just dismiss). Top-most dialog only.
  useEscapeClose(onCancel ?? onConfirm);
  return (
    <div className="modal-backdrop" onClick={onCancel ?? onConfirm}>
      <div className="modal-content max-w-lg" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 mb-4">
          <h3 className="text-xl font-semibold text-apple-gray-900">{title}</h3>
          <button
            onClick={onCancel ?? onConfirm}
            className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>
        <p className="text-apple-gray-700 mb-6 whitespace-pre-wrap">{message}</p>
        <div className="flex justify-end gap-3">
          {cancelLabel && onCancel && (
            <button className="btn btn-secondary" onClick={onCancel}>
              {cancelLabel}
            </button>
          )}
          {secondaryLabel && onSecondary && (
            <button className="btn btn-secondary" onClick={onSecondary}>
              {secondaryLabel}
            </button>
          )}
          <button className="btn btn-primary" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ModalDialog;
