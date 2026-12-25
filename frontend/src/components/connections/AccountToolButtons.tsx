import { useState } from 'react';
import { NotebookText, Presentation } from 'lucide-react';
import type { Account } from '../../types';
import { useOptInFeature } from '../../hooks/useFeatureFlags';
import NotebookDialog from './NotebookDialog';
import ReviewDeckDialog from './ReviewDeckDialog';

const pill = 'inline-flex items-center gap-1.5 rounded-lg';

/** Buttons of the account page that hand the account to another tool. Each one follows its own feature switch. */
export default function AccountToolButtons({ account }: { account: Account }) {
  const deck = useOptInFeature('review_deck');
  const notebook = useOptInFeature('notebook_export');
  const [open, setOpen] = useState<'deck' | 'notebook' | null>(null);
  return (
    <>
      {deck && <button type="button" className={pill} onClick={() => setOpen('deck')}><Presentation className="w-4 h-4" /> Review deck</button>}
      {notebook && <button type="button" className={pill} onClick={() => setOpen('notebook')}><NotebookText className="w-4 h-4" /> NotebookLM</button>}
      {open === 'deck' && <ReviewDeckDialog accountId={account.id} onClose={() => setOpen(null)} />}
      {open === 'notebook' && <NotebookDialog accountId={account.id} onClose={() => setOpen(null)} />}
    </>
  );
}
