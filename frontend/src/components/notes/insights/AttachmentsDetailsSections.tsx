// Attachments + Details boxes of the insights rail (moved verbatim from NoteInsightsRail.tsx).
import { Image as ImageIcon, Info, Plus, MapPin, Trash2, Download } from 'lucide-react';
import { AttachmentAiBadges, AttachmentAiDot, TranscriptToggle } from '../AttachmentAiInfo';
import { getImageUrl, getDownloadUrl } from '../../../services/api/images.api';
import { noteIndexLabel } from '../../../utils/indexing/indexHealth';
import { FILE_ACCEPT, normalizeNoteType, fmtDateTime, fmtSize, fileIconFor, extractionHint } from './railUtils';
import type { RailCtx } from './railContext';

export function AttachmentsSection({ ctx }: { ctx: RailCtx }) {
  const { SectionHeader, card, fileInputRef, handleDeleteAttachment, handleToggleTranscript, handleToggleVectorize, images, onFilePicked, openFilePreview, setLightbox, state, uploadBusy, vectorizeBusy } = ctx;
  return (
    <section className={card(false)}>
      <SectionHeader k="attachments" icon={<ImageIcon className="w-3.5 h-3.5" />}
        title="Attachments" count={images.length} />
      {state.open.attachments && (
        <div className="px-3 pb-3 pt-0.5">
          {/* Hidden file input + add control */}
          <input
            ref={fileInputRef}
            type="file"
            accept={FILE_ACCEPT}
            className="hidden"
            onChange={onFilePicked}
          />
          <div className="flex items-center justify-end pb-1.5">
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadBusy}
              title="Attach a file to this note"
              className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 disabled:opacity-50 transition-colors"
            >
              <Plus className="w-3 h-3" /> {uploadBusy ? 'Uploading…' : 'Add file'}
            </button>
          </div>

          {(() => {
            const imageItems = images.filter(im => (im.kind ?? 'image') === 'image');
            const fileItems = images.filter(im => im.kind === 'file');
            if (images.length === 0) {
              return <p className="text-xs text-apple-gray-400 italic">No attachments</p>;
            }
            return (
              <div className="flex flex-col gap-3">
                {/* IMAGES — thumbnail grid (lightbox) */}
                {imageItems.length > 0 && (
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wide text-apple-gray-500 mb-1.5">Images</div>
                    <div className="grid grid-cols-2 gap-2">
                      {imageItems.map(img => {
                        const iname = img.original_filename || img.filename;
                        return (
                          <div key={img.id} className="group relative border border-apple-gray-200 rounded-lg overflow-hidden hover:border-apple-blue-300 transition-colors">
                            <AttachmentAiDot file={img} className="absolute top-1 left-1 z-[2]" />
                            <button
                              type="button"
                              onClick={() => setLightbox({ src: getImageUrl(img.id), alt: iname })}
                              title={`Preview ${iname}`}
                              className="block w-full text-left"
                            >
                              <img src={getImageUrl(img.id)} alt={iname}
                                className="w-full h-16 object-cover bg-apple-gray-100" loading="lazy" />
                              <div className="text-[10.5px] text-apple-gray-600 px-1.5 py-1 leading-snug [overflow-wrap:anywhere]">{iname}</div>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteAttachment(img.id, iname)}
                              title="Delete image"
                              className="absolute top-1 right-1 w-5 h-5 rounded flex items-center justify-center bg-white/85 text-apple-gray-500 hover:text-red-600 hover:bg-surface opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* DOCUMENTS & FILES — rows with icon, name, size, download, vectorize, delete */}
                {fileItems.length > 0 && (
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wide text-apple-gray-500 mb-1.5">Documents &amp; Files</div>
                    <div className="flex flex-col gap-1.5">
                    {fileItems.map(f => {
                      const FIcon = fileIconFor(f.mime_type);
                      const name = f.original_filename || f.filename;
                      const hint = extractionHint(f.extraction_status);
                      const busy = !!vectorizeBusy[f.id];
                      return (
                        <div
                          key={f.id}
                          className="flex items-start gap-2 border border-apple-gray-200 rounded-lg p-2 min-w-0"
                        >
                          <FIcon className="w-4 h-4 mt-0.5 flex-shrink-0 text-apple-gray-500" />
                          <div className="flex-1 min-w-0">
                            <button
                              type="button"
                              onClick={() => openFilePreview(f)}
                              title={`Preview ${name}`}
                              className="text-[12px] text-apple-gray-900 hover:text-apple-blue-700 hover:underline leading-snug [overflow-wrap:anywhere] text-left"
                            >
                              {name}
                            </button>
                            <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-0.5">
                              {f.size_bytes != null && (
                                <span className="text-[10.5px] text-apple-gray-500">{fmtSize(f.size_bytes)}</span>
                              )}
                              <a
                                href={getDownloadUrl(f.id)}
                                download
                                title={`Download ${name}`}
                                className="inline-flex items-center gap-1 text-[10.5px] text-apple-blue-600 hover:text-apple-blue-800"
                              >
                                <Download className="w-3 h-3 flex-shrink-0" />
                                <span className="underline">Download</span>
                              </a>
                              {hint && (
                                <span className={`text-[10px] ${hint.cls}`}>{hint.label}</span>
                              )}
                            </div>
                            <AttachmentAiBadges file={f} className="mt-1 flex-wrap" />
                            <TranscriptToggle file={f} busy={busy} onChange={v => handleToggleTranscript(f.id, v)} className="mt-1 mr-3" />
                            <label
                              title="Add file text to AI search/embeddings"
                              className="mt-1 inline-flex items-center gap-1.5 text-[10.5px] text-apple-gray-600 cursor-pointer select-none"
                            >
                              <input
                                type="checkbox"
                                checked={!!f.vectorize}
                                disabled={busy}
                                onChange={e => handleToggleVectorize(f.id, e.target.checked)}
                                className="rounded border-apple-gray-300 disabled:opacity-50"
                              />
                              Vectorize
                            </label>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteAttachment(f.id, name)}
                            title="Delete attachment"
                            className="flex-shrink-0 mt-0.5 w-5 h-5 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                    </div>
                  </div>
                )}

                <div className="text-[10.5px] text-apple-gray-400 italic">Ordered by upload</div>
              </div>
            );
          })()}
        </div>
      )}
    </section>
  );
}

export function DetailsSection({ ctx }: { ctx: RailCtx }) {
  const { SectionHeader, card, note, state } = ctx;
  return (
    <section className={card(false)}>
      <SectionHeader k="details" icon={<Info className="w-3.5 h-3.5" />}
        title="Details" />
      {state.open.details && (
        <div className="px-3 pb-3 pt-0.5 flex flex-col gap-2.5 text-[12px]">
          {/* Created */}
          <div className="flex items-start justify-between gap-2">
            <span className="text-apple-gray-500 flex-shrink-0">Created</span>
            <span className="text-apple-gray-800 text-right tabular-nums">{fmtDateTime(note.created_at)}</span>
          </div>
          {/* Updated */}
          <div className="flex items-start justify-between gap-2">
            <span className="text-apple-gray-500 flex-shrink-0">Updated</span>
            <span className="text-apple-gray-800 text-right tabular-nums">{fmtDateTime(note.updated_at)}</span>
          </div>
          {/* Vectorized */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-apple-gray-500">Vectorized</span>
            <span className="text-apple-gray-800 flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${note.embedding_status === 'failed' ? 'bg-red-500' : note.embedding_status === 'pending' ? 'bg-amber-400 animate-pulse' : note.embedding_ready ? 'bg-green-500' : 'bg-apple-gray-300'}`} />
              {noteIndexLabel(note.embedding_status, note.embedding_ready)}
            </span>
          </div>
          {/* Location (on-site only) */}
          {normalizeNoteType(note.meeting_type) === 'onsite' && (note.location_city || note.location_address) && (
            <div className="flex items-start justify-between gap-2">
              <span className="text-apple-gray-500 flex-shrink-0">Location</span>
              <span className="text-apple-gray-800 flex items-start gap-1 text-right min-w-0">
                <MapPin className="w-3 h-3 mt-0.5 flex-shrink-0 text-apple-gray-400" />
                <span className="break-words">
                  {note.location_city}
                  {note.location_address ? <span className="block text-apple-gray-500">{note.location_address}</span> : null}
                </span>
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
