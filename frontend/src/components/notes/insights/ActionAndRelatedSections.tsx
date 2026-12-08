// Action Items + Related Notes boxes of the insights rail (moved verbatim from NoteInsightsRail.tsx).
import { ListChecks, Link2, ArrowRight, ArrowLeft, CornerLeftUp, Calendar, Plus, X } from 'lucide-react';
import { rowButtonProps } from '../../../utils/a11y';
import BxSelect from '../../common/BxSelect';
import { STATUS_STYLES, LINK_TYPE_OPTIONS, LINK_TYPE_STYLES, initials, isOverdue, fmtDate } from './railUtils';
import type { RailCtx } from './railContext';
import RelatedSuggestions from './RelatedSuggestions';

export function ActionItemsSection({ ctx }: { ctx: RailCtx }) {
  const { SectionHeader, accountActionItems, actionItems, addingAI, card, doneCount, handleCreateAI, handleLinkAI, handleRemoveAIFromNote, linkAIId, newAITitle, onNavigateToActivity, setAddingAI, setLinkAIId, setNewAITitle, state } = ctx;
  return (
    <section className={card(true)}>
      <SectionHeader k="actions" accent icon={<ListChecks className="w-3.5 h-3.5" />}
        title="Action Items" count={actionItems.length} />
      {state.open.actions && (
        <div className="px-3 pb-3 pt-0.5">
          {/* Add control: create new OR link existing */}
          <div className="flex items-center justify-end pb-1">
            <button
              onClick={() => setAddingAI(a => !a)}
              title="Add action item"
              className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
            >
              <Plus className="w-3 h-3" /> Add
            </button>
          </div>
          {addingAI && (
            <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
              <div className="flex items-center gap-1.5">
                <input
                  value={newAITitle}
                  onChange={e => setNewAITitle(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleCreateAI(); }}
                  placeholder="New action item…"
                  className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                />
                <button
                  onClick={handleCreateAI}
                  disabled={!newAITitle.trim()}
                  className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  Create
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <BxSelect
                  value={linkAIId}
                  onChange={e => setLinkAIId(e.target.value ? Number(e.target.value) : '')}
                  className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                >
                  <option value="">Link existing…</option>
                  {accountActionItems.map(a => (<option key={a.id} value={a.id}>{a.title}</option>))}
                </BxSelect>
                <button
                  onClick={handleLinkAI}
                  disabled={!linkAIId}
                  className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-gray-200 text-apple-gray-800 hover:bg-apple-gray-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  Link
                </button>
              </div>
            </div>
          )}
          {actionItems.length === 0 ? (
            <p className="text-xs text-apple-gray-400 italic">No action items</p>
          ) : (
            <>
              <div className="h-1.5 rounded-full bg-apple-gray-200 overflow-hidden mb-2.5">
                <div className="h-full bg-green-500 rounded-full" style={{ width: `${(doneCount / actionItems.length) * 100}%` }} />
              </div>
              <div className="text-[10px] text-apple-gray-500 mb-2">{doneCount} / {actionItems.length} done</div>
              <div className="space-y-2">
                {actionItems.map(item => {
                  const st = STATUS_STYLES[item.status] ?? STATUS_STYLES.open;
                  const over = isOverdue(item.due_date, item.status);
                  const done = item.status === 'completed';
                  return (
                    <div
                      key={item.id}
                      {...rowButtonProps(() => onNavigateToActivity?.(item.id))}
                      title="Open in Activities"
                      className="border border-apple-gray-200 rounded-lg p-2.5 cursor-pointer hover:bg-apple-gray-50 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`inline-block text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
                        <button
                          onClick={(e) => { e.stopPropagation(); handleRemoveAIFromNote(item); }}
                          title="Remove from this note"
                          className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                      <div className={`text-[13px] font-medium mt-1.5 mb-1.5 leading-snug ${done ? 'text-apple-gray-400 line-through' : 'text-apple-gray-900'}`}>{item.title}</div>
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          {(item.assigned_persons ?? []).map(p => (
                            <span key={p.id} title={p.name}
                              className="w-5 h-5 rounded-full bg-apple-blue-50 text-apple-blue-700 text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                              {initials(p.name)}
                            </span>
                          ))}
                          {(item.assigned_persons?.length ?? 0) > 0 && (
                            <span className="text-[11px] text-apple-gray-600 break-words">{item.assigned_persons!.map(p => p.name).join(', ')}</span>
                          )}
                        </div>
                        {item.due_date && (
                          <span className={`text-[11px] flex items-center gap-1 flex-shrink-0 ${over ? 'text-red-600 font-medium' : 'text-apple-gray-500'}`}>
                            <Calendar className="w-3 h-3" />{over ? 'Overdue · ' : ''}{fmtDate(item.due_date)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function RelatedNotesSection({ ctx }: { ctx: RailCtx }) {
  const { SectionHeader, accountNotes, adding, card, goToNote, handleAddLink, handleDeleteLink, links, loadLinks, note, pickTarget, pickType, setAdding, setPickTarget, setPickType, state } = ctx;
  return (
    <section className={card(true)}>
      <SectionHeader k="links" accent icon={<Link2 className="w-3.5 h-3.5" />}
        title="Related Notes" count={links.length + (note.parent_note ? 1 : 0)} />
      {state.open.links && (
        <div className="px-1.5 pb-2 pt-0.5">
          <div className="flex items-center justify-end px-1.5 pb-1">
            <button
              onClick={() => setAdding(a => !a)}
              title="Add related note"
              className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
            >
              <Plus className="w-3 h-3" /> Add
            </button>
          </div>

          {adding && (
            <div className="flex flex-col gap-1.5 p-2 mb-1.5 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
              <BxSelect
                value={pickTarget}
                onChange={e => setPickTarget(e.target.value ? Number(e.target.value) : '')}
                className="w-full text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
              >
                <option value="">Select a note…</option>
                {accountNotes.map(n => (
                  <option key={n.id} value={n.id}>{n.title}</option>
                ))}
              </BxSelect>
              <div className="flex items-center gap-1.5">
                <BxSelect
                  value={pickType}
                  onChange={e => setPickType(e.target.value)}
                  className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800 capitalize"
                >
                  {LINK_TYPE_OPTIONS.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </BxSelect>
                <button
                  onClick={handleAddLink}
                  disabled={!pickTarget}
                  className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  Link
                </button>
              </div>
            </div>
          )}

          {links.length === 0 && !note.parent_note ? (
            <p className="text-xs text-apple-gray-400 italic px-1.5 py-1">No related notes</p>
          ) : (
            <>
              {note.parent_note && (
                <div
                  {...rowButtonProps(() => goToNote(note.parent_note!.id))}
                  title={`Open: ${note.parent_note.title}`}
                  className="flex items-center gap-2 p-2 rounded-lg hover:bg-apple-blue-50 cursor-pointer"
                >
                  <CornerLeftUp className="w-3.5 h-3.5 text-apple-gray-400 flex-shrink-0" />
                  <span className="text-[13px] text-apple-gray-800 hover:text-apple-blue-700 leading-snug flex-1 min-w-0 [overflow-wrap:anywhere]">{note.parent_note.title}</span>
                  <span className="text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-apple-gray-100 text-apple-gray-600 flex-shrink-0">Parent</span>
                </div>
              )}
              {links.map(link => {
                const outgoing = link.source_note_id === note.id;
                const otherTitle = outgoing ? link.target_note_title : link.source_note_title;
                const otherId = outgoing ? link.target_note_id : link.source_note_id;
                const cls = LINK_TYPE_STYLES[link.link_type] ?? LINK_TYPE_STYLES.references;
                return (
                  <div key={link.id} className="group flex items-center gap-2 p-2 rounded-lg hover:bg-apple-blue-50">
                    {outgoing
                      ? <ArrowRight className="w-3.5 h-3.5 text-apple-gray-400 flex-shrink-0" />
                      : <ArrowLeft className="w-3.5 h-3.5 text-apple-gray-400 flex-shrink-0" />}
                    <button
                      onClick={() => goToNote(otherId)}
                      title={`Open: ${otherTitle}`}
                      className="text-[13px] text-apple-gray-800 hover:text-apple-blue-700 hover:underline text-left leading-snug flex-1 min-w-0 [overflow-wrap:anywhere]"
                    >
                      {otherTitle}
                    </button>
                    <span className={`text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded flex-shrink-0 capitalize ${cls}`}>{link.link_type}</span>
                    <button
                      onClick={() => handleDeleteLink(link.id)}
                      title="Remove link"
                      className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </>
          )}
          <RelatedSuggestions noteId={note.id} isSensitive={note.is_sensitive} onLinked={loadLinks} goToNote={goToNote} />
        </div>
      )}
    </section>
  );
}
