/**
 * ContactInfoModal
 * ================
 *
 * "Add info" dialog of a LinkedIn contact: paste anything about the person
 * (copied LinkedIn profile, posts, CV, email signature, own notes). On save
 * the backend summarizes it into a TL;DR with the local LLM; the TL;DR is
 * shown on the contact and used to tailor its outreaches. Saving an empty
 * text removes the info and its TL;DR.
 */
import { useState } from 'react';
import { X, Sparkles, AlertTriangle } from 'lucide-react';
import { updateLinkedInContactInfo, type LinkedInContact } from '../../services/api/linkedin.api';

interface ContactInfoModalProps {
  contact: LinkedInContact;
  onSaved: (contact: LinkedInContact) => void;
  onClose: () => void;
}

function ContactInfoModal({ contact, onSaved, onClose }: ContactInfoModalProps) {
  const [info, setInfo] = useState(contact.info ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unchanged = info.trim() === (contact.info ?? '').trim();

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      onSaved(await updateLinkedInContactInfo(contact.id, info));
    } catch (err: any) {
      console.error('Failed to save contact info', err);
      setError(err?.response?.data?.detail || 'Failed to summarize the info — is Ollama running?');
      setSaving(false);
    }
  };

  // No closing by backdrop click while the model is running or text was pasted.
  const close = () => { if (!saving) onClose(); };

  return (
    <div role="presentation" className="modal-backdrop" onClick={() => { if (unchanged) close(); }}>
      <div className="modal-content bx-lx-modal max-w-2xl" role="dialog" aria-modal="true" aria-label={`Info about ${contact.name}`} onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 mb-1">
          <h3 className="text-xl font-semibold text-apple-gray-900">Info about {contact.name}</h3>
          <button
            onClick={close}
            disabled={saving}
            className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors disabled:opacity-50"
            aria-label="Close"
          >
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>
        <p className="text-sm text-apple-gray-600 mb-3">
          Paste anything about this person — their LinkedIn profile (select all + copy), recent posts, a CV or your own notes.
          On save, the AI writes a short TL;DR that is used to tailor outreaches to them.
        </p>
        <textarea
          value={info}
          onChange={e => setInfo(e.target.value)}
          rows={14}
          autoFocus
          disabled={saving}
          placeholder="Paste info here…"
          className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent resize-y"
        />
        <div className="text-xs text-apple-gray-400 mt-1 tabular-nums">{info.trim().length.toLocaleString()} characters</div>

        {error && (
          <div className="mt-3 p-3 rounded-lg flex items-center gap-2 bg-error-light text-error-dark border border-error text-sm">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" /> {error}
          </div>
        )}

        <div className="flex justify-end gap-3 mt-4">
          <button className="btn btn-secondary" onClick={close} disabled={saving}>Cancel</button>
          <button
            className="btn btn-primary inline-flex items-center gap-1.5"
            onClick={handleSave}
            disabled={saving || unchanged}
          >
            <Sparkles className={`w-4 h-4${saving ? ' ai-spinning' : ''}`} />
            {saving ? 'Summarizing…' : info.trim() ? 'Save & summarize' : 'Remove info'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ContactInfoModal;
