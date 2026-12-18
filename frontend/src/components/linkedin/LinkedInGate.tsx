import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Linkedin } from 'lucide-react';
import { getFeatureFlags } from '../../services/api/admin.api';
import AiBubbles from '../common/AiBubbles';
import TopNav from '../common/TopNav';
import { featuresLink } from '../../utils/settings/featuresLink';

export const LINKEDIN_FLAG = 'linkedin_outreach';

// One request for every gate on the page; Settings fires 'feature-flags-changed' after a toggle.
let pending: Promise<boolean> | null = null;

function loadLinkedInEnabled(): Promise<boolean> {
  pending ??= getFeatureFlags()
    .then((flags) => flags.find((f) => f.key === LINKEDIN_FLAG)?.enabled ?? true)
    .catch(() => {
      pending = null; // retried by the next caller
      return true; // like useFeatureFlags: a failed request never hides a feature; the page shows its own errors
    });
  return pending;
}

export function resetLinkedInEnabled(): void {
  pending = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('feature-flags-changed', resetLinkedInEnabled);
}

/** Is the feature flag linkedin_outreach on? null while the flags load (nothing is shown for either state then). */
export function useLinkedInEnabled(): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void loadLinkedInEnabled().then((on) => {
        if (!cancelled) setEnabled(on);
      });
    };
    load();
    // Registered after the module listener above, so the cache is already cleared when this runs.
    window.addEventListener('feature-flags-changed', load);
    return () => {
      cancelled = true;
      window.removeEventListener('feature-flags-changed', load);
    };
  }, []);
  return enabled;
}

function Notice() {
  return (
    <div className="max-w-xl mx-auto mt-16 p-8 text-center rounded-xl border border-apple-gray-200 bg-surface" data-testid="linkedin-off">
      <span className="inline-grid place-items-center w-12 h-12 rounded-full bg-apple-gray-100 text-apple-gray-600 mb-2" aria-hidden="true"><Linkedin className="w-6 h-6" /></span>
      <h2 className="text-base font-semibold text-apple-gray-900 mb-1">LinkedIn outreach is switched off</h2>
      <p className="text-sm text-apple-gray-600 mb-4">
        Your contacts and messages are kept. Switch <b>LinkedIn outreach</b> on again in Settings → Admin → Features.
      </p>
      <Link to={featuresLink(LINKEDIN_FLAG)} className="inline-block px-3 py-1.5 rounded-lg bg-apple-blue-600 text-white text-sm">Open Settings</Link>
    </div>
  );
}

/**
 * Shows its children only while LinkedIn outreach is on. Off: a notice with a link to the switch, and the children are
 * never mounted, so no /api/linkedin request is made. Loading: the bubbles, never the page or the notice by mistake.
 * `page` adds the top navigation around the notice (for a whole route; Settings has its own).
 */
export default function LinkedInGate({ children, page = false }: { children: ReactNode; page?: boolean }) {
  const enabled = useLinkedInEnabled();
  if (enabled) return <>{children}</>;
  const body = enabled === null ? <AiBubbles variant="field" label="Loading…" /> : <Notice />;
  if (!page) return body;
  return (
    <div className="min-h-screen">
      <TopNav />
      {body}
    </div>
  );
}
