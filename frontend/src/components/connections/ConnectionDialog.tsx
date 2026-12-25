import { useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';

export const fieldClass = 'h-10 px-3 rounded-lg border border-apple-gray-300 bg-surface text-sm text-apple-gray-900';

interface Props {
  title: string;
  hint?: string;
  icon: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

/** Shell of the dialogs of the connected tools: heading, close, scrolling body, buttons that stay in view. */
export default function ConnectionDialog({ title, hint, icon, onClose, children, footer }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useEscapeClose(onClose);
  useFocusTrap(box);
  return (
    <div role="presentation" className="modal-backdrop" onClick={onClose}>
      <div ref={box} className="modal-content alc" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="alc-head">
          <div>
            <h3 className="flex items-center gap-2">{icon}{title}</h3>
            {hint && <p>{hint}</p>}
          </div>
          <button type="button" className="alc-x" onClick={onClose} aria-label="Close"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex flex-col gap-4 overflow-y-auto min-h-0">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-3">{footer}</div>}
      </div>
    </div>
  );
}
