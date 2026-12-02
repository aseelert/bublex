import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, BookOpen, ChevronDown, ChevronRight, Users } from 'lucide-react';
import type { Account } from '../../types';
import { getAccountWiki, type AccountWiki, type WikiPerson } from '../../services/api';
import EnhancedMarkdown from '../common/EnhancedMarkdown';
import { usePersonalSourcesEnabled } from '../personal-sources/usePersonalSourcesEnabled';
import { Card } from './ui';
import { wikiHref } from '../personal-sources/shared';

interface WikiCardProps {
  account: Account;
}

function PersonLine({ p }: { p: WikiPerson }) {
  return (
    <li className="flex items-baseline gap-2 text-sm">
      <span className={`font-medium ${p.customer_id ? 'text-apple-gray-900' : 'text-apple-gray-600'}`}>{p.name}</span>
      {(p.unit_title || p.org) && <span className="text-apple-gray-500 truncate">{p.unit_title || p.org}</span>}
      {!p.customer_id && <span className="text-xs text-apple-gray-400">not a contact yet</span>}
    </li>
  );
}

/** The account's page from the user's own markdown wiki, its people and the plays. Hidden while personal sources are off. */
export default function WikiCard({ account }: WikiCardProps) {
  const enabled = usePersonalSourcesEnabled();
  const [wiki, setWiki] = useState<AccountWiki | null>(null);
  const [failed, setFailed] = useState(false);
  const [showPage, setShowPage] = useState(false);
  const [openPlay, setOpenPlay] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setWiki(null);
    setFailed(false);
    getAccountWiki(account.id)
      .then((w) => { if (!cancelled) setWiki(w); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [enabled, account.id]);

  // Off, or no wiki page for this account: no card, so accounts without a page stay uncluttered.
  // A failed request is different: the card stays and says so.
  if (!enabled || (wiki && !wiki.found)) return null;
  const people = wiki?.people ?? [];
  const plays = wiki?.plays ?? [];

  return (
    <Card
      id="wiki"
      title="Wiki"
      icon={<BookOpen className="w-5 h-5" />}
      count={wiki?.found ? people.length : undefined}
      action={wiki?.found && wiki.slug ? (
        <Link to={wikiHref(wiki.slug)} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
          Open in wiki <ArrowUpRight className="w-4 h-4" />
        </Link>
      ) : undefined}
    >
      {!wiki && !failed && <p className="text-sm text-apple-gray-500" role="status" aria-live="polite">Loading…</p>}
      {failed && <p className="text-sm text-error" role="alert">Could not read the wiki.</p>}
      {wiki?.found && (
        <div className="space-y-4">
          <button type="button" className="flex items-center gap-1.5 text-sm font-medium text-apple-gray-900" onClick={() => setShowPage(!showPage)}
            aria-expanded={showPage} aria-controls="wiki-card-page">
            {showPage ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />} {wiki.title}
          </button>
          {showPage && <div id="wiki-card-page" className="text-sm border-l-2 border-apple-gray-100 pl-4"><EnhancedMarkdown content={wiki.markdown ?? ''} /></div>}

          {people.length > 0 && (
            <div>
              <h3 className="text-xs uppercase tracking-wide text-apple-gray-500 mb-2 flex items-center gap-1.5"><Users className="w-3.5 h-3.5" /> People in the wiki</h3>
              <ul className="space-y-1">{people.map((p) => <PersonLine key={p.name} p={p} />)}</ul>
            </div>
          )}

          {plays.length > 0 && (
            <div>
              <details>
              <summary className="cursor-pointer text-xs uppercase tracking-wide text-apple-gray-500 hover:text-primary">Plays · {plays.length} buying groups</summary>
              <div className="mt-2 space-y-1.5">
                {plays.map((g, i) => (
                  <div key={`${g.play}-${g.label}`} className="rounded-lg border border-apple-gray-100">
                    <button type="button" className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm" onClick={() => setOpenPlay(openPlay === i ? null : i)}
                      aria-expanded={openPlay === i} aria-controls={`wiki-card-play-${i}`}>
                      {openPlay === i ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      <span className="text-apple-gray-500">{g.play}</span>
                      <span className="font-medium text-apple-gray-900">{g.label}</span>
                      <span className="ml-auto text-xs text-apple-gray-500">{g.people.length}</span>
                    </button>
                    {openPlay === i && (
                      <div id={`wiki-card-play-${i}`} className="px-3 pb-3 space-y-2">
                        {g.why && <p className="text-sm text-apple-gray-600">{g.why}</p>}
                        <ul className="space-y-1">{g.people.map((p) => <PersonLine key={p.name} p={p} />)}</ul>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              </details>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
