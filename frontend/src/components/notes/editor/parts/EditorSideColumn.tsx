// Right column (date, people, tags, suggestions, contacts, attachments, links) of the Insights-layout note editor (moved verbatim from NoteEditor.tsx).
import { RefreshCw, Sparkles, X as XIcon, FileText, MapPin, Paperclip, Download, Trash2, Plus, Users, Contact } from 'lucide-react';
import { getLinkIconInfo } from '../../../../utils/ui';
import { getDownloadUrl } from '../../../../services/api';
import { AttachmentAiBadges, TranscriptToggle } from '../../AttachmentAiInfo';
import { canonicalTag } from '../../../../utils/editor/tagOptions';
import { countOpenSuggestions, customerKey, entityMatchLabel, personKey, tagKey, tagSourceLabel } from '../../../../utils/editor/metadataSuggestions';
import { EDITOR_FILE_ACCEPT, MEETING_TYPES } from './editorConstants';
import type { EditorCtx } from './editorContext';

export function EditorSideColumn({ ctx }: { ctx: EditorCtx }) {
  const { attachBusy, attachInputRef, attachNoteId, attachments, handleAttachDelete, handleAttachTranscript, handleAttachVectorize, logic, onAttachPicked, openEditorPreview, setTagMore, tagGroups, tagMore, tagOptions } = ctx;
  return (
    <>
            {/* Date and Meeting Type */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-apple-gray-700 mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={logic.dueDate}
                  onChange={(e) => logic.setDueDate(e.target.value)}
                  className="input text-xs py-1 max-w-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-apple-gray-700 mb-2">
                  Meeting Type
                </label>
                <div
                  role="radiogroup"
                  aria-label="Meeting type"
                  className="flex gap-2 flex-wrap"
                >
                  {MEETING_TYPES.map(({ value, label, Icon, activeClass }) => {
                    const active = logic.meetingType === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-label={label}
                        onClick={() => logic.setMeetingType(value)}
                        className={`flex items-center gap-2 min-h-[36px] px-3 py-2 rounded-lg text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-apple-blue-500 ${
                          active
                            ? activeClass
                            : 'bg-apple-gray-50 text-apple-gray-600 border-2 border-apple-gray-200 hover:bg-apple-gray-100'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
                {/* Location is captured/shown ONLY for On-site Customer. */}
                {logic.meetingType === 'onsite' && (
                  <div className="space-y-2 mt-2">
                    <label className="flex items-center gap-1 text-xs font-medium text-apple-gray-600">
                      <MapPin className="w-3 h-3" />
                      Location
                    </label>
                    <input
                      type="text"
                      value={logic.locationCity}
                      onChange={(e) => logic.setLocationCity(e.target.value)}
                      className="input text-xs py-1 max-w-xs"
                      placeholder="City"
                      aria-label="City"
                    />
                    <input
                      type="text"
                      value={logic.locationAddress}
                      onChange={(e) => logic.setLocationAddress(e.target.value)}
                      className="input text-xs py-1 max-w-xs"
                      placeholder="Address"
                      aria-label="Address"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Persons and Tags */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-apple-gray-700">
                    Assign Persons
                  </label>
                  <button
                    type="button"
                    onClick={() => logic.setShowNewPerson(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                  >
                    <Plus className="w-3 h-3" /> New
                  </button>
                </div>
                <div className="border border-apple-gray-200 rounded-lg max-h-48 overflow-y-auto">
                  {logic.filteredPersons.length === 0 && (
                    <div className="p-2 text-xs text-apple-gray-500">No persons available</div>
                  )}
                  {logic.filteredPersons.map((person) => {
                    const selected = logic.selectedPersons.includes(person.id);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => logic.togglePerson(person.id)}
                        className={`w-full text-left px-2 py-1.5 border-b border-apple-gray-100 last:border-b-0 transition-colors ${
                          selected ? 'bg-apple-blue-50' : 'hover:bg-apple-gray-50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[11px] font-medium text-apple-gray-900 leading-tight break-words">
                              {person.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-1 text-[10px] text-apple-gray-500">
                              {person.role_type && <span>{person.role_type}</span>}
                            </div>
                          </div>
                          <span
                            className={`text-xs px-1.5 py-0.5 rounded-full ${
                              selected
                                ? 'bg-apple-blue-500 text-white'
                                : 'bg-apple-gray-100 text-apple-gray-600'
                            }`}
                          >
                            {selected ? 'Selected' : 'Select'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-apple-gray-700 mb-1">
                  Tags (products and topics)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {logic.selectedTags.map((tag) => (
                    <button
                      key={`selected-${tag}`}
                      type="button"
                      onClick={() => logic.toggleTag(tag)}
                      className="px-2 py-0.5 rounded-full text-xs bg-black text-white hover:bg-gray-800 transition-colors"
                      title="Remove tag"
                    >
                      {tag}
                    </button>
                  ))}
                  <input
                    type="text"
                    value={logic.tagInput}
                    onChange={(e) => logic.setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const tag = canonicalTag(logic.tagInput, tagOptions);
                        if (tag && !logic.selectedTags.some((t) => t.toLowerCase() === tag.toLowerCase())) logic.toggleTag(tag);
                        logic.setTagInput('');
                      }
                    }}
                    className="px-2 py-0.5 text-xs border border-apple-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-apple-blue-500 focus:border-apple-blue-500 min-w-[80px] max-w-[120px]"
                    placeholder="Add tag..."
                    aria-label="Add tag"
                  />
                  {[...tagGroups.top, ...(tagMore ? tagGroups.more : [])].map(({ tag, count }) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => { logic.toggleTag(tag); logic.setTagInput(''); }}
                      className="px-2 py-0.5 rounded-md text-xs transition-colors bg-apple-blue-50 text-apple-blue-700 hover:bg-apple-blue-100"
                      title={count > 0 ? `Used on ${count} ${count === 1 ? 'note' : 'notes'}` : 'Example tag'}
                    >
                      {tag}
                    </button>
                  ))}
                  {tagGroups.more.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setTagMore((v) => !v)}
                      aria-expanded={tagMore}
                      className="px-2 py-0.5 rounded-md text-xs font-medium text-apple-blue-700 hover:bg-apple-blue-50"
                    >
                      {tagMore ? 'Fewer tags' : `+${tagGroups.more.length} more`}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Suggestions (BL-018): read-only hints, the user accepts each one */}
            <div className="rounded-lg border border-apple-gray-200 bg-apple-gray-50/60 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-apple-gray-700">Suggestions</span>
                <button
                  type="button"
                  onClick={logic.handleSuggestMetadata}
                  disabled={logic.suggestionsBusy || !(logic.title.trim() || logic.content.trim())}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors disabled:opacity-50"
                  title="Look for products, tags, people and customer contacts mentioned in the text. Nothing changes until you accept a suggestion."
                >
                  <Sparkles className="w-3 h-3" /> {logic.suggestionsBusy ? 'Looking...' : 'Suggest tags and links'}
                </button>
              </div>
              {logic.suggestionsError && <div className="mt-1 text-[11px] text-red-600">{logic.suggestionsError}</div>}
              {logic.suggestions && countOpenSuggestions(logic.openMetadataSuggestions) === 0 && (
                <div className="mt-1 text-[11px] text-apple-gray-500">Nothing new found in the text.</div>
              )}
              {logic.suggestions && countOpenSuggestions(logic.openMetadataSuggestions) > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {logic.openMetadataSuggestions.tags.map((s) => (
                    <span key={`st-${s.tag}`} className="inline-flex items-center rounded-full border border-apple-blue-200 bg-white text-[11px]" title={tagSourceLabel(s.source)}>
                      <button type="button" onClick={() => logic.acceptTagSuggestion(s.tag)} className="pl-2 pr-1 py-0.5 text-apple-blue-700 hover:text-apple-blue-900">
                        + {s.tag}
                      </button>
                      <button type="button" aria-label={`Dismiss ${s.tag}`} onClick={() => logic.dismissSuggestion(tagKey(s.tag))} className="pr-1.5 text-apple-gray-400 hover:text-apple-gray-700">
                        <XIcon className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {logic.openMetadataSuggestions.people.map((s) => (
                    <span key={`sp-${s.id}`} className="inline-flex items-center rounded-full border border-emerald-200 bg-white text-[11px]" title={`Person: ${entityMatchLabel(s.match)}`}>
                      <button type="button" onClick={() => logic.acceptPersonSuggestion(s.id)} className="pl-2 pr-1 py-0.5 text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1">
                        <Users className="w-3 h-3" /> + {s.name}
                      </button>
                      <button type="button" aria-label={`Dismiss ${s.name}`} onClick={() => logic.dismissSuggestion(personKey(s.id))} className="pr-1.5 text-apple-gray-400 hover:text-apple-gray-700">
                        <XIcon className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {logic.openMetadataSuggestions.customers.map((s) => (
                    <span key={`sc-${s.id}`} className="inline-flex items-center rounded-full border border-amber-200 bg-white text-[11px]" title={`Customer contact: ${entityMatchLabel(s.match)}`}>
                      <button type="button" onClick={() => logic.acceptCustomerSuggestion(s.id)} className="pl-2 pr-1 py-0.5 text-amber-700 hover:text-amber-900 inline-flex items-center gap-1">
                        <Contact className="w-3 h-3" /> + {s.name}
                      </button>
                      <button type="button" aria-label={`Dismiss ${s.name}`} onClick={() => logic.dismissSuggestion(customerKey(s.id))} className="pr-1.5 text-apple-gray-400 hover:text-apple-gray-700">
                        <XIcon className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Customer Contacts */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-medium text-apple-gray-700">
                  Customer Contacts
                </label>
                <button
                  type="button"
                  onClick={() => logic.setShowNewCustomer(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                >
                  <Plus className="w-3 h-3" /> New
                </button>
              </div>
              <div className="border border-apple-gray-200 rounded-lg max-h-48 overflow-y-auto">
                {logic.filteredCustomers.length === 0 && (
                  <div className="p-2 text-xs text-apple-gray-500">No customer contacts available</div>
                )}
                {logic.filteredCustomers.map((customer) => {
                  const selected = logic.selectedCustomers.includes(customer.id);
                  return (
                    <button
                      key={customer.id}
                      type="button"
                      onClick={() => logic.toggleCustomer(customer.id)}
                      className={`w-full text-left px-2 py-1.5 border-b border-apple-gray-100 last:border-b-0 transition-colors ${
                        selected ? 'bg-apple-blue-50' : 'hover:bg-apple-gray-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-medium text-apple-gray-900 leading-tight break-words">
                            {customer.name}
                          </div>
                          {customer.title && (
                            <div className="text-[10px] text-apple-gray-500">{customer.title}</div>
                          )}
                        </div>
                        <span
                          className={`text-xs px-1.5 py-0.5 rounded-full ${
                            selected
                              ? 'bg-apple-blue-500 text-white'
                              : 'bg-apple-gray-100 text-apple-gray-600'
                          }`}
                        >
                          {selected ? 'Selected' : 'Select'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Attachments */}
            <div>
              <label className="block text-xs font-medium text-apple-gray-700 mb-1 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5" /> Attachments
              </label>
              {attachNoteId ? (
                <>
                  <input
                    ref={attachInputRef}
                    type="file"
                    accept={EDITOR_FILE_ACCEPT}
                    className="hidden"
                    onChange={onAttachPicked}
                  />
                  <button
                    type="button"
                    onClick={() => attachInputRef.current?.click()}
                    disabled={attachBusy}
                    className="px-2 py-1 text-xs font-medium bg-black text-white rounded-md hover:bg-gray-800 transition-colors disabled:opacity-50 flex items-center gap-1.5"
                  >
                    {attachBusy ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Paperclip className="w-3 h-3" />}
                    {attachBusy ? 'Uploading…' : 'Attach file'}
                  </button>
                  <p className="text-[10px] text-apple-gray-400 mt-1">
                    PDF, Word, PowerPoint, Excel, text/CSV, and Teams transcripts (.vtt) — tick “Vectorize” to include a file’s text in AI search & summaries.
                  </p>
                  {attachments.filter(a => a.kind === 'file').length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {attachments.filter(a => a.kind === 'file').map((a) => (
                        <div key={a.id} className="flex items-center gap-2 p-2 rounded-md border border-apple-gray-200 bg-apple-gray-50">
                          <FileText className="w-4 h-4 text-apple-gray-400 flex-shrink-0" />
                          <button
                            type="button"
                            onClick={() => openEditorPreview(a)}
                            title={`Preview ${a.original_filename || a.filename}`}
                            className="flex-1 min-w-0 text-xs text-apple-gray-800 hover:text-apple-blue-700 hover:underline text-left [overflow-wrap:anywhere]"
                          >
                            {a.original_filename || a.filename}
                          </button>
                          <a
                            href={getDownloadUrl(a.id)}
                            className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] text-apple-blue-600 hover:text-apple-blue-800"
                          >
                            <Download className="w-3 h-3" /> Download
                          </a>
                          <AttachmentAiBadges file={a} className="flex-shrink-0" />
                          <TranscriptToggle file={a} onChange={(v) => handleAttachTranscript(a.id, v)} className="flex-shrink-0" />
                          <label className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] text-apple-gray-600 cursor-pointer" title="Add file text to AI search/embeddings">
                            <input
                              type="checkbox"
                              checked={!!a.vectorize}
                              onChange={(e) => handleAttachVectorize(a.id, e.target.checked)}
                              className="rounded border-apple-gray-300"
                            />
                            Vectorize
                          </label>
                          <button
                            type="button"
                            onClick={() => handleAttachDelete(a.id, a.original_filename || a.filename)}
                            title="Delete attachment"
                            className="flex-shrink-0 w-5 h-5 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-[11px] text-apple-gray-400 italic">Save the note first to attach files.</p>
              )}
            </div>

            {/* Links/Opportunities */}
            <div>
              <label className="block text-xs font-medium text-apple-gray-700 mb-1">
                Links (Salesforce, Box, SharePoint, Mural, etc.)
              </label>
              <div className="flex flex-wrap gap-2 mb-2">
                <input
                  type="text"
                  value={logic.opportunityTitle}
                  onChange={(e) => logic.setOpportunityTitle(e.target.value)}
                  className="input text-xs py-1 max-w-xs"
                  placeholder="Link title"
                />
                <input
                  type="url"
                  value={logic.opportunityLink}
                  onChange={(e) => logic.setOpportunityLink(e.target.value)}
                  className="input text-xs py-1 max-w-xs"
                  placeholder="https://..."
                />
                <button
                  type="button"
                  onClick={logic.addOpportunity}
                  className="px-2 py-1 text-xs font-medium bg-black text-white rounded-md hover:bg-gray-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  disabled={!logic.opportunityTitle.trim() || !logic.opportunityLink.trim()}
                >
                  Add Link
                </button>
              </div>

              {logic.noteOpportunities.length > 0 && (
                <div className="space-y-1.5">
                  {logic.noteOpportunities.map((opportunity, index) => {
                    const linkInfo = getLinkIconInfo(opportunity.link);
                    return (
                      <div
                        key={`${opportunity.title}-${index}`}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <span className="flex-shrink-0 text-apple-gray-500">
                            {linkInfo.icon}
                          </span>
                          <input
                            type="text"
                            value={opportunity.title}
                            onChange={(e) => logic.updateOpportunity(index, 'title', e.target.value)}
                            className="input text-xs py-1 flex-1 min-w-0"
                            placeholder="Link title"
                          />
                        </div>
                        <input
                          type="url"
                          value={opportunity.link}
                          onChange={(e) => logic.updateOpportunity(index, 'link', e.target.value)}
                          className="input text-xs py-1 max-w-xs"
                          placeholder="https://..."
                        />
                        <button
                          type="button"
                          onClick={() => logic.removeOpportunity(index)}
                          className="px-1.5 py-0.5 text-xs text-error hover:text-error-dark hover:bg-error-light rounded"
                          title="Unassign from this note (link remains in account)"
                        >
                          Unassign
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {logic.availableOpportunities.length > 0 && (
                <div className="mt-3">
                  <div className="text-xs font-semibold text-apple-gray-500 uppercase mb-1">
                    Existing links
                  </div>
                  <div className="space-y-1.5">
                    {logic.availableOpportunities.map((opportunity) => {
                      const linkInfo = getLinkIconInfo(opportunity.link);
                      return (
                        <div
                          key={opportunity.link}
                          className="flex flex-wrap items-center gap-2 text-xs"
                        >
                          <span className="flex-shrink-0 text-apple-gray-500">
                            {linkInfo.icon}
                          </span>
                          <span className="flex-1">{opportunity.title}</span>
                          <button
                            type="button"
                            onClick={() => window.open(opportunity.link, '_blank')}
                            className="px-1.5 py-0.5 text-xs text-apple-blue-600 hover:text-apple-blue-700 hover:bg-apple-blue-50 rounded"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => logic.assignExistingOpportunity(opportunity)}
                            className="px-1.5 py-0.5 text-xs font-medium bg-apple-gray-100 text-apple-gray-700 rounded hover:bg-apple-gray-200 transition-colors"
                          >
                            Assign
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
    </>
  );
}
