import { useState, type ReactNode } from 'react';
import { setFeatureFlag } from '../../../../services/api/admin.api';
import { useOptInFeature } from '../../../../hooks/useFeatureFlags';
import { getErrorMessage } from '../../../../utils/errorHandler';
import { showToast } from '../../../common/Toast';

export const inputClass = 'w-full h-10 px-3 text-sm border border-apple-gray-300 rounded-lg bg-surface text-apple-gray-900 focus:outline-none focus:ring-2 focus:ring-apple-blue-500';

interface Props {
  /** Anchor of the card for "Find a setting". */
  id: string;
  flag: string;
  title: string;
  icon: ReactNode;
  /** One or two sentences: what it does, and what leaves this computer. */
  text: string;
  children?: ReactNode;
}

/** One connected tool: its switch (the same as in Admin → Features) and, while it is on, its settings. */
export default function ConnectionCard({ id, flag, title, icon, text, children }: Props) {
  const on = useOptInFeature(flag);
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      await setFeatureFlag(flag, !on);
      window.dispatchEvent(new Event('feature-flags-changed'));
    } catch (e) {
      showToast(getErrorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 bz-card">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 id={id} className="text-base font-semibold text-apple-gray-900 mb-1 flex items-center gap-2 bz-h3">{icon}{title}</h3>
          <p className="text-sm text-apple-gray-600">{text}</p>
        </div>
        <button type="button" role="switch" aria-checked={on} aria-label={title} disabled={busy} onClick={toggle}
          className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-apple-blue-600' : 'bg-apple-gray-300'}`}>
          <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
        </button>
      </div>
      {on && children && <div className="mt-4">{children}</div>}
    </div>
  );
}
