// Lightbox, file preview, quick-add popups and delete confirmation of the insights rail (moved verbatim from NoteInsightsRail.tsx).
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Users, X, Check, Contact, Building2, Download } from 'lucide-react';
import { getImageUrl, getDownloadUrl } from '../../../services/api/images.api';
import ModalDialog from '../../common/ModalDialog';
import UnsavedChangesDialog from '../../common/UnsavedChangesDialog';
import BxSelect from '../../common/BxSelect';
import type { RailCtx } from './railContext';

export function RailLightboxAndPreview({ ctx }: { ctx: RailCtx }) {
  const { filePreview, lightbox, setFilePreview, setLightbox } = ctx;
  return (
    <>
    {lightbox && (
      <div role="presentation"
        className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        onClick={() => setLightbox(null)}
      >
        <button
          onClick={() => setLightbox(null)}
          title="Close (Esc)"
          className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 rounded-full"
        >
          <X className="w-6 h-6 text-white" />
        </button>
        <img role="presentation"
          src={lightbox.src}
          alt={lightbox.alt}
          onClick={(e) => e.stopPropagation()}
          className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
        />
      </div>
    )}

    {/* ATTACHMENT PREVIEW — same shell as the Bubble context tiles */}
    {filePreview && (
      <div role="presentation" className="bento-preview-overlay" onClick={() => setFilePreview(null)}>
        <div role="presentation" className="bento-preview" onClick={e => e.stopPropagation()}>
          <div className="bento-preview-hd">
            <span className="bento-preview-nm">{filePreview.file.original_filename || filePreview.file.filename}</span>
            <a className="bento-preview-act" href={getDownloadUrl(filePreview.file.id)} title="Download" download><Download className="w-4 h-4" /></a>
            <button className="bento-preview-act" title="Close" onClick={() => setFilePreview(null)}><X className="w-4 h-4" /></button>
          </div>
          <div className="bento-preview-bd">
            {filePreview.mode === 'pdf' && (
              <iframe src={getImageUrl(filePreview.file.id)} title="PDF preview" />
            )}
            {(filePreview.mode === 'text' || filePreview.mode === 'markdown') && filePreview.loading && (
              <p className="bento-preview-msg">Loading preview…</p>
            )}
            {filePreview.mode === 'text' && !filePreview.loading && (
              <pre className="bento-preview-text">{filePreview.text}</pre>
            )}
            {filePreview.mode === 'markdown' && !filePreview.loading && (
              <div className="bento-preview-md">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{filePreview.text}</ReactMarkdown>
              </div>
            )}
          </div>
        </div>
      </div>
    )}
    </>
  );
}

