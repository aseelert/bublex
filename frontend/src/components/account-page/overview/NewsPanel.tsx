import { Link } from 'react-router-dom';
import type { AccountNews } from '../../../services/api';
import { sourcesSettingsLink } from '../../../utils/settings/sourcesTabs';
import AiBubbles from '../../common/AiBubbles';
import NewsSwitchButton from '../../personal-sources/NewsSwitchButton';
import { plural } from '../../personal-sources/shared';
import NewsFootnote from './NewsFootnote';
import { NewsCards } from './NewsList';
import { headlineCount } from './useAccountNews';

function FeedsLink({ children }: { children: string }) {
  return <Link to={sourcesSettingsLink('news')} className="underline hover:text-primary">{children}</Link>;
}

/** The News tab of an account: its headlines, or exactly what is missing (the switch, a feed, or a headline). */
export default function NewsPanel({ accountName, news, busy }: { accountName: string; news: AccountNews | null; busy: boolean }) {
  if (!news) return null;
  const feeds = news.account_feeds ?? 0;
  const count = headlineCount(news);
  if (busy && count === 0) return <AiBubbles variant="field" label="Loading the news" />;
  if (!news.enabled) {
    return (
      <div className="flex flex-wrap items-center gap-3" data-testid="news-off">
        <p className="bx-empty-line">
          {feeds > 0
            ? `${plural(feeds, 'news feed')} ${feeds === 1 ? 'is' : 'are'} set up for this account, but News feeds for accounts is switched off, so nothing is downloaded.`
            : <>News feeds for accounts is switched off, and no feed is set up for this account yet. <FeedsLink>Add feeds in My sources</FeedsLink></>}
        </p>
        <NewsSwitchButton className="bx-showall-btn" />
      </div>
    );
  }
  return (
    <>
      {count > 0 ? (
        <NewsCards groups={[{ id: 'customer', label: accountName, items: news.customer ?? [] }, { id: 'partners', label: 'Vendor and partners', items: news.ibm_and_partners ?? [] }]} />
      ) : feeds === 0 ? (
        <p className="bx-empty-line">No news feed is set up for this account yet · <FeedsLink>Add feeds in My sources</FeedsLink></p>
      ) : (
        <p className="bx-empty-line">No matching headlines yet · <FeedsLink>Manage feeds in My sources</FeedsLink></p>
      )}
      {news.fetched_at && <NewsFootnote sources={news.sources} fetchedAt={news.fetched_at} errors={news.errors} />}
    </>
  );
}
