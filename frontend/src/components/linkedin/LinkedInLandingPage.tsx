/**
 * LinkedInLandingPage
 * ===================
 *
 * Entry point behind the "LinkedIn" link in the top navigation: pick an
 * account and continue to its LinkedIn outreach page.
 *
 * URL: /linkedin
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Linkedin, Search, ChevronRight } from 'lucide-react';
import { getAccounts } from '../../services/api';
import type { Account } from '../../types';
import { getAccountBrand } from '../../utils/account';
import TopNav from '../common/TopNav';
import { useLayoutContext } from '../../contexts/LayoutContext';
import LinkedInLandingBubble from './LinkedInLandingBubble';

function LinkedInLandingClassic() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    getAccounts()
      .then((list) => { if (!cancelled) setAccounts(list); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load accounts'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...accounts]
      .filter((a) => !q || a.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [accounts, query]);

  return (
    <div className="bx-psrc h-screen flex flex-col bg-apple-gray-50">
      <TopNav />
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-2xl mx-auto px-6 py-8">
          <div className="flex items-center gap-3 mb-1">
            <Linkedin className="w-6 h-6 text-apple-blue-500" />
            <h1 className="text-xl font-semibold text-apple-gray-900">LinkedIn outreach</h1>
          </div>
          <p className="text-sm text-apple-gray-500 mb-6">
            Choose an account to draft outreach messages and track your LinkedIn contacts.
          </p>

          <div className="relative mb-4">
            <Search className="w-4 h-4 text-apple-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search accounts"
              aria-label="Search accounts"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-apple-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500/30"
            />
          </div>

          {loading && <p className="text-sm text-apple-gray-500">Loading accounts…</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}
          {!loading && !error && filtered.length === 0 && (
            <p className="text-sm text-apple-gray-500">No accounts found.</p>
          )}

          <ul className="space-y-2">
            {filtered.map((account) => {
              const brand = getAccountBrand(account);
              return (
                <li key={account.id}>
                  <Link
                    to={`/accounts/${account.id}/linkedin`}
                    className="flex items-center gap-3 p-3 bg-white border border-apple-gray-200 rounded-lg hover:border-apple-blue-500/50 transition-colors"
                  >
                    <div className="p-2 rounded-lg" style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined }}>
                      <brand.Icon className={`w-5 h-5 ${brand.text}`} style={{ color: brand.iconColor || brand.bgColor || undefined }} />
                    </div>
                    <span className="flex-1 text-sm font-medium text-apple-gray-900">{account.name}</span>
                    <ChevronRight className="w-4 h-4 text-apple-gray-400" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

export default function LinkedInLandingPage() {
  const bubble = useLayoutContext().layout === 'bubble';
  return bubble ? <LinkedInLandingBubble /> : <LinkedInLandingClassic />;
}
