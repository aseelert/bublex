import { Lock } from 'lucide-react';
import { useEnsurePersonalLoaded } from '../../hooks/useIncludePrivate';
import { useHasPersonalAccounts, useHidePersonalAccounts } from '../../utils/account/personalAccounts';

interface Props {
  value: boolean;
  onChange: (on: boolean) => void;
  className?: string;
  /** Shown as the tooltip. */
  title?: string;
}

/**
 * "Include private" switch for a cross-account view: the same toggle (lock, label, switch track) on every page. Shown only when at least one personal
 * account exists (and "Hide personal accounts" is off). The choice is kept per page by
 * `useIncludePrivate(pageKey)`.
 */
export default function IncludePrivateChip({ value, onChange, className = '', title }: Props) {
  useEnsurePersonalLoaded();
  const has = useHasPersonalAccounts();
  const hidden = useHidePersonalAccounts();
  if (!has || hidden) return null;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      className={`incl-private${value ? ' is-on' : ''} ${className}`}
      onClick={() => onChange(!value)}
      title={title ?? (value ? 'Personal accounts are included on this page' : 'Personal accounts are left out. Click to include them on this page.')}
    >
      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
      <span>Include private</span>
      <i className="incl-track" aria-hidden="true"><b /></i>
    </button>
  );
}

/** Small lock for personal account names. */
export function PersonalLock({ className = '' }: { className?: string }) {
  return <Lock className={`personal-lock ${className}`} aria-label="Personal account" role="img" />;
}
