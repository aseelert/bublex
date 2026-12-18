import { Link } from 'react-router-dom';
import { sourcesSettingsLink } from '../../../utils/settings/sourcesTabs';

const TEXT: Record<string, string> = {
  wiki: 'no wiki folder',
  wiki_page: 'no wiki page for this account',
  org_chart: 'no org chart',
  contacts: 'no contacts on this account (plays cannot fill their roles)',
  job_titles: 'no job titles on the contacts (plays cannot fill their roles)',
};

/** One line that says what is not set up for this account, so an empty block is explained, with the way to fix it. */
export default function MissingSources({ missing }: { missing?: string[] }) {
  const items = (missing ?? []).filter((m) => TEXT[m]);
  if (items.length === 0) return null;
  const sources = items.some((m) => m === 'wiki' || m === 'wiki_page' || m === 'org_chart');
  return (
    <p className="text-xs text-apple-gray-500" role="note">
      Not set up yet: {items.map((m) => TEXT[m]).join(' · ')}.
      {sources && <> <Link to={sourcesSettingsLink('wiki')} className="text-primary hover:underline">Settings → My sources</Link></>}
    </p>
  );
}
