import { NotebookText } from 'lucide-react';
import { useOptInFeature } from '../../hooks/useFeatureFlags';

/** The entry of the note menu. Not shown for a sensitive or archived note: those are never sent. */
export default function NotebookMenuItem({ hidden, onOpen }: { hidden: boolean; onOpen: () => void }) {
  if (!useOptInFeature('notebook_export') || hidden) return null;
  return (
    <button type="button" onClick={onOpen} className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2">
      <NotebookText className="w-4 h-4" />
      Send to NotebookLM
    </button>
  );
}
