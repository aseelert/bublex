import { useRef, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Building2, FileText, ListChecks, PenLine, Target, User } from 'lucide-react';
import EnhancedMarkdown from '../common/EnhancedMarkdown';
import type { WikiPage } from '../../services/api';
import { plural, wikiHref } from './shared';
import { KIND_LABEL, TOC_MIN, classifyPage, extractToc, parseChecklist, parsePlay, stripLeadingTitle, type WikiKind } from './wikiIndex';

export const KIND_ICON: Record<WikiKind, typeof FileText> = {
  account: Building2, person: User, play: Target, actions: ListChecks, other: FileText,
};

const singular: Record<WikiKind, string> = { account: 'Account', person: 'Person', play: 'Play', actions: 'Next actions', other: 'Page' };

/** The reader card of the Bubble wiki: header, table of contents, the page in note typography, pages that mention it. */
export default function WikiReader({ page, onContentClick }: { page: WikiPage; onContentClick: (e: MouseEvent<HTMLDivElement>) => void }) {
  const body = useRef<HTMLDivElement>(null);
  const kind = classifyPage(page);
  const markdown = stripLeadingTitle(page.markdown, page.title);
  const toc = extractToc(markdown);
  const play = kind === 'play' ? parsePlay(page.markdown) : null;
  const actions = kind === 'actions' ? parseChecklist(page.markdown) : null;

  const jump = (text: string) => {
    const hs = Array.from(body.current?.querySelectorAll('h1,h2,h3,h4') ?? []);
    hs.find((h) => (h.textContent ?? '').replace(/[*_`]/g, '').trim() === text)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <article className="bx-wiki-reader" aria-label={page.title}>
      <header className="bx-wiki-head">
        <div className="bx-wiki-meta">
          <span className={`bx-wiki-pill k-${kind}`}>{singular[kind]}</span>
          {page.type && page.type.toLowerCase() !== kind && <span className="bx-wiki-pill k-other">{page.type}</span>}
          <span className="bx-wiki-path" title={page.path ?? page.slug}>{page.path ?? page.slug}</span>
        </div>
        <h1>{page.title}</h1>
        {page.account_id && (
          <Link to={`/accounts/${page.account_id}`} className="bx-wiki-acct">
            <Building2 className="w-4 h-4" /> Open account <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        )}
        {page.obsidian_url && (
          <a href={page.obsidian_url} className="bx-wiki-acct bx-wiki-open" title="Open this page in Obsidian to edit it. Bublex itself only reads the file.">
            <PenLine className="w-4 h-4" /> Open in Obsidian <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        )}
        {page.obsidian_url && page.obsidian_vault_known === false && (
          <p className="bx-wiki-hint" role="note">
            Obsidian does not know this vault yet, so it would answer &ldquo;Vault not found&rdquo;. Open the folder that holds
            {' '}<code>.obsidian</code> once in Obsidian with <b>Open folder as vault</b>; then this button opens the page.
          </p>
        )}
      </header>

      {toc.length >= TOC_MIN && (
        <nav className="bx-wiki-toc" aria-label="On this page">
          <span>On this page</span>
          {toc.map((t, i) => (
            <button key={`${t.text}-${i}`} type="button" onClick={() => jump(t.text)} className={`l${t.level}`}>{t.text}</button>
          ))}
        </nav>
      )}

      {play && play.groups.length > 0 && (
        <section className="bx-wiki-play" aria-label="Play">
          {play.intro && <p className="bx-wiki-play-intro">{play.intro}</p>}
          <div className="bx-wiki-play-grid">
            {play.groups.map((g) => (
              <div key={g.title} className="bx-wiki-play-card">
                <h3>{g.title}</h3>
                {g.people.length > 0 && (
                  <div className="bx-wiki-people" aria-label={plural(g.people.length, 'person', 'people')}>
                    {g.people.map((n) => <span key={n} className="bx-wiki-person"><User className="w-3 h-3" />{n}</span>)}
                  </div>
                )}
                {g.notes.map((n) => <p key={n} className="bx-wiki-note">{n}</p>)}
                {g.actions.length > 0 && (
                  <ul className="bx-wiki-checks">
                    {g.actions.map((a) => <li key={a}><span aria-hidden="true" /><b>Action:</b> {a}</li>)}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {actions && actions.length > 0 && (
        <ul className="bx-wiki-checks bx-wiki-actions" aria-label="Next actions">
          {actions.map((a, i) => <li key={`${i}-${a}`}><span aria-hidden="true" />{a}</li>)}
        </ul>
      )}

      {!(play && play.groups.length > 0) && !(actions && actions.length > 0) && (
        <div ref={body} className="bx-wiki-prose" onClick={onContentClick}>
          <EnhancedMarkdown content={markdown} />
        </div>
      )}
      {((play && play.groups.length > 0) || (actions && actions.length > 0)) && (
        <details className="bx-wiki-source">
          <summary>Show the full page</summary>
          <div ref={body} className="bx-wiki-prose" onClick={onContentClick}>
            <EnhancedMarkdown content={markdown} />
          </div>
        </details>
      )}

      {page.backlinks.length > 0 && (
        <section className="bx-wiki-back" aria-label="Mentioned in">
          <h2>Mentioned in <span>{page.backlinks.length}</span></h2>
          <div>
            {page.backlinks.map((b) => {
              const Icon = KIND_ICON[classifyPage(b)];
              return (
                <Link key={b.slug} to={wikiHref(b.slug)} className="bx-wiki-chip" title={KIND_LABEL[classifyPage(b)]}>
                  <Icon className="w-3.5 h-3.5" />{b.title}
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </article>
  );
}
