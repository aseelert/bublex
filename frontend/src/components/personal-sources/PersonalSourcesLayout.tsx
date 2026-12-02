import type { ReactNode } from 'react';
import TopNav from '../common/TopNav';

/** Page chrome of the personal sources pages: the app's top bar without account filters, then the page. */
export default function PersonalSourcesLayout({ children }: { children: ReactNode }) {
  return (
    <div className="bx-psrc h-screen flex flex-col bg-apple-gray-50">
      <TopNav
        currentFilters={{ accountCount: 0, filteredAccountCount: 0 }}
        filters={{ personIds: [], search: '', onlyWithNotes: false, maskNames: false }}
        onFiltersChange={() => {}}
      />
      {children}
    </div>
  );
}
