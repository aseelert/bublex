import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { wikiHref } from '../../personal-sources/shared';

/** A titled column of the overview card. */
export function Block({ icon, title, children, className = '' }: { icon: ReactNode; title: string; children: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <h3 className="text-xs uppercase tracking-wide text-apple-gray-500 mb-2 flex items-center gap-1.5">{icon} {title}</h3>
      {children}
    </div>
  );
}

/** The wiki pages the local model was given for an answer or a playbook. */
export function WikiUsed({ pages, chips }: { pages?: { slug: string; title: string }[]; chips?: boolean }) {
  if (!pages?.length) return null;
  if (chips) {
    return (
      <div className="bx-src-chips">
        <span className="bx-src-label">From your wiki</span>
        {pages.map((w) => <Link key={w.slug} to={wikiHref(w.slug)} className="bx-src-chip">{w.title}</Link>)}
      </div>
    );
  }
  return (
    <div className="text-xs text-apple-gray-500">
      From your wiki:{' '}
      {pages.map((w, i) => (
        <span key={w.slug}>{i > 0 && ' · '}<Link to={wikiHref(w.slug)} className="text-primary hover:underline">{w.title}</Link></span>
      ))}
    </div>
  );
}
