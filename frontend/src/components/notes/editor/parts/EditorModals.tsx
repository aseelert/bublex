// Quick-add popups, confirmations, drawing canvas, lightbox and file preview of the note editor (moved verbatim from NoteEditor.tsx).
import { X, Download, Users, Contact } from 'lucide-react';
import { getImageUrl, getDownloadUrl } from '../../../../services/api';
import { EDIT_CONFLICT_MESSAGE, EDIT_CONFLICT_TITLE } from '../../../../utils/editConflict';
import ModalDialog from '../../../common/ModalDialog';
import UnsavedChangesDialog from '../../../common/UnsavedChangesDialog';
import DuplicateWarningDialog from '../../../common/DuplicateWarningDialog';
import DrawingCanvas from '../../../common/DrawingCanvas';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import BxSelect from '../../../common/BxSelect';
import type { EditorCtx } from './editorContext';

export function EditorModals({ ctx }: { ctx: EditorCtx }) {
  const { confirmAttachDelete, customerClose, editorLightbox, editorPreview, handleDrawingSave, logic, pendingAttachDelete, personClose, setEditorLightbox, setEditorPreview, setPendingAttachDelete, setShowDrawingCanvas, showDrawingCanvas } = ctx;
  return (
    <>
      {/* Modals */}
      {logic.showNewPerson && (
        <div role="presentation"
          className="fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => { if (!logic.newPersonBusy) personClose.requestClose(); }}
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
                onClick={() => { if (!logic.newPersonBusy) personClose.requestClose(); }}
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
                  value={logic.newPerson.name}
                  onChange={e => logic.setNewPerson(v => ({ ...v, name: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') logic.handleCreatePerson(); }}
                  autoFocus
                  placeholder="Full name"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Role</span>
                <BxSelect
                  value={logic.newPerson.roleId}
                  onChange={e => logic.setNewPerson(v => ({ ...v, roleId: e.target.value }))}
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                >
                  <option value="">No role</option>
                  {logic.roles.map(role => (
                    <option key={role.id} value={role.id}>{role.name}</option>
                  ))}
                </BxSelect>
              </label>
              <p className="text-[11px] text-apple-gray-500">
                The new team member will be assigned to this account and selected on the note.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-apple-gray-200 bg-apple-gray-50">
              <button
                onClick={() => { if (!logic.newPersonBusy) logic.setShowNewPerson(false); }}
                className="text-[13px] font-medium rounded-lg px-3.5 py-2 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={logic.handleCreatePerson}
                disabled={!logic.newPerson.name.trim() || logic.newPersonBusy}
                className="text-[13px] font-medium rounded-lg px-4 py-2 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {logic.newPersonBusy ? 'Creating…' : 'Create & select'}
              </button>
            </div>
          </div>
        </div>
      )}

      {logic.showNewCustomer && (
        <div role="presentation"
          className="fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => { if (!logic.newCustomerBusy) customerClose.requestClose(); }}
        >
          <div role="presentation"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[88vh] flex flex-col bg-surface rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-apple-gray-200">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-apple-blue-50 text-apple-blue-600 flex items-center justify-center">
                  <Contact className="w-4 h-4" />
                </span>
                <h3 className="text-[15px] font-semibold text-apple-gray-900">New Customer Contact</h3>
              </div>
              <button
                onClick={() => { if (!logic.newCustomerBusy) customerClose.requestClose(); }}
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
                  value={logic.newCustomer.name}
                  onChange={e => logic.setNewCustomer(v => ({ ...v, name: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') logic.handleCreateCustomer(); }}
                  autoFocus
                  placeholder="Full name"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Title / Role</span>
                <input
                  value={logic.newCustomer.title}
                  onChange={e => logic.setNewCustomer(v => ({ ...v, title: e.target.value }))}
                  placeholder="e.g. Head of Data, Business Partner"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Email</span>
                  <input
                    value={logic.newCustomer.email}
                    onChange={e => logic.setNewCustomer(v => ({ ...v, email: e.target.value }))}
                    placeholder="name@company.com"
                    className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Phone</span>
                  <input
                    value={logic.newCustomer.phone}
                    onChange={e => logic.setNewCustomer(v => ({ ...v, phone: e.target.value }))}
                    placeholder="+49 ..."
                    className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Address</span>
                <input
                  value={logic.newCustomer.address}
                  onChange={e => logic.setNewCustomer(v => ({ ...v, address: e.target.value }))}
                  placeholder="City / address"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>
              <p className="text-[11px] text-apple-gray-500">
                The new contact will be assigned to this account and selected on the note.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-apple-gray-200 bg-apple-gray-50">
              <button
                onClick={() => { if (!logic.newCustomerBusy) logic.setShowNewCustomer(false); }}
                className="text-[13px] font-medium rounded-lg px-3.5 py-2 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={logic.handleCreateCustomer}
                disabled={!logic.newCustomer.name.trim() || logic.newCustomerBusy}
                className="text-[13px] font-medium rounded-lg px-4 py-2 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {logic.newCustomerBusy ? 'Creating…' : 'Create & select'}
              </button>
            </div>
          </div>
        </div>
      )}

      {personClose.confirming && (
        <UnsavedChangesDialog onDiscard={personClose.discard} onKeepEditing={personClose.keepEditing} />
      )}
      {customerClose.confirming && (
        <UnsavedChangesDialog onDiscard={customerClose.discard} onKeepEditing={customerClose.keepEditing} />
      )}

      {logic.errorMessage && (
        <ModalDialog
          title="Something went wrong"
          message={logic.errorMessage}
          onConfirm={() => logic.setErrorMessage(null)}
        />
      )}

      {logic.showUndoConfirm && (
        <ModalDialog
          title="Undo AI Rewrite"
          message="You changed the text after applying the rewrite. Undoing puts back the text from before the rewrite and discards those later changes."
          confirmLabel="Undo and discard changes"
          cancelLabel="Keep editing"
          onConfirm={logic.performUndoRewrite}
          onCancel={() => logic.setShowUndoConfirm(false)}
        />
      )}

      {logic.showApplyConfirm && (
        <ModalDialog
          title="Apply AI Rewritten Content"
          message="Replace the current content with the AI rewritten version? You can undo this right after applying. Nothing is saved until you save the note (or autosave runs)."
          confirmLabel="Apply"
          cancelLabel="Cancel"
          onConfirm={logic.confirmApplyRewrite}
          onCancel={() => logic.setShowApplyConfirm(false)}
        />
      )}

      {/* Drawing Canvas Modal */}
      {showDrawingCanvas && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4">
          <div className="bg-surface rounded-lg shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-apple-gray-200">
              <h3 className="text-lg font-semibold text-apple-gray-900">Drawing Canvas</h3>
              <button
                onClick={() => setShowDrawingCanvas(false)}
                className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors"
                title="Close"
              >
                <X className="w-5 h-5 text-apple-gray-600" />
              </button>
            </div>
            <div className="p-4">
              <DrawingCanvas
                onSave={handleDrawingSave}
              />
            </div>
          </div>
        </div>
      )}

      {logic.duplicatePrompt && (
        <DuplicateWarningDialog
          kind={logic.duplicatePrompt.kind}
          matches={logic.duplicatePrompt.matches}
          onUseExisting={logic.duplicatePrompt.useExisting}
          onCreateAnyway={logic.duplicatePrompt.createAnyway}
          onCancel={logic.cancelDuplicatePrompt}
        />
      )}

      {logic.editConflict && (
        <ModalDialog
          title={EDIT_CONFLICT_TITLE}
          message={EDIT_CONFLICT_MESSAGE}
          confirmLabel="Keep my version"
          onConfirm={logic.overwriteAfterConflict}
          secondaryLabel="Reload"
          onSecondary={logic.reloadAfterConflict}
          cancelLabel="Cancel"
          onCancel={logic.dismissEditConflict}
        />
      )}

      {logic.showCloseConfirm && (
        <ModalDialog
          title="Unsaved Changes"
          message="You have unsaved changes. Save them before closing, discard them, or keep editing."
          confirmLabel="Save and close"
          onConfirm={logic.saveAndCloseFromConfirm}
          secondaryLabel="Discard changes"
          onSecondary={logic.confirmClose}
          cancelLabel="Keep editing"
          onCancel={() => logic.setShowCloseConfirm(false)}
        />
      )}

      {pendingAttachDelete && (
        <ModalDialog
          title="Delete attachment"
          message={`Delete "${pendingAttachDelete.name}"? This also removes its text from AI search.`}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={confirmAttachDelete}
          onCancel={() => setPendingAttachDelete(null)}
        />
      )}

      {/* Image lightbox — full-screen black backdrop */}
      {editorLightbox && (
        <div role="presentation"
          className="fixed inset-0 z-[200] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditorLightbox(null)}
        >
          <button
            onClick={() => setEditorLightbox(null)}
            title="Close (Esc)"
            className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 rounded-full"
          >
            <X className="w-6 h-6 text-white" />
          </button>
          <img role="presentation"
            src={editorLightbox.src}
            alt={editorLightbox.alt}
            onClick={e => e.stopPropagation()}
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
          />
        </div>
      )}

      {/* File preview modal (pdf / text / markdown) — same shell as bento */}
      {editorPreview && (
        <div role="presentation" className="bento-preview-overlay" style={{ zIndex: 200 }} onClick={() => setEditorPreview(null)}>
          <div role="presentation" className="bento-preview" onClick={e => e.stopPropagation()}>
            <div className="bento-preview-hd">
              <span className="bento-preview-nm">{editorPreview.file.original_filename || editorPreview.file.filename}</span>
              <a className="bento-preview-act" href={getDownloadUrl(editorPreview.file.id)} title="Download" download><Download className="w-4 h-4" /></a>
              <button className="bento-preview-act" title="Close" onClick={() => setEditorPreview(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="bento-preview-bd">
              {editorPreview.mode === 'pdf' && (
                <iframe src={getImageUrl(editorPreview.file.id)} title="PDF preview" />
              )}
              {(editorPreview.mode === 'text' || editorPreview.mode === 'markdown') && editorPreview.loading && (
                <p className="bento-preview-msg">Loading preview…</p>
              )}
              {editorPreview.mode === 'text' && !editorPreview.loading && (
                <pre className="bento-preview-text">{editorPreview.text}</pre>
              )}
              {editorPreview.mode === 'markdown' && !editorPreview.loading && (
                <div className="bento-preview-md">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{editorPreview.text}</ReactMarkdown>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
