// Links, Tags and Keywords boxes of the insights rail (moved verbatim from NoteInsightsRail.tsx).
import { Tag, Hash, Plus, X, Link as LinkIcon, Check, Trash2, ExternalLink } from 'lucide-react';
import { type Opportunity } from '../../../services/api/opportunities.api';
import { getLinkIconInfo } from '../../../utils/ui';
import BxSelect from '../../common/BxSelect';
import type { RailCtx } from './railContext';

export function ExtLinksSection({ ctx }: { ctx: RailCtx }) {
  const { SectionHeader, addingLink, card, extLinksTotal, handleAddExtLink, handleLinkExisting, handleRemoveExtLink, linkExistingId, linkableOpps, navigate, newLinkTitle, newLinkUrl, oiLinks, onOpenOpportunity, otherLinks, setAddingLink, setLinkExistingId, setNewLinkTitle, setNewLinkUrl, state } = ctx;
  return (
    <section className={card(false)}>
      <SectionHeader k="extlinks" icon={<LinkIcon className="w-3.5 h-3.5" />}
        title="Links" count={extLinksTotal} />
      {state.open.extlinks && (
        <div className="px-3 pb-3 pt-0.5">
          {/* Add control */}
          <div className="flex items-center justify-end pb-1">
            <button
              onClick={() => setAddingLink(a => !a)}
              title="Add a link to this note"
              className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
            >
              <Plus className="w-3 h-3" /> Add
            </button>
          </div>
          {addingLink && (
            <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
              {/* Link an EXISTING account link / opportunity */}
              {linkableOpps.length > 0 && (
                <>
                  <div className="flex items-center gap-1.5">
                    <BxSelect
                      value={linkExistingId}
                      onChange={e => setLinkExistingId(e.target.value)}
                      className="flex-1 min-w-0 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                    >
                      <option value="">Link existing…</option>
                      {linkableOpps.map(o => (
                        <option key={o.id} value={o.id}>{o.title}</option>
                      ))}
                    </BxSelect>
                    <button
                      onClick={handleLinkExisting}
                      disabled={!linkExistingId}
                      className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-gray-200 text-apple-gray-800 hover:bg-apple-gray-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      Link
                    </button>
                  </div>
                  <div className="flex items-center gap-2 my-0.5">
                    <span className="flex-1 h-px bg-apple-blue-200" />
                    <span className="text-[10px] uppercase tracking-wide text-apple-gray-400">or new</span>
                    <span className="flex-1 h-px bg-apple-blue-200" />
                  </div>
                </>
              )}
              <input
                value={newLinkTitle}
                onChange={e => setNewLinkTitle(e.target.value)}
                placeholder="Title"
                className="w-full text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
              />
              <div className="flex items-center gap-1.5">
                <input
                  value={newLinkUrl}
                  onChange={e => setNewLinkUrl(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleAddExtLink(); }}
                  placeholder="https://…"
                  className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                />
                <button
                  onClick={handleAddExtLink}
                  disabled={!newLinkTitle.trim() || !newLinkUrl.trim()}
                  className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  Add
                </button>
              </div>
            </div>
          )}

          {extLinksTotal === 0 ? (
            <p className="text-xs text-apple-gray-400 italic">No links</p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {([['Opportunities', oiLinks], ['Links', otherLinks]] as [string, Opportunity[]][]).map(([groupLabel, list]) =>
                list.length > 0 ? (
                  <div key={groupLabel}>
                    <div className="text-[10px] font-bold uppercase tracking-wide text-apple-gray-500 mb-1">{groupLabel}</div>
                    <div className="flex flex-col gap-1">
                      {list.map(o => {
                        const linkInfo = getLinkIconInfo(o.link);
                        return (
                          <div key={o.id} className="group flex items-center gap-1.5">
                            {o.is_salesforce ? (
                              <>
                                {/* Salesforce opportunities open their detail page in Bublex; the icon goes to Salesforce. */}
                                <button
                                  type="button"
                                  onClick={() => (onOpenOpportunity ? onOpenOpportunity(o.id) : navigate(`/opportunities/${o.id}`))}
                                  title={`${o.title}\nOpen opportunity details`}
                                  className="flex items-center gap-1.5 text-[12px] text-apple-blue-600 hover:text-apple-blue-800 flex-1 min-w-0 text-left"
                                >
                                  <span className="flex-shrink-0 opacity-70 group-hover:opacity-100">{linkInfo.icon}</span>
                                  <span className="underline truncate leading-snug">{o.title}</span>
                                </button>
                                <a
                                  href={o.link}
                                  target="_blank"
                                  rel="noreferrer"
                                  title={`Open in ${linkInfo.name}`}
                                  className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-apple-blue-600"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              </>
                            ) : (
                            <a
                              href={o.link}
                              target="_blank"
                              rel="noreferrer"
                              title={`${o.title}\n${linkInfo.name} · ${o.link}`}
                              className="flex items-center gap-1.5 text-[12px] text-apple-blue-600 hover:text-apple-blue-800 flex-1 min-w-0"
                            >
                              <span className="flex-shrink-0 opacity-70 group-hover:opacity-100">{linkInfo.icon}</span>
                              {/* Cropped to one line to avoid wraps; hover (title) shows the full link. */}
                              <span className="underline truncate leading-snug">{o.title}</span>
                            </a>
                            )}
                            <button
                              onClick={() => handleRemoveExtLink(o)}
                              title="Remove from this note"
                              className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function TagsSection({ ctx }: { ctx: RailCtx }) {
  const { SectionHeader, addingTag, card, handleAddTag, handleRemoveTag, newTag, setAddingTag, setNewTag, state, tagBusy, tags } = ctx;
  return (
    <section className={card(false)}>
      <SectionHeader k="tags" icon={<Tag className="w-3.5 h-3.5" />}
        title="Tags" count={tags.length} />
      {state.open.tags && (
        <div className="px-3 pb-3 pt-0.5">
          {/* Add control */}
          <div className="flex items-center justify-end pb-1.5">
            <button
              onClick={() => setAddingTag(a => !a)}
              title="Add a tag"
              className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
            >
              <Plus className="w-3 h-3" /> Add
            </button>
          </div>
          {addingTag && (
            <div className="flex items-center gap-1.5 mb-2">
              <input
                value={newTag}
                onChange={e => setNewTag(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !tagBusy && newTag.trim()) handleAddTag(newTag); }}
                placeholder="New tag…"
                autoFocus
                className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
              />
              <button
                onClick={() => handleAddTag(newTag)}
                disabled={!newTag.trim() || tagBusy}
                className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Add
              </button>
            </div>
          )}
          {tags.length === 0 ? (
            <p className="text-xs text-apple-gray-400 italic">No tags</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {tags.map(t => (
                <span key={t} className="group inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded bg-apple-blue-50 text-apple-blue-700 text-[11.5px] max-w-full [overflow-wrap:anywhere]">
                  {t}
                  <button
                    onClick={() => handleRemoveTag(t)}
                    disabled={tagBusy}
                    title="Remove tag"
                    className="w-3.5 h-3.5 rounded-full flex items-center justify-center text-apple-blue-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function KeywordsSection({ ctx }: { ctx: RailCtx }) {
  const { SectionHeader, addingKeyword, card, handleAddKeyword, handlePromoteKeyword, handleRemoveKeyword, keywordBusy, matchedProducts, newKeyword, newKeywordCompetitor, note, setAddingKeyword, setNewKeyword, setNewKeywordCompetitor, state, tagBusy } = ctx;
  return (
    <section className={card(false)}>
      <SectionHeader k="keywords" icon={<Hash className="w-3.5 h-3.5" />}
        title="Keywords" count={matchedProducts.length} />
      {state.open.keywords && (
        <div className="px-3 pb-3 pt-0.5">
          {/* Add control */}
          <div className="flex items-center justify-end pb-1.5">
            <button
              onClick={() => setAddingKeyword(a => !a)}
              title="Add a keyword to the dictionary"
              className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
            >
              <Plus className="w-3 h-3" /> Add
            </button>
          </div>
          {addingKeyword && (
            <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
              <div className="flex items-center gap-1.5">
                <input
                  value={newKeyword}
                  onChange={e => setNewKeyword(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleAddKeyword(); }}
                  placeholder="New keyword…"
                  autoFocus
                  className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                />
                <button
                  onClick={handleAddKeyword}
                  disabled={!newKeyword.trim() || keywordBusy}
                  className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  Add
                </button>
              </div>
              <label className="flex items-center gap-1.5 text-[11px] text-apple-gray-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newKeywordCompetitor}
                  onChange={e => setNewKeywordCompetitor(e.target.checked)}
                  className="rounded border-apple-gray-300"
                />
                Mark as competitor
              </label>
              <p className="text-[10px] text-apple-gray-400 leading-snug">
                Keywords appear here when their name is mentioned in the note. Use <span className="font-semibold">+</span> on a chip to also add it as a tag.
              </p>
            </div>
          )}
          {matchedProducts.length === 0 ? (
            <p className="text-xs text-apple-gray-400 italic">No product mentions</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {matchedProducts.map(p => {
                const isTag = (note.tags ?? []).some(t => t.toLowerCase() === p.product_name.toLowerCase());
                return (
                  <span
                    key={p.id}
                    className={`group inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded text-[11.5px] max-w-full [overflow-wrap:anywhere] ${p.is_competitor ? 'bg-red-100 text-red-700' : 'bg-apple-blue-50 text-apple-blue-700'}`}
                  >
                    {p.product_name}
                    <button
                      onClick={() => handlePromoteKeyword(p.product_name)}
                      disabled={isTag || tagBusy}
                      title={isTag ? 'Already a tag' : 'Add as tag (stays a keyword)'}
                      className={`w-3.5 h-3.5 rounded-full flex items-center justify-center transition-colors ${isTag ? 'text-green-600' : 'text-apple-gray-400 hover:text-apple-blue-700 hover:bg-white/70'}`}
                    >
                      {isTag ? <Check className="w-2.5 h-2.5" /> : <Plus className="w-2.5 h-2.5" />}
                    </button>
                    <button
                      onClick={() => handleRemoveKeyword(p.id, p.product_name)}
                      disabled={keywordBusy}
                      title="Delete from product dictionary (affects all notes)"
                      className="w-3.5 h-3.5 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-700 hover:bg-red-100 disabled:opacity-50 transition-colors"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
