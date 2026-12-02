/**
 * Breadcrumbs Component
 * =====================
 * 
 * Navigation breadcrumbs showing current location hierarchy.
 * 
 * Features:
 *   - Shows navigation path (Home > Account > Note)
 *   - Clickable segments for navigation
 *   - Truncates long names
 *   - Responsive design
 * 
 * Usage:
 *   <Breadcrumbs items={[
 *     { label: 'Accounts', onClick: () => navigate('/') },
 *     { label: 'Acme Corp', onClick: () => navigate('/account/1') },
 *     { label: 'Meeting Notes' }
 *   ]} />
 */

import { ChevronRight, Home } from 'lucide-react';

interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
  icon?: React.ReactNode;
}

interface BreadcrumbsProps {
  items: BreadcrumbItem[];
  maxLength?: number;
}

function Breadcrumbs({ items, maxLength = 30 }: BreadcrumbsProps) {
  const truncate = (text: string, max: number) => {
    if (text.length <= max) return text;
    return text.substring(0, max) + '...';
  };

  if (items.length === 0) return null;

  return (
    <nav className="flex items-center space-x-2 text-sm text-gray-600">
      {/* Home icon */}
      <button
        onClick={items[0]?.onClick}
        className="p-1 hover:bg-gray-100 rounded transition-colors"
        title="Home"
      >
        <Home className="w-4 h-4" />
      </button>

      {items.map((item, index) => (
        <div key={index} className="flex items-center space-x-2">
          <ChevronRight className="w-4 h-4 text-gray-400" />
          
          {item.onClick ? (
            <button
              onClick={item.onClick}
              className="hover:text-info hover:underline transition-colors flex items-center gap-1"
              title={item.label}
            >
              {item.icon}
              <span>{truncate(item.label, maxLength)}</span>
            </button>
          ) : (
            <span className="text-gray-900 font-medium flex items-center gap-1" title={item.label}>
              {item.icon}
              <span>{truncate(item.label, maxLength)}</span>
            </span>
          )}
        </div>
      ))}
    </nav>
  );
}

export default Breadcrumbs;