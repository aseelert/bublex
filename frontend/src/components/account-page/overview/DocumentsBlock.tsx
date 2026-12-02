import { FileText } from 'lucide-react';
import type { AccountOverview } from '../../../services/api';

/** Latest files from the user's document folders for the account; nothing when there are none. */
export default function DocumentsBlock({ documents }: { documents?: AccountOverview['documents'] }) {
  if (!documents || documents.count <= 0) return null;
  return (
    <div className="mt-4">
      <div className="text-xs text-apple-gray-500 mb-1 flex items-center gap-1"><FileText className="w-3.5 h-3.5" aria-hidden="true" /> From your documents · {documents.count}</div>
      <ul className="space-y-1 text-sm">
        {documents.latest.slice(0, 5).map((d) => (
          <li key={`${d.folder ?? ''}|${d.title}`} className="flex gap-2">
            <span className="shrink-0 tabular-nums text-apple-gray-500">{d.modified?.slice(0, 10) ?? '—'}</span>
            <span className="text-apple-gray-800 line-clamp-1" title={d.folder ? `${d.folder} · ${d.title}` : d.title}>{d.title}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