export function RailNewPersonPopup({ ctx }: { ctx: RailCtx }) {
  const { allAccounts, customerClose, handleCreatePerson, note, np, npAccountIds, npBusy, personClose, roles, setNp, setShowNewPerson, showNewPerson, toggleNpAccount } = ctx;
  return (
    <>
    {personClose.confirming && (
      <UnsavedChangesDialog onDiscard={personClose.discard} onKeepEditing={personClose.keepEditing} />
    )}
    {customerClose.confirming && (
      <UnsavedChangesDialog onDiscard={customerClose.discard} onKeepEditing={customerClose.keepEditing} />
    )}

    {/* NEW PERSON popup */}
    {showNewPerson && (
      <div role="presentation"
        className="fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
        onClick={() => { if (!npBusy) personClose.requestClose(); }}
      >
        <div role="presentation"
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md max-h-[88vh] flex flex-col bg-surface rounded-2xl shadow-2xl overflow-hidden"
        >
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-apple-gray-200">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-apple-blue-50 text-apple-blue-600 flex items-center justify-center">
                <Users className="w-4 h-4" />
              </span>
              <h3 className="text-[15px] font-semibold text-apple-gray-900">New Team Member</h3>
            </div>
            <button
              onClick={() => { if (!npBusy) personClose.requestClose(); }}
              aria-label="Close"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-apple-gray-500 hover:bg-apple-gray-100 hover:text-apple-gray-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Name *</span>
              <input
                value={np.name}
                onChange={e => setNp(v => ({ ...v, name: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') handleCreatePerson(); }}
                autoFocus
                placeholder="Full name"
                className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Role</span>
              <BxSelect
                value={np.roleId}
                onChange={e => setNp(v => ({ ...v, roleId: e.target.value }))}
                className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
              >
                <option value="">No role</option>
                {roles.map(role => (
                  <option key={role.id} value={role.id}>{role.name}</option>
                ))}
              </BxSelect>
            </label>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5" /> Assign to accounts
              </span>
              <div className="max-h-40 overflow-y-auto rounded-lg border border-apple-gray-200 p-1 flex flex-col">
                {allAccounts.length === 0 ? (
                  <p className="text-[11px] text-apple-gray-400 italic px-1.5 py-1">Loading accounts…</p>
                ) : allAccounts.map(a => {
                  const checked = npAccountIds.includes(a.id);
                  const isCurrent = a.id === note?.account_id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => toggleNpAccount(a.id)}
                      className={`flex items-center gap-2 text-left rounded-md px-2 py-1.5 transition-colors ${checked ? 'bg-apple-blue-50' : 'hover:bg-apple-gray-50'}`}
                    >
                      <span className={`w-4 h-4 rounded flex items-center justify-center flex-shrink-0 border ${checked ? 'bg-apple-blue-600 border-apple-blue-600' : 'border-apple-gray-300 bg-surface'}`}>
                        {checked && <Check className="w-3 h-3 text-white" />}
                      </span>
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-apple-gray-300" style={{ backgroundColor: a.color || '#8e8e93' }} />
                      <span className="flex-1 min-w-0 text-[12.5px] text-apple-gray-900 [overflow-wrap:anywhere]">{a.name}</span>
                      {isCurrent && <span className="text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-apple-gray-100 text-apple-gray-600 flex-shrink-0">This note</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-apple-gray-200 bg-apple-gray-50">
            <button
              onClick={() => { if (!npBusy) setShowNewPerson(false); }}
              className="text-[13px] font-medium rounded-lg px-3.5 py-2 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleCreatePerson}
              disabled={!np.name.trim() || npBusy}
              className="text-[13px] font-medium rounded-lg px-4 py-2 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {npBusy ? 'Creating…' : 'Create & assign'}
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}

export function RailNewCustomerPopup({ ctx }: { ctx: RailCtx }) {
  const { allAccounts, customerClose, handleCreateCustomer, nc, ncAccountIds, ncBusy, note, setNc, setShowNewCustomer, showNewCustomer, toggleNcAccount } = ctx;
  return (
    <>
    {showNewCustomer && (
      <div role="presentation"
        className="fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
        onClick={() => { if (!ncBusy) customerClose.requestClose(); }}
      >
        <div role="presentation"
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md max-h-[88vh] flex flex-col bg-surface rounded-2xl shadow-2xl overflow-hidden"
        >
          {/* header */}
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-apple-gray-200">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-apple-blue-50 text-apple-blue-600 flex items-center justify-center">
                <Contact className="w-4 h-4" />
              </span>
              <h3 className="text-[15px] font-semibold text-apple-gray-900">New Customer Contact</h3>
            </div>
            <button
              onClick={() => { if (!ncBusy) customerClose.requestClose(); }}
              aria-label="Close"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-apple-gray-500 hover:bg-apple-gray-100 hover:text-apple-gray-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* body */}
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Name *</span>
              <input
                value={nc.name}
                onChange={e => setNc(v => ({ ...v, name: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') handleCreateCustomer(); }}
                autoFocus
                placeholder="Full name"
                className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Title / Role</span>
              <input
                value={nc.title}
                onChange={e => setNc(v => ({ ...v, title: e.target.value }))}
                placeholder="e.g. Head of Data, Business Partner"
                className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Email</span>
                <input
                  value={nc.email}
                  onChange={e => setNc(v => ({ ...v, email: e.target.value }))}
                  placeholder="name@company.com"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>
              <label className="flex flex-col gap-1 min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Phone</span>
                <input
                  value={nc.phone}
                  onChange={e => setNc(v => ({ ...v, phone: e.target.value }))}
                  placeholder="+49 …"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Address</span>
              <input
                value={nc.address}
                onChange={e => setNc(v => ({ ...v, address: e.target.value }))}
                placeholder="City / address"
                className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
              />
            </label>

            {/* multi-account assignment */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5" /> Assign to accounts
                <span className="font-normal normal-case text-apple-gray-400">(business partners can belong to several)</span>
              </span>
              <div className="max-h-40 overflow-y-auto rounded-lg border border-apple-gray-200 p-1 flex flex-col">
                {allAccounts.length === 0 ? (
                  <p className="text-[11px] text-apple-gray-400 italic px-1.5 py-1">Loading accounts…</p>
                ) : allAccounts.map(a => {
                  const checked = ncAccountIds.includes(a.id);
                  const isCurrent = a.id === note?.account_id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => toggleNcAccount(a.id)}
                      className={`flex items-center gap-2 text-left rounded-md px-2 py-1.5 transition-colors ${checked ? 'bg-apple-blue-50' : 'hover:bg-apple-gray-50'}`}
                    >
                      <span className={`w-4 h-4 rounded flex items-center justify-center flex-shrink-0 border ${checked ? 'bg-apple-blue-600 border-apple-blue-600' : 'border-apple-gray-300 bg-surface'}`}>
                        {checked && <Check className="w-3 h-3 text-white" />}
                      </span>
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-apple-gray-300" style={{ backgroundColor: a.color || '#8e8e93' }} />
                      <span className="flex-1 min-w-0 text-[12.5px] text-apple-gray-900 [overflow-wrap:anywhere]">{a.name}</span>
                      {isCurrent && <span className="text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-apple-gray-100 text-apple-gray-600 flex-shrink-0">This note</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* footer */}
          <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-apple-gray-200 bg-apple-gray-50">
            <button
              onClick={() => { if (!ncBusy) setShowNewCustomer(false); }}
              className="text-[13px] font-medium rounded-lg px-3.5 py-2 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleCreateCustomer}
              disabled={!nc.name.trim() || ncBusy}
              className="text-[13px] font-medium rounded-lg px-4 py-2 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {ncBusy ? 'Creating…' : 'Create & add'}
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}

export function RailDeleteAttachmentDialog({ ctx }: { ctx: RailCtx }) {
  const { confirmDeleteAttachment, pendingAttachDelete, setPendingAttachDelete } = ctx;
  return (
    <>
    {pendingAttachDelete && (
      <ModalDialog
        title="Delete attachment"
        message={`Delete "${pendingAttachDelete.name}"? This also removes its text from AI search.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        onConfirm={confirmDeleteAttachment}
        onCancel={() => setPendingAttachDelete(null)}
      />
    )}
    </>
  );
}
