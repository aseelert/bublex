/**
 * Search page: the pages of the user's wiki (My sources) that match the search, above the notes. Shown only
 * while Personal sources is switched on and a wiki folder is chosen; a click opens the page in the Wiki.
 * The wiki is searched by words and by meaning, like the notes.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, BookOpen, ChevronDown, ChevronRight, FileText, Lock, Sparkles } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { searchWiki, type WikiSearchHit } from '../../services/api/personal-sources.api';
import { searchTextHtml } from '../../utils/search/searchHighlight';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import { pagesLabel, wikiMatchLabel, wikiTerms, WIKI_HITS_SHOWN } from '../../utils/search/wikiHits';
import { getBool, setString } from '../../utils/storage';

let wikiKnown = false; // a search found a wiki in this window: show the bubbles while the next one runs

interface Props {
  /** The submitted search text ('' = nothing to search). */
  query: string;
  /** Changes with every submitted search, also when the text stayed the same. */
  run: number;
  accountIds: number[];
  includePrivate: boolean;
  maskAccountNames: boolean;
  personalAccountIds: Set<number>;
}

export default function WikiSearchHits({ query, run, accountIds, includePrivate, maskAccountNames, personalAccountIds }: Props) {
  const navigate = useNavigate();
  const enabled = useFeatureFlags()('personal_sources');
  const [hits, setHits] = useState<WikiSearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [folded, setFolded] = useState(() => getBool('searchWikiFolded', false, '1'));
  const seq = useRef(0);
  const accounts = accountIds.join(',');

  useEffect(() => {
    const mine = ++seq.current;
    setShowAll(false);
    if (!enabled || !query.trim()) {
      setHits([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    searchWiki({ q: query.trim(), account_ids: accounts || undefined, include_private: includePrivate || undefined, limit: 12 })
      .then((res) => {
        if (mine !== seq.current) return;
        wikiKnown = wikiKnown || res.found;
        setHits(res.found ? res.pages : []);
      })
      .catch(() => { if (mine === seq.current) setHits([]); }) // switched off, or no wiki: nothing to show
      .finally(() => { if (mine === seq.current) setLoading(false); });
  }, [enabled, query, run, accounts, includePrivate]);

  const toggle = () => {
    setFolded((was) => {
      setString('searchWikiFolded', was ? '0' : '1');
      return !was;
    });
  };

  if (!enabled || !query.trim()) return null;
  if (loading && hits.length === 0) {
    return wikiKnown ? <div className="sv-wiki sv-wiki-wait" aria-busy="true"><AiBubbles variant="field" label="Searching the wiki" /></div> : null;
  }
  if (hits.length === 0) return null;

  const terms = wikiTerms(query);
  const shown = showAll ? hits : hits.slice(0, WIKI_HITS_SHOWN);
  return (
    <section className="sv-wiki bg-surface rounded-xl border border-apple-gray-200 mb-4" aria-label="Wiki pages" data-testid="search-wiki">
      <button type="button" className="sv-wiki-head w-full flex items-center gap-2 px-4 py-3 text-left" onClick={toggle} aria-expanded={!folded}>
        {folded ? <ChevronRight className="w-4 h-4 text-apple-gray-400" /> : <ChevronDown className="w-4 h-4 text-apple-gray-400" />}
        <BookOpen className="w-4 h-4 text-primary" />
        <span className="text-sm font-semibold text-apple-gray-900">From your wiki</span>
        <span className="sv-wiki-count text-xs text-apple-gray-500">{pagesLabel(hits.length)}</span>
      </button>
      {!folded && (
        <div className="sv-wiki-list">
          {shown.map((hit) => {
            const badge = wikiMatchLabel(hit);
            const personal = hit.account_id != null && personalAccountIds.has(hit.account_id);
            return (
              <button
                key={hit.slug}
                type="button"
                className="sv-wiki-row group w-full text-left px-4 py-3 border-t border-apple-gray-100 hover:bg-apple-gray-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary/40"
                onClick={() => navigate(hit.url)}
              >
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-[14px] font-semibold text-apple-gray-900 group-hover:text-primary line-clamp-1" dangerouslySetInnerHTML={{ __html: searchTextHtml(hit.title, terms) }} />
                  <ArrowRight className="w-4 h-4 text-apple-gray-300 group-hover:text-primary flex-shrink-0 mt-0.5" />
                </div>
                <div className="sv-meta flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5 text-xs text-apple-gray-500">
                  {hit.type && <span className="sv-type">{hit.type}</span>}
                  {hit.account ? (
                    <span className={`sv-acct ${ACCOUNT_NAME_CLASS} ${maskAccountNames ? 'blur-sm select-none' : ''}`}>{maskAccountNames ? '••••••••' : hit.account}</span>
                  ) : (
                    hit.every_account && <span className="sv-wiki-general" title="A page about no single account">General</span>
                  )}
                  {personal && <span className="sv-flag sv-private inline-flex items-center gap-1" title="A page of a personal account"><Lock className="w-3 h-3" />Private</span>}
                  <span className="sv-wiki-path truncate max-w-[40%]" title={hit.path}>{hit.path}</span>
                  {badge && (
                    <span className={`sv-match sv-match-${badge.tone}`} title={badge.title}>
                      {badge.tone === 'keyword' ? <FileText className="w-3 h-3" /> : <Sparkles className="w-3 h-3" />}
                      {badge.text}
                    </span>
                  )}
                </div>
                {hit.snippet && (
                  <div className="sv-snippet text-[13px] text-apple-gray-600 mt-1.5 line-clamp-2 leading-relaxed" dangerouslySetInnerHTML={{ __html: searchTextHtml(hit.snippet, terms) }} />
                )}
              </button>
            );
          })}
          {hits.length > WIKI_HITS_SHOWN && (
            <button type="button" className="sv-wiki-more w-full px-4 py-2.5 border-t border-apple-gray-100 text-xs font-medium text-primary hover:bg-primary-light text-left" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show fewer' : `Show all ${pagesLabel(hits.length)}`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
