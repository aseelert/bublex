import { Link } from 'react-router-dom';
import { SectionHeader } from './SectionHeader';
import { useVersionInfo } from '../../../hooks/useVersionInfo';
import { showUpdateDot, versionLabel, versionTooltip } from '../../../utils/updates/updateApply';
import { SLOGAN } from '../../common/CreditMarker';

/**
 * Settings > About: the running version and build (version, commit, branch) live here instead of
 * as a badge on every page. Updates and migrations stay in Admin.
 */
export function AboutSection() {
  const { version, update } = useVersionInfo();
  const dot = showUpdateDot(update?.status);
  return (
    <div className="space-y-6">
      <SectionHeader title="About" description={SLOGAN} />
      <div className="bg-surface rounded-xl border border-apple-gray-200 p-5 max-w-xl space-y-3" data-testid="about-build">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-sm text-apple-gray-500">Version</span>
          <b className="font-mono text-sm">{version ? versionLabel(version) : '…'}</b>
        </div>
        {version && (
          <pre className="text-xs text-apple-gray-600 whitespace-pre-wrap font-sans m-0">{versionTooltip(version, update?.checked_at, update?.status)}</pre>
        )}
        <p className="text-sm text-apple-gray-700 m-0">
          {dot ? 'A newer version is available. ' : ''}
          <Link to="/settings?section=admin" className="text-primary underline">Check for updates in Admin</Link>
        </p>
        <p className="text-xs text-apple-gray-500 m-0">Made by Alexander Seelert</p>
      </div>
    </div>
  );
}
