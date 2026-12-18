/**
 * Free note limit reached.
 *
 * The server answers 402 `note_limit` when a new note would exceed the free limit of this database (any way of
 * creating a note). The API client raises a window event; this dialog explains it once and links to
 * Settings, Sponsorship. Nothing was written and nothing is lost.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ModalDialog from './ModalDialog';
import { NOTE_LIMIT_EVENT, type NoteLimitDetail } from '../../services/api/sponsor.api';

export function NoteLimitDialog() {
  const [info, setInfo] = useState<NoteLimitDetail | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const onLimit = (event: Event) => setInfo((event as CustomEvent<NoteLimitDetail>).detail);
    window.addEventListener(NOTE_LIMIT_EVENT, onLimit);
    return () => window.removeEventListener(NOTE_LIMIT_EVENT, onLimit);
  }, []);

  if (!info) return null;
  return (
    <ModalDialog
      title="The free note limit is reached"
      message={`This database has ${info.count} notes. Without a sponsorship it holds up to ${info.limit} (archived notes count), so the new note was not saved.\n\nEverything you have stays readable and editable. Delete notes you no longer need, or become a sponsor for unlimited notes.`}
      confirmLabel="Open Sponsorship"
      cancelLabel="Close"
      onCancel={() => setInfo(null)}
      onConfirm={() => {
        setInfo(null);
        navigate('/settings?section=sponsorship');
      }}
    />
  );
}

export default NoteLimitDialog;
