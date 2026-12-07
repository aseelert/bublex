import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { getNote } from '../../services/api/notes.api';
import AiBubbles from './AiBubbles';
import TopNav from './TopNav';
import BubbleMark from '../layouts/bubble/BubbleMark';

/**
 * An address the app does not know. Before, an unknown route drew nothing but the grey canvas
 * (no dock, no way back), which looked like a hanging window, above all in the Mac app.
 */
export default function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <div className="min-h-screen bg-apple-gray-50">
      <TopNav />
      <main className="max-w-md mx-auto mt-24 text-center px-6">
        <div className="flex justify-center mb-4"><BubbleMark size={56} /></div>
        <h1 className="text-xl font-semibold text-apple-gray-900">This page does not exist</h1>
        <p className="mt-2 text-sm text-apple-gray-500 break-words">Nothing lives at <code>{pathname}</code>.</p>
        <div className="mt-5 flex justify-center gap-2">
          <Link to="/home" className="px-4 py-2 rounded-full bg-primary text-white text-sm font-medium hover:bg-primary-hover">Home</Link>
          <Link to="/" className="px-4 py-2 rounded-full border border-apple-gray-200 text-sm font-medium text-apple-gray-800 hover:bg-apple-gray-100">Notes</Link>
        </div>
      </main>
    </div>
  );
}

/** Old note address `/account/:accountId/note/:noteId`: open the note in the workspace. */
export function LegacyNoteRedirect() {
  const { accountId = '', noteId = '' } = useParams<{ accountId: string; noteId: string }>();
  return <Navigate replace to={`/?account=${encodeURIComponent(accountId)}&note=${encodeURIComponent(noteId)}`} />;
}

/**
 * Short note address `/notes/:noteId` (the links Bublex writes into notes, "Note 130"): look up the
 * note's account and open it in the workspace. An unknown note shows the not-found page.
 */
export function NoteLinkRedirect() {
  const { noteId = '' } = useParams<{ noteId: string }>();
  const [accountId, setAccountId] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    getNote(Number(noteId)).then((n) => { if (alive) setAccountId(n.account_id); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [noteId]);
  if (failed) return <NotFoundPage />;
  if (accountId === null) return <div className="min-h-screen flex items-center justify-center"><AiBubbles variant="field" label="Opening note" /></div>;
  return <Navigate replace to={`/?account=${accountId}&note=${encodeURIComponent(noteId)}`} />;
}
