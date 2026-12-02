/**
 * LinkedInHistory
 * ===============
 *
 * Right column: what was sent, as a chat-like timeline (sent bubbles on the
 * right with their date). Scope: the selected contact or everyone.
 */
import { useState } from 'react';
import { Check, Copy, Tag, Trash2 } from 'lucide-react';
import type { LinkedInContact, LinkedInOutreach } from '../../services/api/linkedin.api';
import { fmtDate, historyFor } from './linkedinLogic';
import { STATUS_TONE } from './linkedinStatus';

interface Props {
  outreaches: LinkedInOutreach[];
  contacts: LinkedInContact[];
  selected: LinkedInContact | null;
  copied: string | null;
  onCopy: (key: string, text: string) => void;
  onDelete: (o: LinkedInOutreach) => void;
}

export default function LinkedInHistory({ outreaches, contacts, selected, copied, onCopy, onDelete }: Props) {
  const [scope, setScope] = useState<'contact' | 'all'>('contact');
  const effective = scope === 'contact' && selected ? 'contact' : 'all';
  const items = historyFor(outreaches, effective === 'contact' && selected ? selected.id : null);
  const byId = new Map(contacts.map(c => [c.id, c]));

  return (
    <aside className="bx-lx-col bx-lx-history" aria-label="Outreach history">
      <div className="bx-lx-colhead">
        <h2>History <span className="bx-lx-count">{items.length}</span></h2>
      </div>
      <div className="bx-lx-seg is-block" role="group" aria-label="History scope">
        <button type="button" className={effective === 'contact' ? 'is-on' : ''} disabled={!selected} onClick={() => setScope('contact')} title={selected ? `Only ${selected.name}` : 'Select a contact first'}>
          {selected ? selected.name.split(' ')[0] : 'Contact'}
        </button>
        <button type="button" className={effective === 'all' ? 'is-on' : ''} onClick={() => setScope('all')}>Everyone</button>
      </div>

      <div className="bx-lx-timeline">
        {effective === 'contact' && selected?.notes && (
          <div className="bx-lx-msg is-in">
            <div className="bx-lx-bubble is-note">{selected.notes}</div>
            <small>Your notes on {selected.name}</small>
          </div>
        )}
        {items.length === 0 && (
          <p className="bx-lx-empty">
            {effective === 'contact' ? `Nothing sent to ${selected?.name} yet. Save your first message and it shows up here.` : 'No messages saved for this account yet.'}
          </p>
        )}
        {items.map(o => {
          const c = o.contact_id ? byId.get(o.contact_id) : undefined;
          const st = c?.status ? STATUS_TONE[c.status] : null;
          return (
            <div key={o.id} className="bx-lx-msg is-out">
              <div className="bx-lx-bubble">
                <p>{o.message}</p>
                <span className="bx-lx-bubble-tools">
                  <button type="button" onClick={() => onCopy(`o-${o.id}`, o.message)} title="Copy" aria-label="Copy message">
                    {copied === `o-${o.id}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                  <button type="button" onClick={() => onDelete(o)} title="Delete" aria-label="Delete message"><Trash2 className="w-3.5 h-3.5" /></button>
                </span>
              </div>
              <small>
                {fmtDate(o.created_at)}
                {effective === 'all' && o.recipient_name ? ` · to ${o.recipient_name}` : ''}
                {o.prompt_name ? ` · ${o.prompt_name}` : ''}
              </small>
              {(o.product_names || (effective === 'all' && st)) && (
                <span className="bx-lx-msg-tags">
                  {o.product_names && <span className="bx-lx-status is-sky"><Tag className="w-3 h-3" /> {o.product_names}</span>}
                  {effective === 'all' && st && <span className={`bx-lx-status is-${st.tone}`}>{st.label}</span>}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
