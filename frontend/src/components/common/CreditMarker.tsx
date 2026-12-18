import { Link } from 'react-router-dom';
import { useVersionInfo } from '../../hooks/useVersionInfo';
import { DOCS_URL, GITHUB_URL } from '../../utils/projectLinks';
import { showUpdateDot, versionLabel, versionTooltip } from '../../utils/updates/updateApply';

export const SLOGAN = 'Where notes become answers';

/**
 * "Made by Alexander Seelert" credit with the version: a small pill at the top right of the page that opens on
 * hover (or focus) to show the slogan and the version.
 * The build links to Settings → About.
 */
export default function CreditMarker() {
  const { version, update } = useVersionInfo();
  const dot = showUpdateDot(update?.status);
  const label = version ? versionLabel(version) : null;
  // The build hash is not shown on every page; it lives in Settings > About. Only a pending update shows a dot.
  const versionLink = dot && label && (
    <Link
      to="/settings?section=about"
      className="credit-version"
      title={versionTooltip(version!, update?.checked_at, update?.status)}
      aria-label={`Update available, ${label}`}
    >
      <span className="credit-dot" />
      Update
    </Link>
  );

  return (
    <div className="credit credit-float" tabIndex={0} aria-label="Made by Alexander Seelert">
      <span className="credit-spark" aria-hidden="true">✦</span>
      <span className="credit-by">Made by Alexander Seelert</span>
      <span className="credit-more">
        <span className="credit-slogan">{SLOGAN}</span>
        {label && <Link to="/settings?section=about" className="credit-build" title={version ? versionTooltip(version, update?.checked_at, update?.status) : undefined}>Build {label}</Link>}
        <a className="credit-link" href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
        <a className="credit-link" href={DOCS_URL} target="_blank" rel="noopener noreferrer">Docs</a>
        {versionLink}
      </span>
    </div>
  );
}
