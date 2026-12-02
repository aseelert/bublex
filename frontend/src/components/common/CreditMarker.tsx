import { Link } from 'react-router-dom';
import { useVersionInfo } from '../../hooks/useVersionInfo';
import { showUpdateDot, versionLabel, versionTooltip } from '../../utils/updates/updateApply';

export const SLOGAN = 'Where notes become answers';

/**
 * "Made by Alexander Seelert" credit with the version.
 *  - `bar`:   Insights top bar, an avatar, the credit and the version as a soft pill.
 *  - `float`: Bubble, a small pill at the top right of the page that opens on hover (or focus) to show the slogan and the version.
 * The version links to Settings → Admin.
 */
export default function CreditMarker({ variant }: { variant: 'bar' | 'float' }) {
  const { version, update } = useVersionInfo();
  const dot = showUpdateDot(update?.status);
  const label = version ? versionLabel(version) : null;
  const versionLink = label && (
    <Link
      to="/settings?section=admin"
      className="credit-version"
      title={versionTooltip(version!, update?.checked_at, update?.status)}
      aria-label={`Version ${label}${dot ? ', update available' : ''}`}
    >
      {dot && <span className="credit-dot" />}
      {label}
    </Link>
  );

  if (variant === 'bar') {
    return (
      <div className="credit credit-bar">
        <span className="credit-avatar" aria-hidden="true">AS</span>
        <span className="credit-by">Made by Alexander Seelert</span>
        {versionLink}
      </div>
    );
  }
  return (
    <div className="credit credit-float" tabIndex={0} aria-label="Made by Alexander Seelert">
      <span className="credit-spark" aria-hidden="true">✦</span>
      <span className="credit-by">Made by Alexander Seelert</span>
      <span className="credit-more">
        <span className="credit-slogan">{SLOGAN}</span>
        {versionLink}
      </span>
    </div>
  );
}
