import { Link } from 'react-router-dom';
import { plural } from '../../personal-sources/shared';

/**
 * The line under an account's news: how many feeds, when they were fetched and a link to manage them. The feed
 * names are not listed here (an installation can have one feed per account); they live in Settings → My sources.
 */
export default function NewsFootnote({ sources, fetchedAt, errors }: { sources?: string[]; fetchedAt: string; errors?: { feed: string; error: string }[] }) {
  const failed = errors?.length ?? 0;
  return (
    <p className="mt-2 text-[11px] text-apple-gray-400" data-testid="news-footnote">
      News from {plural((sources ?? []).length, 'public feed')}, fetched {fetchedAt.slice(0, 16).replace('T', ' ')} UTC, matched on this computer.
      {failed > 0 && ` ${plural(failed, 'feed')} not reachable.`}{' '}
      <Link to="/settings?section=my-sources" className="underline hover:text-primary">Manage feeds in My sources</Link>
    </p>
  );
}
