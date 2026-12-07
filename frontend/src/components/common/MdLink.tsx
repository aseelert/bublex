import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** True for addresses inside the app ("/notes/144", "/accounts/1"), not "//host", "http:" or "mailto:". */
export function isInternalHref(href?: string): boolean {
  return !!href && href.startsWith('/') && !href.startsWith('//');
}

interface MdLinkProps {
  href?: string;
  children?: ReactNode;
  className?: string;
}

/**
 * A link inside rendered note text. Links to the app itself (the note links Bublex writes,
 * "/notes/144") navigate in the same window through the router; every other link opens in a new tab.
 */
export default function MdLink({ href, children, className }: MdLinkProps) {
  if (isInternalHref(href)) {
    return <Link to={href as string} className={className} onClick={(e) => e.stopPropagation()}>{children}</Link>;
  }
  return <a href={href} target="_blank" rel="noopener noreferrer" className={className}>{children}</a>;
}
